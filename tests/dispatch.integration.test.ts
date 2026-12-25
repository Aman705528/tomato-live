import { randomUUID } from 'node:crypto';
import { db, redis, closeResources } from '../src/services/resources';
import { dispatch, acceptOffer, expireOffer } from '../src/modules/dispatch/service';
import { ingestLocation, sweepOffline } from '../src/modules/riders/location';
import { createOrder, transition } from '../src/modules/orders/service';
import { observeTracking, trackingSnapshot } from '../src/modules/tracking/service';
import { askSupport } from '../src/modules/support/service';
import { applyPaymentEvent } from '../src/modules/payments/service';
const tag = randomUUID();
let customerId: string, restaurantId: string, riderId: string, menuId: string;
const userIds: string[] = [];
async function user(role: 'CUSTOMER' | 'RESTAURANT' | 'RIDER') {
  const u = await db.user.create({ data: { email: role + tag + '@example.test', role } });
  userIds.push(u.id);
  return u.id;
}
beforeAll(async () => {
  customerId = (await db.customer.create({ data: { userId: await user('CUSTOMER') } })).id;
  restaurantId = (await db.restaurant.create({ data: { userId: await user('RESTAURANT'), name: 'Test', lat: 28.6139, lng: 77.209 } })).id;
  riderId = (await db.rider.create({ data: { userId: await user('RIDER'), capacity: 2 } })).id;
  menuId = (await db.menuItem.create({ data: { restaurantId, name: 'Meal', price: '12.50' } })).id;
  await ingestLocation(riderId, { lat: 28.6139, lng: 77.209, timestamp: new Date().toISOString() });
});
async function order(key: string) {
  return createOrder(customerId, { restaurantId, destinationLat: 28.62, destinationLng: 77.21, items: [{ menuItemId: menuId, quantity: 2 }] }, tag + key);
}
test('order totals, idempotency and payment gate', async () => {
  const [a, b] = await Promise.all([order('idempotent'), order('idempotent')]);
  expect(a.id).toBe(b.id);
  expect(a.total.toString()).toBe('25');
  await expect(transition(a.id, 'ACCEPTED', { role: 'RESTAURANT', profileId: restaurantId })).rejects.toThrow('Payment');
  await expect(transition(a.id, 'DELIVERED', { role: 'CUSTOMER', profileId: customerId })).rejects.toThrow('Illegal');
});
test('parallel dispatch and acceptance preserve order uniqueness and rider capacity', async () => {
  const orders = await Promise.all(Array.from({ length: 6 }, (_, i) => order('parallel' + i)));
  for (const o of orders) await db.order.update({ where: { id: o.id }, data: { status: 'READY' } });
  await Promise.all(orders.flatMap(o => Array.from({ length: 5 }, () => dispatch(o.id))));
  const offers = await db.riderOffer.findMany({ where: { orderId: { in: orders.map(o => o.id) }, status: 'PENDING' } });
  expect(offers).toHaveLength(2);
  await Promise.all(offers.flatMap(o => Array.from({ length: 5 }, () => acceptOffer(riderId, o.id))));
  const assignments = await db.deliveryAssignment.findMany({ where: { riderId } });
  expect(assignments).toHaveLength(2);
  expect(new Set(assignments.map(a => a.orderId)).size).toBe(2);
  const rider = await db.rider.findUniqueOrThrow({ where: { id: riderId } });
  expect(rider.reserved).toBeLessThanOrEqual(rider.capacity);
  for (const assignment of assignments) {
    await transition(assignment.orderId, 'PICKED_UP', { role: 'RIDER', profileId: riderId });
    await transition(assignment.orderId, 'DELIVERED', { role: 'RIDER', profileId: riderId });
  }
});
test('expired offers cannot be accepted and release capacity', async () => {
  const o = await order('expiry');
  await db.order.update({ where: { id: o.id }, data: { status: 'READY' } });
  await dispatch(o.id);
  const offer = await db.riderOffer.findFirstOrThrow({ where: { orderId: o.id } });
  await db.riderOffer.update({ where: { id: offer.id }, data: { expiresAt: new Date(Date.now() - 1) } });
  expect(await acceptOffer(riderId, offer.id)).toBe(false);
  await expireOffer(offer.id);
  expect((await db.rider.findUniqueOrThrow({ where: { id: riderId } })).reserved).toBe(0);
});
test('tracking and support isolate customer data', async () => {
  const o = await order('support');
  expect(await trackingSnapshot(o.id, 'another-customer')).toBeNull();
  expect(await askSupport('another-customer', o.id, 'Where is my order?')).toBeNull();
  expect((await askSupport(customerId, o.id, 'Where is my order?'))?.answer).toContain('PLACED');
});
test('applies a payment event once and checks the order amount', async () => {
  const o = await order('payment');
  const event = { id: tag + '-payment', type: 'payment.succeeded' as const, data: { order_id: o.id, amount: 25 } };
  await expect(applyPaymentEvent({ ...event, data: { ...event.data, amount: 24 } })).rejects.toThrow('amount mismatch');
  expect(await applyPaymentEvent(event)).toBe('applied');
  expect(await applyPaymentEvent(event)).toBe('duplicate');
  expect((await transition(o.id, 'ACCEPTED', { role: 'RESTAURANT', profileId: restaurantId })).status).toBe('ACCEPTED');
});
test('legal transitions produce one dispatch event and terminal states cannot be changed', async () => {
  const o = await order('lifecycle');
  await applyPaymentEvent({ id: tag + '-lifecycle', type: 'payment.succeeded', data: { order_id: o.id, amount: 25 } });
  await transition(o.id, 'ACCEPTED', { role: 'RESTAURANT', profileId: restaurantId });
  await transition(o.id, 'READY', { role: 'RESTAURANT', profileId: restaurantId });
  await expect(transition(o.id, 'READY', { role: 'RESTAURANT', profileId: restaurantId })).rejects.toThrow('Illegal');
  const events = await db.outbox.findMany({ where: { kind: 'dispatch', payload: { path: ['orderId'], equals: o.id } } });
  expect(events).toHaveLength(1);
  await expect(transition(o.id, 'PLACED', { role: 'RESTAURANT', profileId: restaurantId })).rejects.toThrow('Illegal');
});
test('stale locations go offline and a fresh ping restores availability', async () => {
  const timestamp = new Date().toISOString();
  expect(await ingestLocation(riderId, { lat: 28.61, lng: 77.21, timestamp })).toBe(true);
  expect(await ingestLocation(riderId, { lat: 28.61, lng: 77.21, timestamp })).toBe(false);
  expect(await ingestLocation(riderId, { lat: 28.61, lng: 77.21, timestamp: new Date(Date.now() - 61000).toISOString() })).toBe(false);
  await redis.zadd('riders:pings', Date.now() - 61000, riderId);
  await sweepOffline();
  expect((await db.rider.findUniqueOrThrow({ where: { id: riderId } })).online).toBe(false);
  expect(await ingestLocation(riderId, { lat: 28.61, lng: 77.21, timestamp: new Date().toISOString() })).toBe(true);
  expect((await db.rider.findUniqueOrThrow({ where: { id: riderId } })).online).toBe(true);
});
test('assigned rider pings refresh the tracking subscription', async () => {
  const o = await order('live-tracking');
  await db.order.update({ where: { id: o.id }, data: { status: 'READY' } });
  await dispatch(o.id);
  const offer = await db.riderOffer.findFirstOrThrow({ where: { orderId: o.id, status: 'PENDING' } });
  expect(await acceptOffer(riderId, offer.id)).toBe(true);
  let resolveUpdate: (() => void) | undefined;
  const updated = new Promise<void>(resolve => { resolveUpdate = resolve; });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = await observeTracking(o.id, customerId, snapshot => {
    if (snapshot.rider && Math.abs(snapshot.rider.lat - 28.616) < 0.0001) resolveUpdate?.();
  });
  expect(stop).not.toBeNull();
  try {
    await ingestLocation(riderId, { lat: 28.616, lng: 77.21, timestamp: new Date(Date.now() + 100).toISOString() });
    await Promise.race([updated, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Tracking update timed out')), 5000);
    })]);
  } finally {
    if (timer) clearTimeout(timer);
    if (stop) await stop();
  }
  await transition(o.id, 'PICKED_UP', { role: 'RIDER', profileId: riderId });
  await transition(o.id, 'DELIVERED', { role: 'RIDER', profileId: riderId });
});
afterAll(async () => {
  if (!customerId) { await closeResources(); return; }
  try {
  const orders = await db.order.findMany({ where: { customerId }, select: { id: true } });
  const ids = orders.map(o => o.id);
  await db.idempotencyRecord.deleteMany({ where: { orderId: { in: ids } } });
  await db.deliveryAssignment.deleteMany({ where: { orderId: { in: ids } } });
  await db.riderOffer.deleteMany({ where: { orderId: { in: ids } } });
  await db.orderStatusHistory.deleteMany({ where: { orderId: { in: ids } } });
  await db.orderItem.deleteMany({ where: { orderId: { in: ids } } });
  await db.paymentEvent.deleteMany({ where: { payment: { orderId: { in: ids } } } });
  await db.payment.deleteMany({ where: { orderId: { in: ids } } });
  await db.order.deleteMany({ where: { id: { in: ids } } });
  await db.menuItem.deleteMany({ where: { restaurantId } });
  await db.rider.deleteMany({ where: { id: riderId } });
  await db.restaurant.deleteMany({ where: { id: restaurantId } });
  await db.customer.deleteMany({ where: { id: customerId } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
  await redis.zrem('riders:geo', riderId);
  await redis.zrem('riders:pings', riderId);
  } finally {
    await closeResources();
  }
});
