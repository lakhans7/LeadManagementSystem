# Roadmap and Architecture Decisions

## Phases

### Phase 1: contracts and vertical slice

- Go ingestion API with one web-form adapter.
- PostgreSQL migrations for tenants, contacts, leads, inbox, and outbox.
- Kafka producer and normalizer consumer.
- Basic Next.js lead list and lead detail views.
- Docker Compose for local PostgreSQL, MongoDB, Kafka, TimescaleDB, and observability.

Suggested Go layout:

```text
cmd/
	api/                 HTTP ingestion and query server
	worker/              Kafka consumer entrypoint
	simulator/           deterministic traffic generator
internal/
	domain/              lead rules and state transitions
	ingestion/           provider adapters and validation
	persistence/         PostgreSQL, MongoDB, and outbox repositories
	messaging/           Kafka producers, consumers, retries
	auth/                token and webhook verification
```

The domain package should not import Kafka or HTTP. That boundary lets students test lifecycle rules without infrastructure and lets the same rules serve API and worker paths.

### Phase 2: source coverage and operations

- Facebook, Instagram, Google, event, meetup, call, and email adapter interfaces.
- Routing, lifecycle transitions, consent, audit, and RBAC.
- Mongo raw payload retention and Timescale measurements.
- DLQ, replay CLI, reconciliation job, dashboards, and alerts.

### Phase 3: scale and teaching scenarios

- Deterministic simulator and verifier.
- 100 RPS baseline and failure-injection suites.
- Consumer lag demonstrations, Kafka outage recovery, and slow-consumer lab exercises.
- Schema registry and Protobuf or Avro migration experiment.

## Teaching sequence

1. Process a single web-form event synchronously and inspect the normalized row.
2. Add the outbox and show why a direct database-plus-Kafka write can lose events.
3. Add the inbox and intentionally crash a consumer after its database commit.
4. Add a second fast consumer group and a deliberately slow enrichment group.
5. Replay a DLQ event and prove the business result remains idempotent.
6. Run the 100 RPS workload and explain each metric from the dashboards.

## Initial ADRs

### ADR-001: PostgreSQL is business truth

Constraints and lifecycle rules need transactions and relational integrity. Other stores are projections or source-payload storage.

### ADR-002: At-least-once events with idempotent consumers

Exactly-once transport is not a sufficient business guarantee. Inbox constraints, outbox publishing, and replay make outcomes correct and explainable.

### ADR-003: MongoDB stores raw and evolving payloads

Provider payloads change independently and differ widely. Keeping them separate protects the canonical schema while preserving evidence.

### ADR-004: TimescaleDB for operational time series

The project already needs relational joins to tenants and sources, while hypertables and continuous aggregates serve time-window analytics. Prometheus remains for infrastructure metrics.

### ADR-005: OIDC for humans, signed service credentials for integrations

OIDC avoids building password security. Provider signatures and service identity address machine-to-machine trust with different threat models.

## Open decisions before implementation

- Managed cloud or local Kubernetes deployment.
- Exact Kafka partition count after key-distribution testing.
- Tenant isolation model: shared tables with row-level security versus separate databases.
- PII retention and deletion policy for the target teaching jurisdiction.
- JSON versus Protobuf/Avro after the first contract-testing exercise.
- Concrete latency and lag SLOs based on observed baseline hardware.

## Definition of done for the first release

- A web-form event can be accepted, normalized, assigned, scored, and queried.
- Repeating the same provider event produces an auditable duplicate, not a second lead.
- PostgreSQL, MongoDB, Kafka, and TimescaleDB responsibilities are visible in code and dashboards.
- An outbox replay recovers from Kafka downtime.
- A slow consumer does not block routing.
- The simulator and verifier produce a repeatable 100 RPS report.
- Authentication, tenant isolation, consent, retention, and deletion behavior have automated tests.
