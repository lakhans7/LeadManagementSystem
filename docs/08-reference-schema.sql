-- Reference PostgreSQL schema for the first vertical slice.
-- Run through migrations in implementation; this file is a teaching reference.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE tenants (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES tenants(id),
    identity_subject text NOT NULL,
    role text NOT NULL CHECK (role IN ('admin', 'manager', 'agent', 'analyst', 'source-ingestor')),
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, identity_subject)
);

CREATE TABLE contacts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES tenants(id),
    normalized_email text,
    normalized_phone text,
    name text,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (normalized_email IS NOT NULL OR normalized_phone IS NOT NULL)
);

CREATE UNIQUE INDEX contacts_email_uq ON contacts (tenant_id, normalized_email)
    WHERE normalized_email IS NOT NULL;
CREATE UNIQUE INDEX contacts_phone_uq ON contacts (tenant_id, normalized_phone)
    WHERE normalized_phone IS NOT NULL;

CREATE TABLE leads (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES tenants(id),
    contact_id uuid NOT NULL REFERENCES contacts(id),
    status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'working', 'qualified', 'converted', 'lost', 'junk')),
    score numeric(6,2),
    owner_user_id uuid REFERENCES users(id),
    source text NOT NULL,
    first_seen_at timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now(),
    version bigint NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX leads_queue_idx ON leads (tenant_id, status, updated_at);
CREATE INDEX leads_owner_idx ON leads (tenant_id, owner_user_id, status);
CREATE INDEX leads_source_idx ON leads (tenant_id, source, created_at);

CREATE TABLE lead_source_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES tenants(id),
    lead_id uuid REFERENCES leads(id),
    provider text NOT NULL,
    provider_event_id text NOT NULL,
    idempotency_key text NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now(),
    payload_ref text,
    UNIQUE (tenant_id, provider, provider_event_id),
    UNIQUE (tenant_id, idempotency_key)
);

CREATE TABLE lead_status_history (
    id bigserial PRIMARY KEY,
    lead_id uuid NOT NULL REFERENCES leads(id),
    from_status text,
    to_status text NOT NULL,
    reason text,
    actor_type text NOT NULL,
    actor_id text,
    occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE consents (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    lead_id uuid NOT NULL REFERENCES leads(id),
    purpose text NOT NULL,
    granted boolean NOT NULL,
    evidence_ref text,
    captured_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz
);

CREATE TABLE inbox_events (
    event_id uuid PRIMARY KEY,
    topic text NOT NULL,
    partition_id integer NOT NULL,
    offset_id bigint NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now(),
    processed_at timestamptz,
    status text NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'processed', 'failed')),
    error_code text
);

CREATE TABLE outbox_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    aggregate_type text NOT NULL,
    aggregate_id uuid NOT NULL,
    event_type text NOT NULL,
    event_version integer NOT NULL,
    payload jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    published_at timestamptz,
    attempts integer NOT NULL DEFAULT 0
);
CREATE INDEX outbox_unpublished_idx ON outbox_events (created_at) WHERE published_at IS NULL;

CREATE TABLE audit_logs (
    id bigserial PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES tenants(id),
    actor_id text,
    action text NOT NULL,
    entity_type text NOT NULL,
    entity_id text NOT NULL,
    metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);
