import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { db, closeResources, log } from '../src/services/resources';
import { createOrder, transition } from '../src/modules/orders/service';
import { ingestLocation } from '../src/modules/riders/location';
import { acceptOffer } from '../src/modules/dispatch/service';
import { startDispatchWorker } from '../src/workers/runtime';

let stopWorker: (() => Promise<void>) | undefined;

async function main() {
  if (!process.argv.includes('--confirm-local') || process.env.NODE_ENV === 'production') {
    throw new Error('Run only against a dedicated local database with --confirm-local.');
  }
  stopWorker = await startDispatchWorker();
  const run = randomUUID();
  const riderIds = Array.from({ length: 100 }, () => randomUUID());
  const riderUsers = riderIds.map(id => ({ id: randomUUID(), email: 'rider-' + id + '@simulation.test', role: 'RIDER' as const }));
  const restaurantUser = await db.user.create({ data: { email: 'restaurant-' + run + '@simulation.test', role: 'RESTAURANT' } });
  const customerUser = await db.user.create({ data: { email: 'customer-' + run + '@simulation.test', role: 'CUSTOMER' } });
  const restaurant = await db.restaurant.create({ data: { userId: restaurantUser.id, name: 'Simulation ' + run, lat: 28.6139, lng: 77.209 } });
  const customer = await db.customer.create({ data: { userId: customerUser.id } });
  const meal = await db.menuItem.create({ data: { restaurantId: restaurant.id, name: 'Simulation meal', price: '100.00' } });
  await db.user.createMany({ data: riderUsers });
  await db.rider.createMany({ data: riderIds.map((id, i) => ({ id, userId: riderUsers[i]!.id, capacity: 2 })) });
  async function ping() {
    const timestamp = new Date().toISOString();
    for (let i = 0; i < riderIds.length; i++) {
      const angle = i * 2.39996 + Date.now() / 60000;
      const radius = 0.0005 + (i % 20) * 0.0004;
      await ingestLocation(riderIds[i]!, { lat: 28.6139 + Math.cos(angle) * radius,
        lng: 77.209 + Math.sin(angle) * radius, timestamp });
    }
  }
  await ping();
  const orderIds: string[] = [];
  for (let i = 0; i < 200; i++) {
    const order = await createOrder(customer.id, { restaurantId: restaurant.id,
      destinationLat: 28.62 + (i % 10) * 0.0001, destinationLng: 77.21,
      items: [{ menuItemId: meal.id, quantity: 1 }] }, run + '-' + i);
    orderIds.push(order.id);
    // Local fixture payment only. No payment provider is contacted.
    await db.payment.update({ where: { orderId: order.id }, data: { status: 'SUCCEEDED' } });
    await transition(order.id, 'ACCEPTED', { role: 'RESTAURANT', profileId: restaurant.id });
    await transition(order.id, 'READY', { role: 'RESTAURANT', profileId: restaurant.id });
  }
  log('simulation.seeded', { run, riders: riderIds.length, orders: orderIds.length });
  const deadline = Date.now() + 120000;
  let delivered = 0;
  while (Date.now() < deadline && delivered < orderIds.length) {
    const offers = await db.riderOffer.findMany({ where: { riderId: { in: riderIds }, orderId: { in: orderIds }, status: 'PENDING' } });
    for (const offer of offers) await acceptOffer(offer.riderId, offer.id);
    const assignments = await db.deliveryAssignment.findMany({ where: { orderId: { in: orderIds } }, include: { order: true } });
    for (const assignment of assignments) {
      const actor = { role: 'RIDER' as const, profileId: assignment.riderId };
      if (assignment.order.status === 'READY') await transition(assignment.orderId, 'PICKED_UP', actor);
      else if (assignment.order.status === 'PICKED_UP') await transition(assignment.orderId, 'DELIVERED', actor);
    }
    delivered = await db.order.count({ where: { id: { in: orderIds }, status: 'DELIVERED' } });
    log('simulation.progress', { delivered, total: orderIds.length });
    if (delivered < orderIds.length) { await sleep(5000); await ping(); }
  }
  const assignments = await db.deliveryAssignment.findMany({ where: { orderId: { in: orderIds } }, select: { orderId: true } });
  const violations = await db.rider.count({ where: { id: { in: riderIds }, OR: [{ reserved: { lt: 0 } }, { reserved: { gt: 2 } }] } });
  const duplicates = assignments.length - new Set(assignments.map(a => a.orderId)).size;
  log('simulation.result', { run, delivered, uncompleted: orderIds.length - delivered, assignments: assignments.length,
    duplicateAssignments: duplicates, capacityViolations: violations });
  if (delivered !== orderIds.length || duplicates || violations) process.exitCode = 1;
}
void main().catch(error => {
  log('simulation.failed', { error: String(error) });
  process.exitCode = 1;
}).finally(async () => {
  if (stopWorker) await stopWorker();
  await closeResources();
});
