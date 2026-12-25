import type { Request, Response } from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

jest.mock('../src/services/resources', () => ({
  redis: { ping: jest.fn().mockResolvedValue('PONG') },
  log: jest.fn(),
  db: {
    $queryRaw: jest.fn().mockResolvedValue([]),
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
import { createApp } from '../src/app';
import { createOrder } from '../src/modules/orders/service';
import { askSupport } from '../src/modules/support/service';
import { acceptOffer } from '../src/modules/dispatch/service';
import { db } from '../src/services/resources';
import { streamOrderTracking } from '../src/modules/tracking/http';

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

test('composes tracking and support HTTP routes using a test-only context', async () => {
  // This fixture only supplies the application context for route composition tests.
  const testOnlyContext = {
    customerId: () => 'test-customer',
    riderId: () => id,
    actor: () => ({ role: 'CUSTOMER' as const, profileId: 'test-customer' })
  };
  jest.mocked(askSupport).mockResolvedValue({ answer: 'Order status: PLACED.', delayReason: 'UNKNOWN' });
  jest.mocked(streamOrderTracking).mockImplementation(async (res) => {
    res.status(204).end();
    return true;
  });
  const server: Server = createApp(testOnlyContext).listen(0);
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address() as AddressInfo;
  const base = 'http://127.0.0.1:' + address.port;
  try {
    const support = await fetch(base + '/api/support/ask', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ orderId: id, question: 'Where is my order?' })
    });
    expect(support.status).toBe(200);
    expect(await support.json()).toEqual({ answer: 'Order status: PLACED.', delayReason: 'UNKNOWN' });
    expect(askSupport).toHaveBeenCalledWith('test-customer', id, 'Where is my order?');

    const tracking = await fetch(base + '/api/orders/' + id + '/track');
    expect(tracking.status).toBe(204);
    expect(streamOrderTracking).toHaveBeenCalledWith(expect.anything(), id, 'test-customer');
    const spec = await (await fetch(base + '/docs/openapi.json')).json() as { paths: Record<string, Record<string, unknown>> };
    expect(spec.paths['/api/orders/{id}/track']).toHaveProperty('get');
    expect(spec.paths['/api/support/ask']).toHaveProperty('post');
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test('keeps business routes unmounted when no application context is supplied', async () => {
  const server: Server = createApp().listen(0);
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  try {
    const response = await fetch(base + '/api/support/ask', { method: 'POST' });
    expect(response.status).toBe(404);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
