# 100 RPS Testing Plan

## Success criteria

At 100 RPS for the agreed duration, with a documented source mix:

- No unaccounted accepted events.
- No duplicate business leads caused by retries or redelivery.
- Ingestion API p95 and p99 targets are agreed before implementation; an initial target is p95 under 250 ms for durable acceptance.
- Error rate below 1% excluding intentionally injected failures.
- Fast consumer SLA is measured separately from slow consumer completion.
- Consumer lag remains below the Kafka retention safety window.
- Reconciliation shows accepted source events equal canonical outcomes plus documented duplicates/DLQ items.

### Workload arithmetic

For a 10-minute run at 100 RPS, the generator sends 60,000 requests. With a 10% duplicate ratio and a 1% malformed ratio, the expected accounting is approximately:

```text
generated             = 60,000
duplicate submissions =  6,000
malformed submissions  =    600
valid unique inputs    = 53,400
```

The exact result is seed-dependent, so the simulator manifest is authoritative. A duplicate submission is still a received request and must appear in the accounting; it simply must not create a second business lead.

## Test layers

1. Unit tests: normalization, validation, fingerprinting, state transitions, auth claims.
2. Contract tests: event schemas, provider adapters, backward-compatible consumers.
3. Integration tests: Go services with PostgreSQL, MongoDB, Kafka, and TimescaleDB.
4. Load tests: sustained 100 RPS, burst traffic, mixed payload sizes, duplicate traffic.
5. Resilience tests: kill workers, pause consumers, restart brokers, stop databases, inject provider timeouts.
6. Recovery tests: replay outbox, retry DLQ, restore backups, reconcile analytics.

## Scenarios

| Scenario | Injection | Expected result |
|---|---|---|
| Baseline | 100 RPS, normal mix | Stable latency and zero unexplained loss |
| Burst | 300 RPS for 30 seconds | Durable queue absorbs burst; bounded API behavior |
| Duplicate storm | 20% duplicate provider IDs | One canonical lead per identity/event rule |
| Slow consumer | Enrichment at 1/10 normal speed | Fast group continues; lag and alerts are visible |
| Kafka outage | Stop producer connectivity | Outbox grows; no silent loss; recovery republishes |
| Poison payloads | Invalid schema and huge fields | Reject/DLQ with bounded resource use |
| DB failover | Restart or fail over PostgreSQL | Controlled errors, recovery, no partial business state |
| Rebalance | Restart consumers during load | At-least-once redelivery without duplicates |

## Detailed test walkthrough

### Slow-consumer experiment

1. Run the generator at 100 RPS for two minutes.
2. Configure routing workers for normal speed and enrichment workers to sleep for 2 seconds per event.
3. Observe that routing latency remains within its SLO while enrichment lag grows.
4. Stop the enrichment delay and watch the group catch up.
5. Verify that every lead has at most one assignment and that scores arrive later through `lead.scored.v1`.

### Kafka recovery experiment

1. Start a 100 RPS run and record the generator manifest.
2. Stop producer connectivity for 60 seconds without deleting PostgreSQL.
3. Verify that accepted database records have unpublished outbox rows and that the API eventually applies its configured backpressure policy.
4. Restore Kafka and wait for the publisher to drain the outbox.
5. Query for missing event IDs and duplicate business effects.
6. Repeat with a publisher crash immediately after Kafka acknowledgement to demonstrate replay-safe duplicates.

### Poison-message experiment

Send an event with an unsupported schema version and another with an oversized field. The first should go to quarantine with `UNSUPPORTED_SCHEMA`; the second should be rejected at the API boundary or sent to DLQ according to policy. Neither should consume unlimited retry capacity.

## Measurement

The simulator records a manifest and event IDs. A verifier queries PostgreSQL, MongoDB, Kafka offsets, TimescaleDB aggregates, and DLQ records to produce:

`generated = accepted + rejected + transport_failed`

`accepted = canonical_new + canonical_update + duplicate + dlq_pending`

Any unexplained difference is a test failure. Capture resource usage, partition distribution, pool saturation, and lag over time. Run each scenario three times and retain results with the code and configuration version.

## Example verification queries

```sql
-- Accepted provider events that have no canonical lead after processing.
SELECT e.provider, e.provider_event_id
FROM lead_source_events e
LEFT JOIN leads l ON l.id = e.lead_id
WHERE e.received_at < now() - interval '5 minutes'
	AND l.id IS NULL;

-- Leads with more than one assignment event, which should be investigated.
SELECT aggregate_id, count(*)
FROM outbox_events
WHERE event_type = 'lead.assigned.v1'
GROUP BY aggregate_id
HAVING count(*) > 1;
```
