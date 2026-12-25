import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { db } from '../../services/resources';

// Business processing for an event already verified by the host application.
const eventSchema = z.object({
  id: z.string().min(1).max(200),
  type: z.literal('payment.succeeded'),
  data: z.object({ order_id: z.string().uuid(), amount: z.number().finite().nonnegative() })
});
export async function applyPaymentEvent(input: z.input<typeof eventSchema>): Promise<'applied' | 'duplicate'> {
  const event = eventSchema.parse(input);
  const orderId = event.data.order_id;
  const duplicate = (paymentOrderId: string) => {
    if (paymentOrderId !== orderId) throw new Error('Payment event belongs to another order');
    return 'duplicate' as const;
  };
  try {
    return await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
      const payment = await tx.payment.findUnique({ where: { orderId } });
      if (!payment) throw new Error('Payment not found');
      if (!payment.amount.equals(new Prisma.Decimal(event.data.amount))) throw new Error('Payment amount mismatch');
      const existing = await tx.paymentEvent.findUnique({ where: { id: event.id }, include: { payment: true } });
      if (existing) return duplicate(existing.payment.orderId);
      await tx.paymentEvent.create({ data: { id: event.id, paymentId: payment.id } });
      await tx.payment.update({ where: { id: payment.id }, data: { status: 'SUCCEEDED' } });
      return 'applied' as const;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const existing = await db.paymentEvent.findUnique({ where: { id: event.id }, include: { payment: true } });
      if (existing) return duplicate(existing.payment.orderId);
    }
    throw error;
  }
}
