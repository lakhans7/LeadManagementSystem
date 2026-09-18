# Architecture

## Goals

- Ingest leads from Facebook, Instagram, Google, web forms, events, meetups, calls, and email.
- Preserve source data while normalizing it into one lead model.
- Support synchronous API reads and asynchronous processing.
- Remain correct when consumers are slow, workers restart, messages are duplicated, or a provider sends the same lead twice.
- Demonstrate production patterns at 100 requests per second (RPS).

## Logical components

```mermaid
flowchart LR
  Sources[Lead sources and simulator] --> Gateway[Go ingestion API]
  Gateway --> Kafka[(Kafka topics)]
  Kafka --> Normalizer[Normalizer and deduplicator]
  Normalizer --> PG[(PostgreSQL OLTP)]
  Normalizer --> Mongo[(MongoDB raw payloads)]
  PG --> Outbox[Transactional outbox publisher]
  Outbox --> Kafka
  Kafka --> Fast[Fast consumers: routing, notifications]
  Kafka --> Slow[Slow consumers: enrichment, scoring, exports]
  Kafka --> Analytics[Analytics consumer]
  Analytics --> TSDB[(TimescaleDB)]
  API[Go query API] --> PG
  API --> TSDB
  UI[Next.js operator UI] --> API
  API --> Auth[OIDC provider]
  Gateway --> Metrics[Prometheus and tracing]
  Fast --> Metrics
  Slow --> Metrics
```

## Service boundaries

| Component | Responsibility | Must not do |
|---|---|---|
| Ingestion API | Validate envelope, authenticate source, assign correlation ID, accept safely | Perform slow enrichment inline |
| Normalizer | Map provider payloads to canonical lead data, deduplicate, persist | Treat provider payload as canonical forever |
| Routing worker | Assign owner/team and publish assignment events | Block the ingestion path |
| Enrichment/scoring worker | Call slow external services with limits and retries | Hold Kafka partitions indefinitely |
| Query API | Read models and administrative actions | Write directly around domain rules |
| Simulator | Generate realistic, duplicate, malformed, delayed, and burst traffic | Bypass the public contract |

## Request path

1. Authenticate and authorize the source or user.
2. Validate the request envelope and reject invalid payloads with a stable error.
3. Compute an idempotency key from provider event ID, or require one from the client.
4. Write an inbox record and raw payload; publish through the outbox.
5. Return `202 Accepted` with `event_id` when processing is asynchronous.
6. Workers consume, commit side effects, then commit Kafka offsets.

### Example: web form submission

Request:

```http
POST /v1/ingestion/leads
Authorization: Bearer <source-access-token>
Idempotency-Key: webform:checkout-8472
Content-Type: application/json

{
  "tenant_id": "6f7c2c4a-0c5a-4b8d-ae21-6f9dc4b3e101",
  "source": "webform",
  "provider_event_id": "checkout-8472",
  "occurred_at": "2026-09-08T12:00:00Z",
  "contact": {
    "name": "Asha Rao",
    "email": "ASHA.RAO@example.com",
    "phone": "+1 (415) 555-0138"
  },
  "campaign": "fall-demo",
  "consent": {
    "purpose": "sales_contact",
    "granted": true,
    "captured_at": "2026-09-08T11:59:58Z"
  },
  "attributes": {"company_size": "51-200"}
}
```

The API returns quickly after durable acceptance:

```http
HTTP/1.1 202 Accepted
Content-Type: application/json

{
  "event_id": "01992e68-2b45-7d36-9e7d-7b30bd4b2a11",
  "status": "accepted",
  "processing_status_url": "/v1/ingestion/events/01992e68-2b45-7d36-9e7d-7b30bd4b2a11"
}
```

The response does not mean that routing or scoring is complete. A repeated request with the same idempotency key returns the original `event_id` and does not create another lead.

## Lead lifecycle

```mermaid
stateDiagram-v2
  [*] --> new
  new --> working: assigned
  working --> qualified: agent qualifies
  working --> lost: no fit or no response
  qualified --> converted: opportunity won
  qualified --> lost: opportunity closed
  new --> junk: spam or invalid
  working --> junk: fraud or invalid
```

Each transition writes `lead_status_history`, increments `leads.version`, and emits `lead.status-changed.v1`. A worker must use an optimistic-lock condition such as `WHERE id = $1 AND version = $2`; a stale update is rejected and retried using the latest version.

## Consistency model

PostgreSQL commits define business truth. Kafka publication is at-least-once and uses an outbox so a committed lead cannot silently lose its event. Read APIs may be eventually consistent for derived views and analytics; the UI displays processing state.

## Capacity starting point

At 100 RPS, assume 10,000 requests over 100 seconds and size for at least 3x burst headroom. Begin with three Kafka brokers, replication factor 3, partition count based on measured key distribution, PostgreSQL connection pooling, and horizontally scalable stateless Go workers. Capacity numbers are hypotheses to validate with the test plan, not guarantees.

### Capacity example

Suppose the normal source mix is 40% web forms, 20% Facebook, 15% Instagram, 10% Google, 10% events, and 5% calls/email. At 100 RPS:

- 40 requests/s arrive from web forms.
- 20 requests/s arrive from Facebook.
- 15 requests/s arrive from Instagram.
- 25 requests/s arrive from all other sources.

If one normalizer worker safely handles 25 messages/s at p95, four workers provide no headroom and five workers provide a small operational margin. The first sizing experiment should measure actual throughput, then test at 300 RPS for 30 seconds. PostgreSQL connection pool size is not the same as worker count: for example, 10 workers may share a pool of 30 connections, while slow external calls use a separate bounded client pool.

### Deployment environments

| Environment | Purpose | Typical components |
|---|---|---|
| Local | Student development and deterministic demos | Docker Compose, one broker, small databases |
| Integration | Contract and failure tests | Three Kafka brokers, isolated databases, test identity provider |
| Load | 100 RPS and recovery experiments | Production-like replicas, dedicated generator, dashboards |
| Production | Real tenant traffic | Managed databases/Kafka, multi-zone services, backups |
