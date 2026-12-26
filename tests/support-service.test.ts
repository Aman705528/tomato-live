
jest.mock('../src/modules/tracking/service', () => ({
  trackingSnapshot: jest.fn()
}));

import { trackingSnapshot } from '../src/modules/tracking/service';
import {
  askSupport,
  DeterministicSupport
} from '../src/modules/support/service';

const mockSnapshot = {
  id: 'order-1',
  status: 'PLACED',
  assigned: false,
  rider: null,
  estimatedArrival: null,
  paymentStatus: 'SUCCEEDED',
  history: []
} as unknown as NonNullable<
  Awaited<ReturnType<typeof trackingSnapshot>>
>;

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(trackingSnapshot).mockResolvedValue(mockSnapshot);
});

test('generates a deterministic support answer', async () => {
  const provider = new DeterministicSupport();

  const answer = await provider.answer(
    'Where is my order?',
    mockSnapshot,
    'UNKNOWN'
  );

  expect(answer).toContain('Order status: PLACED');
  expect(answer).toContain('A current rider location is unavailable.');
  expect(answer).toContain('An arrival estimate is currently unavailable.');
  expect(answer).toContain('The reason for any delay is unknown.');
});

test('includes rider location and ETA when available', async () => {
  const provider = new DeterministicSupport();

  const snapshot = {
    ...mockSnapshot,
    rider: { lat: 28.6, lng: 77.2 },
    estimatedArrival: '2026-12-26T15:00:00.000Z'
  };

  const answer = await provider.answer(
    'Where is my rider?',
    snapshot as typeof mockSnapshot,
    'RIDER_TRAVEL_DELAY'
  );

  expect(answer).toContain('The rider location is available in tracking.');
  expect(answer).toContain('Estimated arrival:');
  expect(answer).toContain('rider travel delay');
});

test('returns null when order does not belong to customer', async () => {
  jest.mocked(trackingSnapshot).mockResolvedValue(null);

  const result = await askSupport(
    'another-customer',
    'order-1',
    'Where is my order?'
  );

  expect(result).toBeNull();
});

test('uses the supplied support provider', async () => {
  const customProvider = {
    answer: jest.fn().mockResolvedValue('Custom support response')
  };

  const result = await askSupport(
    'customer-1',
    'order-1',
    'Where is my order?',
    customProvider
  );

  expect(result?.answer).toBe('Custom support response');
  expect(customProvider.answer).toHaveBeenCalledTimes(1);
});
