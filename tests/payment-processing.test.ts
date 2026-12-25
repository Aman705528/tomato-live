import { Prisma } from '@prisma/client';

const mockTx = {
  $queryRaw: jest.fn(),
  payment: { findUnique: jest.fn(), update: jest.fn() },
  paymentEvent: { findUnique: jest.fn(), create: jest.fn() }
};
jest.mock('../src/services/resources', () => ({
  db: { $transaction: (fn: (tx: typeof mockTx) => unknown) => fn(mockTx), paymentEvent: { findUnique: jest.fn() } }
}));
import { applyPaymentEvent } from '../src/modules/payments/service';

const orderId = '11111111-1111-4111-8111-111111111111';
const event = { id: 'event-1', type: 'payment.succeeded' as const, data: { order_id: orderId, amount: 100 } };
beforeEach(() => {
  jest.resetAllMocks();
  mockTx.payment.findUnique.mockResolvedValue({ id: 'payment-1', amount: new Prisma.Decimal('100.00') });
  mockTx.paymentEvent.findUnique.mockResolvedValue(null);
});
test('records a matching payment event and updates payment state', async () => {
  expect(await applyPaymentEvent(event)).toBe('applied');
  expect(mockTx.paymentEvent.create).toHaveBeenCalledWith({ data: { id: 'event-1', paymentId: 'payment-1' } });
  expect(mockTx.payment.update).toHaveBeenCalledWith({ where: { id: 'payment-1' }, data: { status: 'SUCCEEDED' } });
});
test('does not apply mismatched amounts', async () => {
  await expect(applyPaymentEvent({ ...event, data: { ...event.data, amount: 99 } })).rejects.toThrow('amount mismatch');
  expect(mockTx.paymentEvent.create).not.toHaveBeenCalled();
  expect(mockTx.payment.update).not.toHaveBeenCalled();
});
test('repeated events do not update payment again', async () => {
  mockTx.paymentEvent.findUnique.mockResolvedValue({ payment: { orderId } });
  expect(await applyPaymentEvent(event)).toBe('duplicate');
  expect(mockTx.paymentEvent.create).not.toHaveBeenCalled();
  expect(mockTx.payment.update).not.toHaveBeenCalled();
});
