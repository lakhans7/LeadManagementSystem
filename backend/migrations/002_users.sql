CREATE TABLE IF NOT EXISTS users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES tenants(id),
    identity_subject text NOT NULL,
    role text NOT NULL DEFAULT 'agent' CHECK (role IN ('admin', 'manager', 'agent', 'analyst', 'source-ingestor')),
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, identity_subject)
);

INSERT INTO users (tenant_id, identity_subject, role)
SELECT id, 'Asha R.', 'admin' FROM tenants ORDER BY created_at LIMIT 1
ON CONFLICT (tenant_id, identity_subject) DO NOTHING;
