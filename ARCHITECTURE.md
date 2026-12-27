# Tomato Live architecture

## Runtime and data flow

```mermaid
flowchart LR
    Client --> API[Express API]
    API --> Orders[Order service]
    API --> Rider[Location service]
    API --> Track[Tracking service and SSE]
    API --> Support[Support service]
    Orders --> PG[(PostgreSQL via Prisma)]
    Rider --> Redis[(Redis GEO and timestamps)]
    Rider --> PubSub[Redis location Pub/Sub]
    Orders --> Outbox[PostgreSQL outbox]
    Outbox --> Worker[BullMQ dispatch worker]
    Worker --> Queue[(Redis queue)]
    Worker --> PG
    Worker --> Redis
    PubSub --> Track
    Worker --> StatusEvents[Redis status Pub/Sub]
    StatusEvents --> Track
    Track --> Support
```

The API and dispatch worker are separate Node.js processes. PostgreSQL stores durable business state. Redis stores rider positions, ping timestamps, queue data, and live Pub/Sub events.

## Main data model

- `Restaurant` owns menu items and receives orders.
- `MenuItem` stores the available price used when an order is created.
- `Customer` owns orders.
- `Order` stores status, total, destination, items, payment, offers, assignment, and status history.
- `Payment` stores the amount and current payment state for an order.
- `PaymentEvent` records processed event IDs.
- `Rider` stores capacity, reserved load, and durable online state.
- `RiderOffer` records an offer, its rider, state, and expiry.
- `DeliveryAssignment` has a unique `orderId`, enforcing at most one assignment per order.
- `OrderStatusHistory` records each accepted state transition.
- `IdempotencyRecord` has a unique customer and key pair and links the key to its order.
- `Outbox` stores dispatch and status events created with database changes.

## Order lifecycle

```mermaid
stateDiagram-v2
    [*] --> PLACED
    PLACED --> ACCEPTED: payment succeeded
    PLACED --> CANCELLED: permitted cancellation
    ACCEPTED --> READY
    ACCEPTED --> CANCELLED: permitted cancellation
    READY --> PICKED_UP
    PICKED_UP --> DELIVERED
```

Order creation prices menu items in PostgreSQL and writes the order, payment record, initial history, and idempotency record in one transaction. Repeated requests with the same customer and key return the original order when the request matches.

Transitions lock the order row, check the current state, update the order, append history, and write an outbox event. The payment gate prevents `ACCEPTED` while the payment state is pending.

## Dispatch and race protection

```mermaid
sequenceDiagram
    participant API
    participant DB as PostgreSQL
    participant W as Dispatch worker
    participant R as Redis GEO
    participant Rider
    API->>DB: Transition order to READY and write outbox event
    W->>DB: Read and publish dispatch job
    W->>R: Find nearby fresh riders in distance order
    W->>DB: Lock order and conditionally reserve rider capacity
    W->>DB: Create pending offer
    W->>Rider: Offer appears in rider offer list
    Rider->>DB: Accept before expiry
    DB-->>Rider: Unique assignment and offer accepted
```

The worker reserves capacity with a conditional update that only succeeds while `reserved < capacity`. Order row locks serialize competing offers and acceptance. The unique assignment constraint is the database-level final guard against duplicate assignment. A partial unique index permits only one pending offer per order.

Offers expire after 30 seconds. Expiry and rejection update only pending offers and release the reservation in the same transaction. Late acceptance fails when the offer is expired. The worker retries jobs and periodically reconciles ready orders and expired offers.

## Rider locations

Accepted pings update the rider's Redis GEO position and timestamp, then publish a location event. The location update script rejects an older timestamp than the latest recorded ping. Redis GEO radius queries return candidates ordered by distance. The dispatch service checks freshness before and during reservation.

The worker sweeps timestamps older than 60 seconds and removes stale GEO entries. PostgreSQL is not used for historical per-ping storage. The current ingestion path still checks the rider record in PostgreSQL and conditionally updates its online flag.

## Tracking and support

The tracking snapshot reads order status, history, assignment, rider coordinates, and payment status. Once picked up, ETA uses haversine distance to the customer and the configured rider speed.

SSE sends an initial tracking snapshot, then order status or assigned-rider location updates. Redis subscriptions are scoped to the order and assigned rider. The stream sends 15-second heartbeats, closes on disconnect, and destroys a slow connection when response writes apply backpressure.

Support reads the same order-backed snapshot and classifies delay from current status, payment state, assignment, and elapsed time. `DeterministicSupport` returns a template based on available fields. `SupportProvider` is an extension point.

## Local deployment and testing

Docker Compose supplies PostgreSQL and Redis. The API starts with `npm start`; the dispatch worker starts separately with `npm run worker`. Test services use separate PostgreSQL and Redis ports and `npm test` applies the test migration before running Jest.

The simulator creates 100 riders and 200 orders, moves rider locations, and exercises real dispatch services and BullMQ. Run it only with dedicated disposable data because it leaves generated records behind.

## Current integration limits

- The standalone Express application only mounts business routes when a `BusinessContext` is supplied. `src/server.ts` starts the app without one.
- Compose does not define API or worker services. Those processes need separate deployment definitions.
- Redis has no persistence configuration in the local Compose file.
- The payment service processes an event supplied by a host integration. This document describes business state flow only.
- Support uses deterministic output unless a host supplies another provider.
