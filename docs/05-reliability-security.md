# Reliability, Security, and Failure Handling

## Kafka loss and recovery

Kafka should use replication factor 3, `acks=all`, idempotent producers, minimum in-sync replicas of 2, and durable storage. These reduce loss; they do not make loss impossible.

If a producer times out, retry with the same event ID. Duplicates are safe because consumers enforce idempotency. If a broker fails, Kafka elects an in-sync replica. If an acknowledged message is actually lost due to a catastrophic cluster failure, recover from the outbox table and raw payload archive: the outbox publisher scans unpublished rows and republishes them. Reconciliation compares PostgreSQL lead events with Kafka-derived analytics and reports gaps.

Do not delete outbox rows until publication is confirmed and the retention period allows recovery. Back up PostgreSQL, MongoDB, and Kafka topic configuration; test restoration rather than trusting backup success logs.

### Kafka outage timeline

1. At 12:00:00, the ingestion API receives a lead and commits the source record plus outbox row in PostgreSQL.
2. Kafka is unavailable at 12:00:01, so the publisher cannot mark the outbox row as published.
3. The API continues only while the outbox age and database capacity remain below configured limits. Otherwise it returns `503` before claiming acceptance.
4. At 12:03:00, Kafka recovers. The publisher sends the same event ID and marks the row published after the broker acknowledges it.
5. If the send was acknowledged but the publisher crashed before updating PostgreSQL, the row is sent again. Consumers treat the duplicate as a no-op.
6. Reconciliation compares `lead_source_events` and published event IDs, exposing any gap rather than silently assuming recovery succeeded.

The key guarantee is not "Kafka never fails". It is "a lead accepted by PostgreSQL remains recoverable and replayable until its retention policy expires."

## Failure matrix

| Failure | Expected behavior | Detection/recovery |
|---|---|---|
| Duplicate source event | One business outcome, audit duplicate | Unique provider/event key; replay-safe consumer |
| Slow consumer | Fast groups continue; lag grows | Lag alert, scale group, replay within retention |
| Consumer crash after DB commit | Event is redelivered; inbox makes it no-op | Offset commits after transaction |
| Poison message | Bounded retries then DLQ | DLQ alert and repair/replay workflow |
| PostgreSQL unavailable | Stop durable acceptance or return 503 | Health checks, failover, outbox recovery |
| MongoDB unavailable | Keep canonical lead if raw storage policy allows; otherwise reject by policy | Dependency mode documented and tested |
| Enrichment provider down | Circuit opens; retry later; lead remains usable | Timeout, backoff, provider alert |
| Kafka unavailable | Outbox accumulates; API applies capacity policy | Outbox age and disk alerts |
| Bad deployment | Stop rollout and replay/reconcile | Contract tests, canary, rollback |

## Authentication and authorization

- Human users: OIDC Authorization Code with PKCE through an identity provider; API receives short-lived JWT access tokens.
- Service-to-service: OAuth2 client credentials or workload identity, mTLS where infrastructure supports it.
- Provider webhooks: HMAC signature, timestamp, nonce, and replay-window validation.
- Internal authorization: tenant-scoped RBAC (`admin`, `manager`, `agent`, `analyst`, `source-ingestor`) plus resource checks.
- Secrets: secret manager or environment injection; never commit tokens or provider secrets.

Validate issuer, audience, signature, expiry, tenant, scopes, and clock skew. Log authentication failures without logging credentials or full personal data.

### Example authorization decisions

| Request | Result |
|---|---|
| Agent reads a lead in the agent's tenant | Allowed if assigned or permitted by team policy |
| Agent reads a lead in another tenant | Denied with `403`; do not reveal whether the ID exists |
| Source-ingestor publishes for its configured tenant | Allowed for ingestion only |
| Analyst changes lead ownership | Denied; analyst is read-only |
| Admin replays a DLQ event | Allowed with explicit scope and audit record |

An access token might contain `sub`, `iss`, `aud`, `tenant_id`, `roles`, `scope`, `iat`, and `exp`. The API must derive tenant scope from verified claims and authorization data, never from an untrusted JSON body alone.

### Webhook signature example

For a provider request with body bytes `B`, timestamp `T`, and shared secret `K`, the provider sends:

```text
X-Provider-Timestamp: 1788868800
X-Provider-Signature: sha256=HMAC_SHA256(K, T + "." + B)
```

The adapter rejects timestamps outside a five-minute window, compares signatures in constant time, and stores a nonce or provider event ID to prevent replay.

## Privacy and safety

Encrypt in transit and at rest. Minimize PII in Kafka logs and application logs. Redact email and phone values, enforce retention, support consent and deletion workflows, and restrict raw payload access. Use synthetic data for load tests unless a controlled privacy-approved dataset exists.

## Observability

Track request rate, error rate, p95/p99 latency, accepted/rejected/duplicate counts, outbox age, Kafka producer errors, consumer lag, retry/DLQ rates, DB pool saturation, and end-to-end event latency. Propagate `correlation_id` and trace context through HTTP, Kafka headers, and worker logs.

### Initial alert thresholds

These are starting values for the load environment, not universal production SLOs:

| Signal | Warning | Critical | Why |
|---|---:|---:|---|
| Ingestion p95 | 200 ms | 250 ms | Durable acceptance is user-facing |
| Error rate | 0.5% | 1% | Distinguishes noise from broken intake |
| Oldest outbox row | 30 s | 2 min | Predicts recovery delay |
| Fast-group lag age | 5 s | 30 s | Protects assignment and SLA workflows |
| Slow-group lag age | 5 min | 30 min | Leaves Kafka retention headroom |
| DLQ rate | 0.1% | 1% | Detects contract or dependency failures |

Every alert should link to a runbook: what to inspect, whether to pause acceptance, how to scale, and how to replay safely.
