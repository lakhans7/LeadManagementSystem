# Lead Generation Pipeline

## Source adapters

Adapters translate provider-specific inputs into the common envelope:

- Facebook and Instagram: webhook or exported test payloads.
- Google: lead-form or campaign payloads.
- Web forms: signed HTTP form submissions.
- Events and meetups: batch CSV/API imports with source event IDs.
- Calls: agent-entered records or telephony webhook events.
- Email: inbound parser events with message IDs.
- Simulator: deterministic synthetic events with configurable source mix.

Every adapter must preserve the original payload, provider event ID, consent evidence, source campaign, and received time.

## Provider-to-canonical mapping example

Facebook might send:

```json
{
  "leadgen_id": "fb-991",
  "created_time": 1788868800,
  "field_data": [
    {"name": "full_name", "values": ["Asha Rao"]},
    {"name": "email", "values": ["ASHA.RAO@example.com"]},
    {"name": "phone_number", "values": ["+1 (415) 555-0138"]}
  ],
  "form_id": "form-22",
  "ad_id": "ad-7"
}
```

The adapter produces `provider=facebook`, `provider_event_id=fb-991`, `source_campaign=form-22`, normalized email `asha.rao@example.com`, and normalized phone `+14155550138`. It stores the complete original document in MongoDB. The adapter does not decide whether the lead is qualified; that belongs to scoring and business rules.

## Processing flow

```mermaid
sequenceDiagram
  participant S as Source or simulator
  participant I as Ingestion API
  participant K as Kafka
  participant N as Normalizer
  participant P as PostgreSQL
  participant F as Fast consumers
  participant L as Slow consumers
  S->>I: authenticated lead event
  I->>P: inbox + raw reference + outbox transaction
  I-->>S: 202 event_id
  P->>K: publish received event
  K->>N: consume
  N->>P: upsert contact/lead with idempotency
  N->>F: normalized event
  N->>L: normalized event
  F->>P: route and notify
  L->>P: enrich and score later
```

## Deduplication

Prefer provider event ID. When unavailable, derive a cautious fingerprint from tenant, normalized email or phone, source, campaign, and a bounded time window. Never deduplicate solely by name. A duplicate event should produce a `duplicate=true` outcome and remain auditable.

### Deduplication examples

| Input | Result | Reason |
|---|---|---|
| Same Facebook `leadgen_id=fb-991` twice | One source event; second is duplicate | Provider identity is authoritative |
| Same email from two campaigns | One contact; potentially two lead records | A person may engage with separate campaigns |
| Same name and company, different email | Usually separate contacts | Name is not unique enough |
| No provider ID, same email within 24 hours | Candidate duplicate for review | Fingerprint is evidence, not proof |

The duplicate response includes the original canonical `lead_id` and the new source event ID so an operator can explain what happened.

## Fast and slow consumers

Fast consumers handle routing, SLA timers, and notifications. They have small bounded work, independent consumer groups, and alerting on processing latency. Slow consumers handle enrichment, scoring, exports, and external APIs. They use separate groups, worker pools, rate limits, circuit breakers, and retry topics. Kafka retains the event until slow consumers catch up; monitor consumer lag and retention headroom.

If a slow consumer falls behind beyond Kafka retention, restore from an archived event store or rebuild from PostgreSQL/MongoDB, then replay from a known timestamp. The design must alert before that point.

### Fast versus slow timeline

At 12:00:00, Kafka receives 100 lead events. The routing consumer processes each in 20 ms and assigns owners by 12:00:02. The enrichment provider takes 2 seconds per request and the enrichment group has only five workers, so its lag rises to roughly 95 events after the first second. This is acceptable if:

- routing has a different consumer group;
- the lead is visible with status `new` or `working` immediately;
- the UI shows `enrichment_pending` rather than pretending the score is final;
- lag, oldest event age, and Kafka retention headroom are alerted;
- enrichment retries do not block partition progress forever.

When enrichment catches up, it emits `lead.scored.v1`; the score changes asynchronously and lead history records the change.

## Backpressure

Bound in-memory queues, stop accepting optional work when downstream systems are unhealthy, return `429` or `503` only before durable acceptance, and never acknowledge Kafka work that has not committed its required side effects. Apply provider-specific rate limits and bulkheads.

## Simulator scenarios

Support source mix, target RPS, duration, concurrency, duplicate ratio, malformed ratio, delayed events, provider outages, slow external enrichment, poison messages, and controlled Kafka/worker restarts. Emit a manifest containing seed, expected accepted count, duplicate count, and scenario parameters so tests are repeatable.

### Simulator configuration example

```yaml
duration: 120s
target_rps: 100
concurrency: 40
seed: 20260908
sources:
  webform: 0.40
  facebook: 0.20
  instagram: 0.15
  google: 0.10
  events: 0.10
  calls: 0.05
faults:
  duplicate_ratio: 0.10
  malformed_ratio: 0.01
  enrichment_latency_ms: 2000
```

The simulator records every generated ID. A run is not successful merely because the HTTP client received `202`; the verifier traces those IDs through source events, leads, outbox records, consumer outcomes, and analytics.
