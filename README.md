# Tomato Live

This workspace contains a partial implementation of the food delivery backend. It includes the Prisma data model and initial migration, order lifecycle services, Redis GEO location ingestion, a BullMQ dispatch worker, tracking snapshots and subscriptions, and deterministic support responses.

## Current scope

The HTTP server exposes `GET /health`, `GET /api/restaurants`, `GET /api/restaurants/:id/menu`, `GET /docs` and `GET /docs/openapi.json`. Order, rider, tracking and support controllers are defined in `src/routes/business.ts` as an unmounted router factory that expects an established request context. Authentication, the payment webhook and evaluation endpoints remain unimplemented. The project is therefore **not ready for production or automated evaluation**. Payment status must not be treated as verified merely because a database field is set.

`createApp` in `src/app.ts` accepts a host-supplied business context and includes the business routes and their OpenAPI paths when one is supplied. The standalone server does not supply that context. The payment business processor in `src/modules/payments/service.ts` handles an already verified event, checks its amount and records it idempotently. It is not a webhook endpoint.

The standalone `/docs/openapi.json` describes the routes actually mounted. `/docs/business.openapi.json` also provides the business integration contract, including order, rider, tracking and support schemas. These business routes are not available on the standalone server. The docs page is a reference page and does not bundle the interactive Swagger UI.

## Integration status

- M2 order transitions, payment-state gate, history and dispatch outbox are implemented at the service layer.
- M3 validates location updates, stores fresh coordinates in Redis and sweeps stale riders after 60 seconds.
- M4 uses order locks, conditional capacity reservations, unique assignments, expiring offers and worker reconciliation.
- M5 provides tracking snapshots, ETA calculation and SSE transport. M7 provides deterministic answers based on order data.
- M1 authentication and M6 webhook verification remain external integration work. The standalone server does not mount the business router. Evaluation actor creation is also pending.

## Layout

- `src/config` — environment parsing
- `src/modules/orders` — order creation and transitions
- `src/modules/riders` — location ingestion and freshness
- `src/modules/dispatch` — offers, reservations and acceptance
- `src/modules/tracking` — snapshots and event subscriptions
- `src/modules/tracking/stream.ts` — SSE framing, heartbeats, disconnect cleanup and backpressure handling
- `src/modules/tracking/http.ts` — adapter from tracking subscriptions to SSE responses, currently unmounted
- `src/modules/support` — deterministic answers and delay classification
- `src/modules/restaurants` — public restaurant and menu routes
- `src/app.ts` — HTTP application and request error handling
- `src/docs` — OpenAPI description of the public routes
- `src/services` — shared database, queue and Redis connections
- `src/workers` — dispatch processing and recovery
- `prisma` — schema and SQL migrations
- `tests` — integration test source

## Local development

Use Node.js 24, npm, PostgreSQL 16 and Redis 7. The compose file starts the local database and Redis.

```sh
cp .env.example .env
npm install
docker compose up -d
npx prisma generate
npm run migrate
npm run build
```

The Prisma CLI reads `.env`. For application processes, load it explicitly:

```sh
node --env-file=.env dist/server.js
node --env-file=.env dist/workers/dispatch.js
```

Run integration tests against the isolated test services. They use ports 5433 and 6380 and do not share the application database or Redis instance. The test command applies migrations to the test database first.

```sh
docker compose --profile test up -d --wait postgres-test redis-test
npm test
```

To use separate test services, set `TEST_DATABASE_URL` and `TEST_REDIS_URL` before running tests. Never point these variables at application data. Stop the test services with `docker compose --profile test stop postgres-test redis-test`.

## Environment

- `DATABASE_URL` — PostgreSQL connection string
- `REDIS_URL` — Redis connection string
- `PORT` — HTTP port, default 3000
- `DISPATCH_RADIUS_KM` — search radius, default 5
- `RIDER_SPEED_KMH` — ETA speed, default 25
- `JWT_SECRET`, `PAYMENT_WEBHOOK_SECRET`, `ENABLE_EVAL_ENDPOINTS`, `NODE_ENV` — listed in the example for the requested application contract; currently unused by the implementation

## Dispatch behavior

Order row locks serialize offer creation and acceptance. Conditional rider updates reserve capacity. A unique assignment constraint and a partial unique pending-offer index provide database safeguards. Expiration and rejection release reservations. The worker periodically reconciles ready orders and expired offers, and publishes transactional outbox events. GPS coordinates and freshness timestamps live in Redis.

The SQL migration includes constraints not expressible in the Prisma schema. Deploy migrations with `npm run migrate` before starting workers. The Dockerfile builds the current partial application image with `docker build -t tomato-live .`. No production deployment is configured.

## Local dispatch simulation

The simulator creates 100 riders and 200 orders through the order and location services. It uses local fixture payment statuses, sends moving GPS pings every five seconds, and accepts offers through the dispatch service. It starts its own BullMQ dispatch worker and shuts it down when the run ends.

Use a **dedicated disposable PostgreSQL database and Redis instance**. The simulator leaves its generated records in place for inspection. It must never be run against production data.

With the dedicated services migrated, run

```powershell
npm run simulate
```

The final `simulation.result` log reports delivered and uncompleted orders, duplicate assignments, and capacity violations. The run exits with a nonzero status if any orders remain uncompleted or violations are detected.
