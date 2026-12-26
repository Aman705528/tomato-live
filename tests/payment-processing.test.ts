
import { Prisma } from '@prisma/client';

const mockTx = {
  $queryRaw: jest.fn(),
  payment: { findUnique: jest.fn(), update: jest.fn() },
  paymentEvent: { findUnique: jest.fn(), create: jest.fn() }
};

jest.mock('../src/services/resources', () => ({
  db: {
    $transaction: (fn: (tx: typeof mockTx) => unknown) => fn(mockTx),
    paymentEvent: { findUnique: jest.fn() }
  }
}));

import { applyPaymentEvent } from '../src/modules/payments/service';

const orderId = '11111111-1111-4111-8111-111111111111';

const event = {
  id: 'event-1',
  type: 'payment.succeeded' as const,
  data: { order_id: orderId, amount: 100 }
};

beforeEach(() => {
  jest.resetAllMocks();

  mockTx.payment.findUnique.mockResolvedValue({
    id: 'payment-1',
    amount: new Prisma.Decimal('100.00')
  });

  mockTx.paymentEvent.findUnique.mockResolvedValue(null);
});

test('records a matching payment event and updates payment state', async () => {
  expect(await applyPaymentEvent(event)).toBe('applied');

  expect(mockTx.paymentEvent.create).toHaveBeenCalledWith({
    data: { id: 'event-1', paymentId: 'payment-1' }
  });

  expect(mockTx.payment.update).toHaveBeenCalledWith({
    where: { id: 'payment-1' },
    data: { status: 'SUCCEEDED' }
  });
});

test('does not apply mismatched amounts', async () => {
  await expect(
    applyPaymentEvent({
      ...event,
      data: { ...event.data, amount: 99 }
    })
  ).rejects.toThrow('amount mismatch');

  expect(mockTx.paymentEvent.create).not.toHaveBeenCalled();
  expect(mockTx.payment.update).not.toHaveBeenCalled();
});

test('repeated events do not update payment again', async () => {
  mockTx.paymentEvent.findUnique.mockResolvedValue({
    payment: { orderId }
  });

  expect(await applyPaymentEvent(event)).toBe('duplicate');

  expect(mockTx.paymentEvent.create).not.toHaveBeenCalled();
  expect(mockTx.payment.update).not.toHaveBeenCalled();
});

test('rejects payment events when payment does not exist', async () => {
  mockTx.payment.findUnique.mockResolvedValue(null);

  await expect(
    applyPaymentEvent(event)
  ).rejects.toThrow('Payment not found');

  expect(mockTx.payment.update).not.toHaveBeenCalled();
});

test('rejects invalid payment event data', async () => {
  await expect(
    applyPaymentEvent({
      ...event,
      data: { ...event.data, amount: -100 }
    })
  ).rejects.toThrow();

  expect(mockTx.paymentEvent.create).not.toHaveBeenCalled();
});

test('rejects duplicate event ID associated with another order', async () => {
  mockTx.paymentEvent.findUnique.mockResolvedValue({
    payment: {
      orderId: '22222222-2222-4222-8222-222222222222'
    }
  });

  await expect(
    applyPaymentEvent(event)
  ).rejects.toThrow('Payment event belongs to another order');
});


test('rejects an empty payment event ID', async () => {
  await expect(
    applyPaymentEvent({ ...event, id: '' })
  ).rejects.toThrow();

  expect(mockTx.paymentEvent.create).not.toHaveBeenCalled();
  expect(mockTx.payment.update).not.toHaveBeenCalled();
});

test('rejects payment event IDs longer than 200 characters', async () => {
  await expect(
    applyPaymentEvent({ ...event, id: 'e'.repeat(201) })
  ).rejects.toThrow();

  expect(mockTx.paymentEvent.create).not.toHaveBeenCalled();
});

test('rejects an invalid order UUID', async () => {
  await expect(
    applyPaymentEvent({
      ...event,
      data: { ...event.data, order_id: 'invalid-order-id' }
    })
  ).rejects.toThrow();

  expect(mockTx.payment.update).not.toHaveBeenCalled();
});

test('rejects unsupported payment event types', async () => {
  await expect(
    applyPaymentEvent({
      ...event,
      type: 'payment.failed' as 'payment.succeeded'
    })
  ).rejects.toThrow();

  expect(mockTx.paymentEvent.create).not.toHaveBeenCalled();
});

