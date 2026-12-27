import express, { type ErrorRequestHandler } from 'express';
import path from 'node:path';
import { ZodError } from 'zod';
import { db, redis, log } from './services/resources';
import { catalogRouter } from './modules/restaurants/catalog';
import { openapi } from './docs/openapi';
import { businessOpenapi } from './docs/business';
import { createBusinessRouter, type BusinessContext } from './routes/business';
import { DomainError } from './utils/domain-error';

export function createApp(context?: BusinessContext) {
const app = express();
app.use(express.json({ limit: '256kb' }));
app.get('/health', async (_req, res) => {
  try {
    await Promise.all([db.$queryRaw`SELECT 1`, redis.ping()]);
    res.json({ status: 'ok' });
  } catch {
    res.status(503).json({ status: 'unavailable' });
  }
});
app.use('/api/restaurants', catalogRouter);
if (context) app.use('/api', createBusinessRouter(context));
const specification = context ? businessOpenapi : openapi;
app.get('/docs/openapi.json', (_req, res) => { res.json(specification); });
app.get('/docs/business.openapi.json', (_req, res) => {
  res.json(context ? businessOpenapi : {
    ...businessOpenapi,
    info: { ...businessOpenapi.info, description: 'Integration contract. Business routes are not mounted in the standalone server.' }
  });
});
app.get('/docs', (_req, res) => {
  const entries = Object.entries(specification.paths).flatMap(([path, methods]) =>
    Object.keys(methods).map(method => '<li>' + method.toUpperCase() + ' ' + path + '</li>')).join('');
  const contract = context ? '' : '<p><a href="/docs/business.openapi.json">Business API integration contract</a> (not mounted in the standalone server)</p>';
  res.type('html').send('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tomato Live API</title></head><body><h1>Tomato Live API</h1><p>API reference</p><ul>' + entries + '</ul><a href="/docs/openapi.json">OpenAPI 3 specification</a>' + contract + '</body></html>');
});
app.use(express.static(path.join(__dirname, '..', 'client')));
app.use((_req, res) => { res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } }); });
const errors: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
  if (error instanceof DomainError) {
    res.status(error.status).json({ error: { code: error.code, message: error.message } });
    return;
  }
  if (error instanceof ZodError || error instanceof SyntaxError) {
    res.status(400).json({ error: { code: 'INVALID_REQUEST', message: 'Invalid request' } });
    return;
  }
  log('http.error', { error: String(error) });
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } });
};
app.use(errors);
return app;
}

export const app = createApp();
