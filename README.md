# Lead Management System

A teaching-oriented lead management platform designed around Go services, a Next.js frontend, PostgreSQL, MongoDB, TimescaleDB, Kafka, and reproducible lead-generation traffic.

## Documentation map

- [Architecture](docs/01-architecture.md)
- [Data design](docs/02-data-design.md)
- [Event contracts](docs/03-event-contracts.md)
- [Lead generation pipeline](docs/04-lead-generation-pipeline.md)
- [Reliability, security, and failure handling](docs/05-reliability-security.md)
- [100 RPS testing plan](docs/06-testing-plan.md)
- [Implementation roadmap and decisions](docs/07-roadmap.md)
- [Reference PostgreSQL schema](docs/08-reference-schema.sql)

## Initial decisions

1. PostgreSQL is the transactional source of truth for leads, contacts, assignments, consent, and audit records.
2. Kafka is the asynchronous integration boundary and replayable event log.
3. MongoDB stores original provider payloads and schema-varying enrichment data.
4. TimescaleDB stores high-volume time-series measurements and funnel aggregates. Prometheus remains the monitoring system.
5. Go owns APIs, workers, ingestion adapters, and load generation. Next.js provides the operator UI.
6. Every event is idempotent, versioned, traceable, and safe to replay.

This repository starts with design documentation. Implementation should follow the contracts here and record changes as ADRs.

## Local development

### Prerequisites

- Docker Desktop or another Docker Compose-compatible runtime
- Go 1.26+
- Node.js 20+

### Start the full stack

```bash
docker compose up --build
```

Services:

- Next.js dashboard: `http://localhost:3000`
- Go API: `http://localhost:8080`
- PostgreSQL: `localhost:5432`
- TimescaleDB: `localhost:5433`
- MongoDB: `localhost:27017`
- Kafka: `localhost:9092`

The first PostgreSQL migration is mounted from [backend/migrations/001_initial.sql](backend/migrations/001_initial.sql). Kafka topics are created by the one-shot `kafka-init` service.

### Run the app pieces without Docker

```bash
cd backend && go run ./cmd/api
cd frontend && npm run dev
```

The API currently exposes `GET /healthz`, `GET /readyz`, and an empty `GET /v1/leads` read-model endpoint. Database and Kafka wiring comes next, followed by the ingestion endpoint and outbox publisher.

### Validation commands

```bash
cd backend && go test ./...
cd frontend && npm run lint && npm run build
docker compose config
```
