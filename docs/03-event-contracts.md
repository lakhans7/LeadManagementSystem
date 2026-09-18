# Event Contracts

## Envelope

All Kafka messages use JSON initially for teaching clarity. Avro or Protobuf plus a schema registry is the production evolution path.

```json
{
  "event_id": "uuidv7",
  "event_type": "lead.received.v1",
  "occurred_at": "2026-09-08T12:00:00Z",
  "producer": "facebook-adapter",
  "tenant_id": "uuid",
  "aggregate_id": "lead-uuid-or-provider-key",
  "correlation_id": "uuid",
  "causation_id": "uuid-or-null",
  "idempotency_key": "facebook:provider-123",
  "schema_version": 1,
  "data": {}
}
```

Required properties are stable names, UTC timestamps, versioning, correlation, causation, tenant isolation, and an idempotency key. Consumers must ignore unknown fields and reject unsupported major versions to a quarantine topic.

### Example `lead.received.v1`

```json
{
  "event_id": "01992e68-2b45-7d36-9e7d-7b30bd4b2a11",
  "event_type": "lead.received.v1",
  "occurred_at": "2026-09-08T12:00:00Z",
  "producer": "webform-adapter",
  "tenant_id": "6f7c2c4a-0c5a-4b8d-ae21-6f9dc4b3e101",
  "aggregate_id": "webform:checkout-8472",
  "correlation_id": "01992e68-2b45-7d36-9e7d-7b30bd4b2a11",
  "causation_id": null,
  "idempotency_key": "webform:checkout-8472",
  "schema_version": 1,
  "data": {
    "provider": "webform",
    "provider_event_id": "checkout-8472",
    "contact": {"name": "Asha Rao", "email": "asha.rao@example.com"},
    "campaign": "fall-demo",
    "raw_payload_ref": "mongo://raw_lead_events/01992e68-2b45-7d36-9e7d-7b30bd4b2a11"
  }
}
```

Kafka key: `tenant_id:contact_fingerprint` for `lead.received.v1`. After a canonical `lead_id` exists, derived events use `tenant_id:lead_id`. The key keeps one business entity ordered while allowing unrelated leads to process in parallel.

## Topics

- `lead.received.v1`: accepted source events; key by tenant and stable contact/provider identity.
- `lead.normalized.v1`: canonical lead created or updated.
- `lead.assigned.v1`: owner/team decision.
- `lead.scored.v1`: score changed.
- `lead.status-changed.v1`: lifecycle transition.
- `lead.dlq.v1`: messages that need repair or manual review.
- `platform.audit.v1`: security and administrative audit events.

Use separate consumer groups for routing, notifications, enrichment, analytics, and exports. A slow group does not stop a fast group while Kafka retention remains available.

### Example topic flow

For one web form event, the records may be:

```text
lead.received.v1       partition 2 offset 18421
lead.normalized.v1     partition 5 offset 77102
lead.assigned.v1       partition 5 offset 77103
lead.scored.v1         partition 5 offset 77104
```

Offsets are topic-local and are not business IDs. The `correlation_id` joins records across topics and `causation_id` points to the event that caused the next event.

## Delivery semantics

The system is at-least-once. Exactly-once business outcomes come from idempotent consumers and database constraints, not from assuming Kafka delivers once.

Consumer algorithm:

1. Read event.
2. Start a database transaction.
3. Insert `event_id` into the inbox with a unique constraint.
4. If already processed, commit and acknowledge the offset.
5. Apply domain changes and write outbox events.
6. Mark inbox processed.
7. Commit the transaction.
8. Commit the Kafka offset only after the transaction succeeds.

## Retry and dead-letter policy

Transient errors use exponential backoff with jitter and bounded attempts. Use retry topics such as `lead.received.retry.1m`, `retry.10m`, and `retry.1h` when a delayed retry is needed. Permanent validation errors go to DLQ with the original event, error code, stack-free diagnostic, and repair instructions. DLQ is observable and replayable; it is not a trash can.

## Ordering

Kafka ordering is per partition. Key related events by `lead_id` after normalization. Do not claim global ordering. Consumers use event version or occurred time to reject stale updates when necessary.

### Retry example

When an enrichment provider returns HTTP 503:

1. The enrichment consumer does not acknowledge the work until its retry decision is durable.
2. A retry handler publishes the event to `lead.enrichment.retry.1m` with `retry_count: 1`.
3. After one minute, the retry consumer republishes it to the original work topic.
4. After three failed attempts, the event goes to `lead.dlq.v1` with `error_code: ENRICHMENT_UNAVAILABLE`.
5. An operator fixes the dependency, then replays the DLQ event using the original `event_id`.

Replay remains safe because the inbox and provider-call idempotency key prevent an earlier successful attempt from applying the side effect twice.

## Compatibility rules

- Adding an optional field is backward compatible.
- Renaming or changing a field's meaning requires a new major event version.
- Consumers tolerate fields introduced by newer producers.
- Producers publish old and new versions during a migration window when consumers cannot upgrade atomically.
- Schema validation happens in CI and at the Kafka boundary; malformed records never enter the main processing topic.
