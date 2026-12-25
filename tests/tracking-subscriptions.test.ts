import { EventEmitter } from 'node:events';

const mockSubscriber = Object.assign(new EventEmitter(), {
  subscribe: jest.fn(async (_channel: string) => 1),
  quit: jest.fn(async () => 'OK'),
  disconnect: jest.fn()
});
const mockOrder = { id: 'order-1', status: 'READY', assignments: [], history: [], payment: null } as {
  id: string; status: string; assignments: Array<{ riderId: string }>; history: unknown[]; payment: null
};
const mockFindOrder = jest.fn(async () => mockOrder);
const mockFindAssignment = jest.fn(async () => ({ riderId: 'rider-1' }));
jest.mock('../src/services/resources', () => ({
  redis: { duplicate: () => mockSubscriber },
  db: { order: { findFirst: mockFindOrder }, deliveryAssignment: { findUnique: mockFindAssignment } }
}));
jest.mock('../src/modules/riders/location', () => ({ coordinates: jest.fn(async () => null) }));
import { observeTracking } from '../src/modules/tracking/service';

const tick = () => new Promise<void>(resolve => setImmediate(resolve));
test('subscribes only to the order and its assigned rider', async () => {
  const updates = jest.fn();
  const stop = await observeTracking('order-1', 'customer-1', updates);
  expect(stop).not.toBeNull();
  expect(mockSubscriber.subscribe).toHaveBeenCalledWith('order:status:order-1');
  const before = mockFindOrder.mock.calls.length;
  mockSubscriber.emit('message', 'rider:location:other', '{}');
  await tick();
  expect(mockFindOrder).toHaveBeenCalledTimes(before);
  mockOrder.assignments = [{ riderId: 'rider-1' }];
  mockSubscriber.emit('message', 'order:status:order-1', '{}');
  await tick();
  expect(mockSubscriber.subscribe).toHaveBeenCalledWith('rider:location:rider-1');
  mockSubscriber.emit('message', 'rider:location:rider-1', '{}');
  await tick();
  expect(updates.mock.calls.length).toBeGreaterThanOrEqual(3);
  if (stop) await stop();
  expect(mockSubscriber.quit).toHaveBeenCalledTimes(1);
});
