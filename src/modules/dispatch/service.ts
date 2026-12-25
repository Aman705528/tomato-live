import { Prisma } from '@prisma/client';
import { db, dispatchQueue } from '../../services/resources';
import { config } from '../../config';
import { nearby, isFresh } from '../riders/location';
const OFFER_MS = 30000;
type Tx = Prisma.TransactionClient;
async function lockOrder(tx: Tx, id: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${id} FOR UPDATE`;
}
export async function dispatch(orderId: string): Promise<void> {
  const order = await db.order.findUnique({ where: { id: orderId }, include: { restaurant: true } });
  if (!order || order.status !== 'READY') return;
  const candidates = await nearby(order.restaurant.lat, order.restaurant.lng, config.DISPATCH_RADIUS_KM);
  for (const candidate of candidates) {
    if (!await isFresh(candidate.id)) continue;
    const offer = await db.$transaction(async tx => {
      await lockOrder(tx, orderId);
      const current = await tx.order.findUnique({ where: { id: orderId } });
      if (current?.status !== 'READY') return 'done' as const;
      if (await tx.deliveryAssignment.findUnique({ where: { orderId } })) return 'done' as const;
      if (await tx.riderOffer.findFirst({ where: { orderId, status: 'PENDING' } })) return 'done' as const;
      if (await tx.riderOffer.findUnique({ where: { orderId_riderId: { orderId, riderId: candidate.id } } })) return null;
      if (!await isFresh(candidate.id)) return null;
      const reserved = await tx.$executeRaw`UPDATE "Rider" SET reserved = reserved + 1 WHERE id = ${candidate.id} AND online = true AND reserved < capacity`;
      if (reserved !== 1) return null;
      return tx.riderOffer.create({ data: { orderId, riderId: candidate.id, expiresAt: new Date(Date.now() + OFFER_MS) } });
    });
    if (offer === 'done') return;
    if (offer) {
      await dispatchQueue.add('expire', { offerId: offer.id }, { delay: OFFER_MS, jobId: 'expire-' + offer.id });
      return;
    }
  }
}
export async function expireOffer(offerId: string, reject = false, riderId?: string): Promise<void> {
  const initial = await db.riderOffer.findUnique({ where: { id: offerId } });
  if (!initial) return;
  const changed = await db.$transaction(async tx => {
    await lockOrder(tx, initial.orderId);
    const offer = await tx.riderOffer.findUnique({ where: { id: offerId } });
    if (!offer || offer.status !== 'PENDING' || (riderId && offer.riderId !== riderId)) return false;
    if (!reject && offer.expiresAt.getTime() > Date.now()) return false;
    await tx.riderOffer.update({ where: { id: offerId }, data: { status: reject ? 'REJECTED' : 'EXPIRED' } });
    await tx.rider.update({ where: { id: offer.riderId }, data: { reserved: { decrement: 1 } } });
    return true;
  });
  if (changed) await dispatchQueue.add('dispatch', { orderId: initial.orderId });
}
export async function acceptOffer(riderId: string, offerId: string): Promise<boolean> {
  const initial = await db.riderOffer.findUnique({ where: { id: offerId } });
  if (!initial || initial.riderId !== riderId) return false;
  return db.$transaction(async tx => {
    await lockOrder(tx, initial.orderId);
    const offer = await tx.riderOffer.findUnique({ where: { id: offerId } });
    const order = await tx.order.findUnique({ where: { id: initial.orderId } });
    if (!offer || offer.status !== 'PENDING' || offer.expiresAt.getTime() <= Date.now() || order?.status !== 'READY') return false;
    if (await tx.deliveryAssignment.findUnique({ where: { orderId: initial.orderId } })) return false;
    await tx.deliveryAssignment.create({ data: { orderId: initial.orderId, riderId } });
    await tx.riderOffer.update({ where: { id: offerId }, data: { status: 'ACCEPTED' } });
    await tx.outbox.create({ data: { kind: 'status', payload: { orderId: initial.orderId, status: 'READY' } } });
    return true;
  });
}
// Recovery closes the commit-to-queue gap after a worker crash.
export async function recoverOffers(): Promise<void> {
  const expired = await db.riderOffer.findMany({ where: { status: 'PENDING', expiresAt: { lte: new Date() } }, select: { id: true } });
  for (const offer of expired) await expireOffer(offer.id);
}
