
import { distanceKm, trackingSnapshot } from '../src/modules/tracking/service';

jest.mock('../src/services/resources', () => ({
  db: {
    order: {
      findFirst: jest.fn()
    }
  },
  redis: {
    duplicate: jest.fn()
  }
}));

jest.mock('../src/modules/riders/location', () => ({
  coordinates: jest.fn()
}));

import { db } from '../src/services/resources';
import { coordinates } from '../src/modules/riders/location';

const mockFindOrder = jest.mocked(db.order.findFirst);
const mockCoordinates = jest.mocked(coordinates);

const orderId = '11111111-1111-4111-8111-111111111111';
const customerId = 'customer-1';

const baseOrder = {
  id: orderId,
  status: 'READY',
  destinationLat: 28.6139,
  destinationLng: 77.2090,
  assignments: [],
  history: [],
  payment: { status: 'SUCCEEDED' }
};

beforeEach(() => {
  jest.clearAllMocks();
});

test('calculates distance between two coordinates', () => {
  const distance = distanceKm(
    { lat: 28.6139, lng: 77.2090 },
    { lat: 28.7041, lng: 77.1025 }
  );

  expect(distance).toBeGreaterThan(10);
  expect(distance).toBeLessThan(20);
});

test('returns null when the order does not belong to the customer or does not exist', async () => {
  mockFindOrder.mockResolvedValue(null);

  const result = await trackingSnapshot(orderId, customerId);

  expect(result).toBeNull();
  expect(mockFindOrder).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { id: orderId, customerId }
    })
  );
});

test('calculates estimated arrival for a picked-up order with rider coordinates', async () => {
  mockFindOrder.mockResolvedValue({
    ...baseOrder,
    status: 'PICKED_UP',
    assignments: [{ riderId: 'rider-1' }]
  } as never);

  mockCoordinates.mockResolvedValue({
    lat: 28.6139,
    lng: 77.2090,
    timestamp: new Date().toISOString()
  });

  const before = Date.now();
  const result = await trackingSnapshot(orderId, customerId);
  const after = Date.now();

  expect(result).not.toBeNull();
  expect(result?.assigned).toBe(true);
  expect(result?.rider).not.toBeNull();
  expect(result?.estimatedArrival).not.toBeNull();

  const eta = new Date(result!.estimatedArrival!).getTime();

  expect(eta).toBeGreaterThanOrEqual(before);
  expect(eta).toBeLessThanOrEqual(after + 1000);
});

test('returns null rider location and ETA when coordinates are unavailable', async () => {
  mockFindOrder.mockResolvedValue({
    ...baseOrder,
    status: 'PICKED_UP',
    assignments: [{ riderId: 'rider-1' }]
  } as never);

  mockCoordinates.mockResolvedValue(null);

  const result = await trackingSnapshot(orderId, customerId);

  expect(result).not.toBeNull();
  expect(result?.assigned).toBe(true);
  expect(result?.rider).toBeNull();
  expect(result?.estimatedArrival).toBeNull();
});
