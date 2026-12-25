import type { Request, Response } from 'express';

jest.mock('../src/services/resources', () => ({
  db: {
    order: { findFirst: jest.fn() },
    riderOffer: { findMany: jest.fn() }
  }
}));
jest.mock('../src/modules/orders/service', () => ({
  ...jest.requireActual('../src/modules/orders/service'),
  createOrder: jest.fn(),
  transition: jest.fn()
}));
jest.mock('../src/modules/support/service', () => ({ askSupport: jest.fn() }));
jest.mock('../src/modules/tracking/http', () => ({ streamOrderTracking: jest.fn() }));
jest.mock('../src/modules/riders/location', () => ({
  ...jest.requireActual('../src/modules/riders/location'),
  ingestLocation: jest.fn()
}));
jest.mock('../src/modules/dispatch/service', () => ({ acceptOffer: jest.fn(), expireOffer: jest.fn() }));

import { createBusinessRouter } from '../src/routes/business';
import { createOrder } from '../src/modules/orders/service';
import { askSupport } from '../src/modules/support/service';
import { acceptOffer } from '../src/modules/dispatch/service';
import { db } from '../src/services/resources';

const id = '11111111-1111-4111-8111-111111111111';
const context = {
  customerId: () => 'customer',
  riderId: () => id,
  actor: () => ({ role: 'CUSTOMER' as const, profileId: 'customer' })
};
const router = createBusinessRouter(context);
type RouteLayer = { route?: { path: string; methods: Record<string, boolean>; stack: Array<{ handle: (req: Request, res: Response) => Promise<void> }> } };
async function invoke(method: string, path: string, body: unknown = {}, params: Record<string, string> = {}) {
  const layers = router.stack as unknown as RouteLayer[];
  const route = layers.find(layer => layer.route?.path === path && layer.route.methods[method])?.route;
  if (!route) throw new Error('Missing route');
  const response = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis(), end: jest.fn() };
  const request = { body, params, get: () => 'request-key' } as unknown as Request;
  await route.stack[0]!.handle(request, response as unknown as Response);
  return response;
}
beforeEach(() => jest.clearAllMocks());
test('creates orders with the request context and numeric totals', async () => {
  jest.mocked(createOrder).mockResolvedValue({ id, total: 100 } as unknown as Awaited<ReturnType<typeof createOrder>>);
  const body = { restaurantId: id, destinationLat: 28, destinationLng: 77, items: [{ menuItemId: id, quantity: 1 }] };
  const response = await invoke('post', '/orders', body);
  expect(createOrder).toHaveBeenCalledWith('customer', body, 'request-key');
  expect(response.status).toHaveBeenCalledWith(201);
  expect(response.json).toHaveBeenCalledWith({ id, total: 100 });
});
test('returns not found when support has no order data', async () => {
  jest.mocked(askSupport).mockResolvedValue(null);
  const response = await invoke('post', '/support/ask', { orderId: id, question: 'Where is my order?' });
  expect(askSupport).toHaveBeenCalledWith('customer', id, 'Where is my order?');
  expect(response.status).toHaveBeenCalledWith(404);
});
test('returns offer identifiers in the evaluation format', async () => {
  jest.mocked(db.riderOffer.findMany).mockResolvedValue([{ id: 'offer', orderId: 'order' }] as never);
  const response = await invoke('get', '/riders/:id/offers', {}, { id });
  expect(response.json).toHaveBeenCalledWith({ offers: [{ offer_id: 'offer', order_id: 'order' }] });
});
test('reports an unavailable offer', async () => {
  jest.mocked(acceptOffer).mockResolvedValue(false);
  const response = await invoke('post', '/riders/:id/offers/:offerId/accept', {}, { id, offerId: id });
  expect(response.status).toHaveBeenCalledWith(409);
});
