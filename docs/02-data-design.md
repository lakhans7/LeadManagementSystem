# Data Design

## Storage responsibilities

| Store | Use | Why it exists | Not used for |
|---|---|---|---|
| PostgreSQL | Leads, contacts, source identity, lifecycle, ownership, consent, inbox/outbox, audit | Transactions, constraints, joins, reliable updates | Large arbitrary provider documents |
| MongoDB | Original provider payloads, enrichment responses, unmapped attributes | Flexible schemas and faithful source retention | Lead ownership or lifecycle truth |
| TimescaleDB | Event times, latency, throughput, funnel and lag measurements | Efficient time-window queries and retention policies | Transactional lead updates |
| Prometheus | Service and infrastructure metrics | Alerting and scrape-based monitoring | Per-lead business history |

TimescaleDB can be a separate database or a PostgreSQL database with the extension. Keeping analytics tables separate from OLTP tables prevents reporting queries from competing with lead writes.

## PostgreSQL logical model

```mermaid
erDiagram
  TENANT ||--o{ LEAD : owns
  LEAD ||--o{ LEAD_SOURCE_EVENT : receives
  LEAD ||--o{ LEAD_STATUS_HISTORY : changes
  LEAD }o--|| CONTACT : identifies
  LEAD }o--o| USER : assigned_to
  LEAD ||--o{ CONSENT : grants
  LEAD ||--o{ OUTBOX_EVENT : emits
  LEAD ||--o{ AUDIT_LOG : records
```

### Core tables

- `tenants(id, name, created_at)`
- `users(id, tenant_id, identity_subject, role, status, created_at)`
- `contacts(id, tenant_id, normalized_email, normalized_phone, name, created_at)`
- `leads(id, tenant_id, contact_id, status, score, owner_user_id, source, first_seen_at, last_seen_at, version, created_at, updated_at)`
- `lead_source_events(id, tenant_id, lead_id, provider, provider_event_id, idempotency_key, received_at, payload_ref, unique(provider, provider_event_id, tenant_id))`
- `lead_status_history(id, lead_id, from_status, to_status, reason, actor_type, actor_id, occurred_at)`
- `consents(id, lead_id, purpose, granted, evidence_ref, captured_at, expires_at)`
- `inbox_events(id, event_id, topic, partition, offset, received_at, processed_at, status, error_code)`
- `outbox_events(id, aggregate_type, aggregate_id, event_type, event_version, payload, created_at, published_at, attempts)`
- `audit_logs(id, tenant_id, actor_id, action, entity_type, entity_id, metadata, created_at)`

### Why each entity exists

| Entity | Problem it solves | Example |
|---|---|---|
| `tenants` | Prevents one customer seeing another customer's leads | Acme and Globex have separate IDs |
| `contacts` | Prevents the same person becoming a new person for every campaign | Asha's normalized email maps to one contact |
| `leads` | Represents a sales process independent of the person | Asha can have a new lead for a later campaign |
| `lead_source_events` | Preserves provider identity and makes retries harmless | Facebook event `fb-991` is unique per tenant |
| `lead_status_history` | Makes lifecycle changes explainable | `new -> working` by routing worker |
| `consents` | Proves what communication was permitted and when | Sales consent captured on a web form |
| `inbox_events` | Prevents a consumer crash from applying an event twice | Processed only after the DB commit |
| `outbox_events` | Prevents a committed change from losing its Kafka notification | Lead and outbox insert share one transaction |
| `audit_logs` | Explains administrative and security-sensitive actions | Manager reassigned a lead |

### Example normalized lead

```json
{
  "id": "01992e68-2b45-7d36-9e7d-7b30bd4b2a11",
  "tenant_id": "6f7c2c4a-0c5a-4b8d-ae21-6f9dc4b3e101",
  "contact": {
    "id": "01992e68-2c9b-7dc1-a890-4c7a2fa39b10",
    "name": "Asha Rao",
    "normalized_email": "asha.rao@example.com",
    "normalized_phone": "+14155550138"
  },
  "status": "new",
  "source": "webform",
  "score": null,
  "owner_user_id": null,
  "version": 1,
  "first_seen_at": "2026-09-08T12:00:00Z"
}
```

The provider's original spelling, campaign fields, browser metadata, and unmapped attributes remain in MongoDB. PostgreSQL contains fields needed for business rules and indexes, not every provider field.

### Example transactional upsert

The normalizer should perform the contact lookup, lead insert/update, source-event insert, history insert, and outbox insert in one transaction:

```sql
BEGIN;

-- 1. Find or create the tenant-scoped contact.
-- 2. Insert the source event; a unique violation means duplicate input.
-- 3. Insert a new lead or update last_seen_at/version on the existing lead.
-- 4. Insert status history only for a real status change.
-- 5. Insert lead.normalized.v1 into outbox_events.

COMMIT;
```

If the source-event uniqueness constraint detects an existing event, the transaction returns a duplicate result and does not mutate the lead. This is safer than checking in application memory because multiple normalizer instances can race.

Use UUID or UUIDv7 identifiers. Store timestamps in UTC. Normalize email case and phone numbers to E.164 where possible, but retain the original value for display/audit. Add tenant-scoped indexes for status, owner, source, updated time, and normalized contact identifiers.

## MongoDB documents

`raw_lead_events`:

```json
{
  "event_id": "uuid",
  "tenant_id": "uuid",
  "provider": "facebook",
  "provider_event_id": "provider-123",
  "received_at": "2026-09-08T12:00:00Z",
  "schema_version": "v1",
  "payload": {},
  "headers": {},
  "retention_until": "2026-12-07T12:00:00Z"
}
```

Index `(tenant_id, provider, provider_event_id)` uniquely and expire by `retention_until` only when retention policy permits it. Sensitive fields require encryption, access controls, and documented deletion behavior.

## Timescale hypertables

- `lead_event_measurements(time, tenant_id, event_type, source, event_id, processing_ms, value)`
- `consumer_lag_measurements(time, consumer_group, topic, partition, lag)`
- `ingestion_measurements(time, source, accepted, rejected, duplicate, latency_ms)`
- `funnel_hourly(bucket, tenant_id, source, status, lead_count)`

Example dashboard query:

```sql
SELECT time_bucket('5 minutes', time) AS bucket,
       source,
       count(*) FILTER (WHERE accepted) AS accepted,
       percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms) AS p95_ms
FROM ingestion_measurements
WHERE tenant_id = $1
  AND time >= now() - interval '1 hour'
GROUP BY bucket, source
ORDER BY bucket;
```

Prometheus answers questions such as "is the Go process out of memory?" TimescaleDB answers questions such as "which source had the highest ingestion p95 in the last hour?" Keeping those purposes separate avoids turning a metrics scraper into a business database.

Use compression and retention policies for raw measurements, continuous aggregates for dashboards, and separate retention from business lead records.

## Data lifecycle

Raw provider payloads: 90 days by default. Operational measurements: 13 months. Audit records: policy-driven, commonly 1-7 years. Lead deletion must cascade or anonymize source payloads, analytics dimensions, search indexes, and audit references according to legal policy.

### Deletion example

For a deletion request on a contact, the workflow removes or anonymizes MongoDB raw payload references, removes identifying analytics dimensions, and records a non-identifying audit entry such as `contact_deleted`. It must not leave an email address in Kafka replay archives or application logs merely because the PostgreSQL row was deleted.
