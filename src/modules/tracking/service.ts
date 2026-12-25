import { db, redis } from '../../services/resources';
import { coordinates } from '../riders/location';
import { config } from '../../config';
export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (n: number) => n * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}
export async function trackingSnapshot(orderId: string, customerId: string) {
  const order = await db.order.findFirst({ where: { id: orderId, customerId }, include: { assignments: true, history: { orderBy: { createdAt: 'asc' } }, payment: true } });
  if (!order) return null;
  const assignment = order.assignments[0];
  const location = assignment ? await coordinates(assignment.riderId) : null;
  const eta = location && order.status === 'PICKED_UP'
    ? new Date(Date.now() + distanceKm(location, { lat: order.destinationLat, lng: order.destinationLng }) / config.RIDER_SPEED_KMH * 3600000).toISOString()
    : null;
  return { id: order.id, status: order.status, assigned: !!assignment, rider: location, estimatedArrival: eta,
    history: order.history, paymentStatus: order.payment?.status ?? null };
}
export async function observeTracking(orderId: string, customerId: string, onUpdate: (snapshot: NonNullable<Awaited<ReturnType<typeof trackingSnapshot>>>) => void): Promise<(() => Promise<void>) | null> {
  const initial = await trackingSnapshot(orderId, customerId);
  if (!initial) return null;
  const subscriber = redis.duplicate();
  const orderChannel = 'order:status:' + orderId;
  let riderChannel: string | undefined;
  let closed = false;
  let dirty = false;
  let pending: Promise<void> | undefined;
  const scheduleRefresh = (): Promise<void> => {
    dirty = true;
    if (pending) return pending;
    pending = (async () => {
      while (dirty && !closed) {
        dirty = false;
        let snapshot = await trackingSnapshot(orderId, customerId);
        if (!snapshot || closed) continue;
        if (snapshot.assigned && !riderChannel) {
          const assignment = await db.deliveryAssignment.findUnique({ where: { orderId }, select: { riderId: true } });
          if (assignment && !closed) {
            riderChannel = 'rider:location:' + assignment.riderId;
            try { await subscriber.subscribe(riderChannel); }
            catch (error) { riderChannel = undefined; throw error; }
            // Refresh after subscribing to cover a ping received during setup.
            snapshot = await trackingSnapshot(orderId, customerId);
          }
        }
        if (snapshot && !closed) onUpdate(snapshot);
      }
    })().finally(() => { pending = undefined; });
    return pending;
  };
  subscriber.on('message', (channel, message) => {
    if (closed || (channel !== orderChannel && channel !== riderChannel)) return;
    void scheduleRefresh().catch(() => { /* A later update refreshes the snapshot. */ });
  });
  try {
    await subscriber.subscribe(orderChannel);
    await scheduleRefresh();
  } catch (error) {
    closed = true;
    subscriber.disconnect();
    throw error;
  }
  return async () => {
    if (closed) return;
    closed = true;
    if (pending) await pending.catch(() => {});
    await subscriber.quit();
  };
}
