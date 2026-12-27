jest.mock('../src/services/resources', () => ({
  db: {
    restaurant: {
      findMany: jest.fn().mockResolvedValue([{ id: '11111111-1111-4111-8111-111111111111', name: 'Tomato', lat: 28, lng: 77 }]),
      findUnique: jest.fn().mockResolvedValue({ id: '11111111-1111-4111-8111-111111111111', name: 'Tomato' })
    },
    menuItem: { findMany: jest.fn().mockResolvedValue([{ id: 'meal', name: 'Soup', price: '12.50' }]) }
  },
  redis: { ping: jest.fn().mockResolvedValue('PONG') },
  log: jest.fn()
}));
import { app } from '../src/app';
import { type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
let server: Server;
let base: string;
beforeAll(async () => {
  server = app.listen(0);
  await new Promise<void>(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
});
afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
});
test('lists restaurants and rejects invalid pagination', async () => {
  const response = await fetch(base + '/api/restaurants?limit=10');
  expect(response.status).toBe(200);
  expect((await response.json() as { restaurants: unknown[] }).restaurants).toHaveLength(1);
  expect((await fetch(base + '/api/restaurants?limit=0')).status).toBe(400);
});
test('serves a menu and documents the API', async () => {
  const response = await fetch(base + '/api/restaurants/11111111-1111-4111-8111-111111111111/menu');
  expect(response.status).toBe(200);
  expect((await response.json() as { items: unknown[] }).items).toHaveLength(1);
  expect((await fetch(base + '/api/restaurants/invalid/menu')).status).toBe(400);
  expect((await fetch(base + '/docs/openapi.json')).status).toBe(200);
});
test('serves the browser application assets', async () => {
  const page = await fetch(base + '/');
  expect(page.status).toBe(200);
  expect(page.headers.get('content-type')).toContain('text/html');
  expect(await page.text()).toContain('Tomato Live');
  const script = await fetch(base + '/app.js');
  expect(script.status).toBe(200);
  expect(script.headers.get('content-type')).toContain('javascript');
  expect(await script.text()).toContain('/api/restaurants?limit=100');
  const styles = await fetch(base + '/styles.css');
  expect(styles.status).toBe(200);
  expect(styles.headers.get('content-type')).toContain('text/css');
});
