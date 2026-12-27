# Tomato Live – Food Delivery Backend

Tomato Live is a food delivery backend project designed around order management, rider dispatch, location tracking, and customer support.

The project uses Node.js, TypeScript, Express, PostgreSQL, Prisma, Redis, and BullMQ.

> **Project status:** Partial implementation. Authentication, payment webhook verification, evaluation endpoints, and standalone business-route integration are not yet complete. This project is not production-ready or ready for automated evaluation.

## Features

- Order creation and lifecycle management
- Idempotent order creation
- Order status history
- Redis GEO-based rider location tracking
- Rider location freshness and offline detection
- BullMQ-based asynchronous dispatch
- Rider capacity reservation and offer expiration
- Tracking snapshots and ETA calculation
- Server-Sent Events (SSE) transport
- Deterministic customer support responses
- PostgreSQL database with Prisma ORM
- OpenAPI documentation
- Browser app for the public restaurant catalog and menu

## Technology Stack

| Technology | Purpose |
|---|---|
| Node.js 24 | Runtime |
| TypeScript | Backend development |
| Express | HTTP server |
| PostgreSQL 16 | Relational database |
| Prisma | Database ORM |
| Redis 7 | Geospatial data and messaging |
| BullMQ | Background job processing |
| Jest | Automated testing |
| Docker | Local development services |

## Architecture

```text
Client
  |
  v
Express API
  |
  +---- Restaurant and Menu APIs
  |
  +---- Order Services
  |       |
  |       +---- PostgreSQL
  |       +---- Order History
  |       +---- Dispatch Outbox
  |
  +---- Rider Location Services
  |       |
  |       +---- Redis GEO
  |       +---- Location Updates
  |
  +---- Dispatch Queue
  |       |
  |       v
  |    BullMQ Worker
  |       |
  |       +---- Rider Offers
  |       +---- Capacity Reservation
  |       +---- Offer Expiration
  |
  +---- Tracking and Support Modules
          |
          +---- Tracking Snapshots
          +---- ETA Calculation
          +---- SSE Transport
          +---- Deterministic Support
```

## Project Structure

```text
tomato-live/
├── prisma/
│   ├── schema.prisma
│   └── migrations/
├── src/
│   ├── config/
│   ├── docs/
│   ├── modules/
│   │   ├── orders/
│   │   ├── riders/
│   │   ├── dispatch/
│   │   ├── tracking/
│   │   ├── payments/
│   │   ├── support/
│   │   └── restaurants/
│   ├── routes/
│   ├── services/
│   ├── workers/
│   ├── app.ts
│   └── server.ts
├── tests/
├── docker-compose.yml
├── Dockerfile
├── package.json
└── README.md
```

## Implementation Status

| Module | Description | Status |
|---|---|---|
| M1 | Authentication and authorization | Pending |
| M2 | Order management and lifecycle | Implemented at service level |
| M3 | Rider location tracking | Implemented |
| M4 | Asynchronous dispatch | Implemented; further load verification needed |
| M5 | Live tracking and ETA | Partial integration |
| M6 | Payment processing and webhook | Partial |
| M7 | Customer support | Deterministic implementation |

### Important Integration Limitations

- The standalone HTTP server currently exposes health, restaurant, menu, and documentation endpoints.
- Business routes are defined in `src/routes/business.ts`, but require a host-supplied business context.
- The standalone server does not currently provide that context or mount the business router.
- Tracking and support modules exist, but their business HTTP endpoints are not available on the standalone server.
- Payment processing handles an event assumed to have been verified by the host application. It does not implement webhook signature verification.
- Evaluation actor creation is pending.
- Authentication and authorization are not implemented.

## API Documentation

Run the server and open:

- `GET /docs` – API documentation page
- `GET /docs/openapi.json` – Documentation for currently exposed public endpoints
- `GET /docs/business.openapi.json` – Business API integration contract

The business contract describes the following routes, which are not currently mounted on the standalone server:

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/orders` | Create an order |
| GET | `/api/orders/:id` | Retrieve an order |
| POST | `/api/orders/:id/status` | Update order status |
| GET | `/api/orders/:id/track` | Stream tracking events |
| POST | `/api/riders/:id/location` | Update rider location |
| GET | `/api/riders/:id/offers` | List rider offers |
| POST | `/api/riders/:id/offers/:offerId/accept` | Accept an offer |
| POST | `/api/riders/:id/offers/:offerId/reject` | Reject an offer |
| POST | `/api/support/ask` | Ask an order-related support question |

## Prerequisites

- Node.js 24
- npm
- Docker Desktop
- PostgreSQL 16
- Redis 7

## Local Setup

Clone the repository:

```bash
git clone <YOUR_GITHUB_REPOSITORY_URL>
cd tomato-live
```

Install dependencies:

```bash
npm install
```

Create the environment file:

```bash
cp .env.example .env
```

Start the development services:

```bash
docker compose up -d
```

Generate Prisma Client:

```bash
npx prisma generate
```

Apply database migrations:

```bash
npm run migrate
```

Build the project:

```bash
npm run build
```

## Environment Variables

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection |
| `REDIS_URL` | Redis connection |
| `PORT` | HTTP server port; default 3000 |
| `DISPATCH_RADIUS_KM` | Rider search radius |
| `RIDER_SPEED_KMH` | ETA calculation speed |
| `JWT_SECRET` | Listed in example configuration; currently unused |
| `PAYMENT_WEBHOOK_SECRET` | Listed in example configuration; currently unused |
| `ENABLE_EVAL_ENDPOINTS` | Listed in example configuration; currently unused |
| `NODE_ENV` | Runtime environment |

Never commit `.env` or real credentials to GitHub.

## Running the Application

Start the API server:

```bash
node --env-file=.env dist/server.js
```

Open [http://localhost:3000](http://localhost:3000) to use the browser app. It loads the service health, restaurant list, search results, and menu items from the existing Express API. No frontend build step or additional package install is needed.

The current browser app is a read-only restaurant and menu browser. Order placement and role-based screens are unavailable while the standalone server has no business request context.

Start the dispatch worker separately:

```bash
node --env-file=.env dist/workers/dispatch.js
```

Health check:

```text
GET http://localhost:3000/health
```

## Testing

Start the isolated test services:

```bash
docker compose --profile test up -d --wait postgres-test redis-test
```

Run tests:

```bash
npm test
```

Build:

```bash
npm run build
```

The test environment uses separate database and Redis services. Do not point test configuration at production data.

Previously verified locally:

- 8 test suites passed
- 37 tests passed
- TypeScript build passed

These results describe the last recorded verification and should be rerun before submission.

## Dispatch Simulation

The project includes a local dispatch simulation involving:

- 100 riders
- 200 orders
- Moving rider GPS updates
- Offer acceptance
- Delivery completion checks
- Duplicate assignment checks
- Rider capacity violation checks

Run it against dedicated disposable PostgreSQL and Redis services:

```powershell
npm run simulate
```

The simulator leaves generated records in the database. Never run it against production data.

## Current Limitations

This is an ongoing backend engineering project. The following work remains:

1. Authentication and authorization integration.
2. Business router integration with an appropriate verified request context.
3. Signed payment webhook integration.
4. Evaluation actor endpoint.
5. End-to-end verification of the complete business API.
6. Final automated evaluation and deployment checks.

## License

Add a license before distributing this project publicly.
