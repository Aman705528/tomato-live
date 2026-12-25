import { Prisma, OrderStatus } from '@prisma/client';
import { db } from '../../services/resources';
import { z } from 'zod';
import { DomainError } from '../../utils/domain-error';
export const createOrderSchema = z.object({
  restaurantId: z.string().uuid(),
  destinationLat: z.number().min(-90).max(90),
  destinationLng: z.number().min(-180).max(180),
  items: z.array(z.object({ menuItemId: z.string().uuid(), quantity: z.number().int().min(1).max(100) })).min(1).max(100)
});
export async function createOrder(customerId: string, input: z.infer<typeof createOrderSchema>, key: string) {
  input = createOrderSchema.parse(input);
  const request = JSON.stringify(input);
  async function existing() {
    const record = await db.idempotencyRecord.findUnique({ where: { customerId_key: { customerId, key } }, include: { order: true } });
    if (!record) return null;
    if (record.requestHash !== request) throw new DomainError('IDEMPOTENCY_CONFLICT', 409, 'Idempotency key used for a different request');
    return record.order;
  }
  const prior = await existing();
  if (prior) return prior;
  try {
    return await db.$transaction(async tx => {
      const ids = [...new Set(input.items.map(x => x.menuItemId))];
      const menu = await tx.menuItem.findMany({ where: { id: { in: ids }, restaurantId: input.restaurantId, available: true } });
      if (menu.length !== ids.length) throw new DomainError('ITEM_UNAVAILABLE', 409, 'Menu item unavailable');
      const items = input.items.map(item => {
        const entry = menu.find(m => m.id === item.menuItemId)!;
        return { name: entry.name, quantity: item.quantity, unitPrice: entry.price };
      });
      const total = items.reduce((sum, item) => sum.plus(item.unitPrice.mul(item.quantity)), new Prisma.Decimal(0));
      if (total.greaterThan('9999999999.99')) throw new DomainError('TOTAL_TOO_LARGE', 409, 'Order total exceeds the supported amount');
      const order = await tx.order.create({ data: {
        customerId, restaurantId: input.restaurantId, destinationLat: input.destinationLat,
        destinationLng: input.destinationLng, total,
        items: { create: items }, payment: { create: { amount: total } },
        history: { create: { status: 'PLACED' } },
        idempotency: { create: { customerId, key, requestHash: request } }
      } });
      return order;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const winner = await existing();
      if (winner) return winner;
    }
    throw error;
  }
}
const next: Record<OrderStatus, readonly OrderStatus[]> = {
  PLACED: ['ACCEPTED', 'CANCELLED'], ACCEPTED: ['READY', 'CANCELLED'],
  READY: ['PICKED_UP'], PICKED_UP: ['DELIVERED'], DELIVERED: [], CANCELLED: []
};
export async function transition(orderId: string, status: OrderStatus, actor: { role: 'CUSTOMER' | 'RESTAURANT' | 'RIDER' | 'ADMIN'; profileId: string }) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
    const order = await tx.order.findUnique({ where: { id: orderId }, include: { payment: true, assignments: true } });
    if (!order) throw new DomainError('NOT_FOUND', 404, 'Order not found');
    if (!next[order.status].includes(status)) throw new DomainError('INVALID_TRANSITION', 409, 'Illegal order transition');
    const restaurant = actor.role === 'RESTAURANT' && actor.profileId === order.restaurantId;
    const rider = actor.role === 'RIDER' && order.assignments.some(a => a.riderId === actor.profileId);
    const customer = actor.role === 'CUSTOMER' && actor.profileId === order.customerId;
    if (status === 'ACCEPTED' || status === 'READY') {
      if (!restaurant) throw new Error('Restaurant required');
    } else if (status === 'PICKED_UP' || status === 'DELIVERED') {
      if (!rider) throw new Error('Assigned rider required');
    } else if (status === 'CANCELLED' && !(customer || restaurant || actor.role === 'ADMIN')) throw new Error('Cancellation unavailable');
    if (status === 'ACCEPTED' && order.payment?.status !== 'SUCCEEDED') throw new DomainError('PAYMENT_PENDING', 409, 'Payment not verified');
    const updated = await tx.order.update({ where: { id: orderId }, data: { status, history: { create: { status } } } });
    if (status === 'READY') await tx.outbox.create({ data: { kind: 'dispatch', payload: { orderId } } });
    await tx.outbox.create({ data: { kind: 'status', payload: { orderId, status } } });
    if (status === 'DELIVERED' && order.assignments[0]) {
      await tx.rider.update({ where: { id: order.assignments[0].riderId }, data: { reserved: { decrement: 1 } } });
    }
    return updated;
  });
}
