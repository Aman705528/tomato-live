import { Router, type Request } from 'express';
import { z } from 'zod';
import { OrderStatus } from '@prisma/client';
import { db } from '../services/resources';
import { createOrder, createOrderSchema, transition } from '../modules/orders/service';
import { askSupport } from '../modules/support/service';
import { streamOrderTracking } from '../modules/tracking/http';
import { ingestLocation, locationSchema } from '../modules/riders/location';
import { acceptOffer, expireOffer } from '../modules/dispatch/service';

type OrderActor = Parameters<typeof transition>[2];
// The host application supplies these values from its established request context.
export interface BusinessContext {
  customerId(request: Request): string;
  actor(request: Request): OrderActor;
  riderId(request: Request): string;
}
const uuid = z.string().uuid();
const statusBody = z.object({ status: z.nativeEnum(OrderStatus) });
const supportBody = z.object({ orderId: uuid, question: z.string().trim().min(1).max(1000) });
const keySchema = z.string().trim().min(1).max(128);

export function createBusinessRouter(context: BusinessContext): Router {
  const router = Router();
  router.post('/orders', async (req, res) => {
    const body = createOrderSchema.parse(req.body);
    const key = keySchema.parse(req.get('Idempotency-Key'));
    const order = await createOrder(context.customerId(req), body, key);
    res.status(201).json({ ...order, total: Number(order.total) });
  });
  router.get('/orders/:id', async (req, res) => {
    const id = uuid.parse(req.params.id);
    const order = await db.order.findFirst({
      where: { id, customerId: context.customerId(req) },
      include: { items: true, payment: true, history: { orderBy: { createdAt: 'asc' } } }
    });
    if (!order) { res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Order not found' } }); return; }
    res.json({ ...order, total: Number(order.total), items: order.items.map(item => ({ ...item, unitPrice: Number(item.unitPrice) })) });
  });
  router.post('/orders/:id/status', async (req, res) => {
    const id = uuid.parse(req.params.id);
    const { status } = statusBody.parse(req.body);
    const order = await transition(id, status, context.actor(req));
    res.json({ ...order, total: Number(order.total) });
  });
  router.get('/orders/:id/track', async (req, res) => {
    const id = uuid.parse(req.params.id);
    const found = await streamOrderTracking(res, id, context.customerId(req));
    if (!found) res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Order not found' } });
  });
  router.post('/support/ask', async (req, res) => {
    const body = supportBody.parse(req.body);
    const answer = await askSupport(context.customerId(req), body.orderId, body.question);
    if (!answer) { res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Order not found' } }); return; }
    res.json(answer);
  });
  router.post('/riders/:id/location', async (req, res) => {
    const id = uuid.parse(req.params.id);
    const riderId = context.riderId(req);
    if (id !== riderId) { res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Rider not found' } }); return; }
    const accepted = await ingestLocation(riderId, locationSchema.parse(req.body));
    res.json({ accepted });
  });
  router.get('/riders/:id/offers', async (req, res) => {
    const id = uuid.parse(req.params.id);
    const riderId = context.riderId(req);
    if (id !== riderId) { res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Rider not found' } }); return; }
    const offers = await db.riderOffer.findMany({
      where: { riderId, status: 'PENDING', expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'asc' }, select: { id: true, orderId: true }
    });
    res.json({ offers: offers.map(offer => ({ offer_id: offer.id, order_id: offer.orderId })) });
  });
  router.post('/riders/:id/offers/:offerId/accept', async (req, res) => {
    const id = uuid.parse(req.params.id);
    const offerId = uuid.parse(req.params.offerId);
    const riderId = context.riderId(req);
    if (id !== riderId) { res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Rider not found' } }); return; }
    const accepted = await acceptOffer(riderId, offerId);
    if (!accepted) { res.status(409).json({ error: { code: 'OFFER_UNAVAILABLE', message: 'Offer is unavailable' } }); return; }
    res.json({ accepted: true });
  });
  router.post('/riders/:id/offers/:offerId/reject', async (req, res) => {
    const id = uuid.parse(req.params.id);
    const offerId = uuid.parse(req.params.offerId);
    const riderId = context.riderId(req);
    if (id !== riderId) { res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Rider not found' } }); return; }
    await expireOffer(offerId, true, riderId);
    res.status(204).end();
  });
  return router;
}
