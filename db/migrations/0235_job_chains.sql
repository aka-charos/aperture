-- Migration: 0235_job_chains
-- Description: Job chains: jobs run one after another (each starts when the one before it ends), on a schedule or by hand

CREATE TABLE IF NOT EXISTS job_chains (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  steps JSONB NOT NULL DEFAULT '[]'::jsonb,
  schedule_type TEXT NOT NULL DEFAULT 'manual',
  schedule_hour INTEGER,
  schedule_minute INTEGER,
  schedule_days_of_week INTEGER[],
  schedule_interval_hours INTEGER,
  schedule_interval_minutes INTEGER,
  is_enabled BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE job_chains IS 'Jobs run in order, each starting when the one before it ends. Validated by the API (routes/jobs/chains/rules.ts); run by routes/jobs/chains/runner.ts';
COMMENT ON COLUMN job_chains.steps IS 'Ordered array of {job, onFailure}: job = a name from the jobs catalogue, onFailure = stop | continue. A cancelled step always stops the chain';
COMMENT ON COLUMN job_chains.schedule_type IS 'Same vocabulary as job_config.schedule_type: daily, weekly, biweekly, interval, manual';
COMMENT ON COLUMN job_chains.is_enabled IS 'Whether the schedule fires. A chain switched off still runs from Run now, as a job does';

CREATE TABLE IF NOT EXISTS job_chain_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  chain_id UUID NOT NULL REFERENCES job_chains(id) ON DELETE CASCADE,
  trigger TEXT NOT NULL,
  status TEXT NOT NULL,
  steps JSONB NOT NULL DEFAULT '[]'::jsonb,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  error_message TEXT
);

CREATE INDEX IF NOT EXISTS idx_job_chain_runs_chain_started
  ON job_chain_runs (chain_id, started_at DESC);

COMMENT ON TABLE job_chain_runs IS 'One row per chain run. The live state is in the API process; this row is rewritten as each step moves, and a row left running by a restart is closed as interrupted at boot';
COMMENT ON COLUMN job_chain_runs.trigger IS 'scheduled | manual; passed to every step, so the recommendation activity gate behaves as it does for the job alone';
COMMENT ON COLUMN job_chain_runs.status IS 'running | completed | failed | cancelled | interrupted';
COMMENT ON COLUMN job_chain_runs.steps IS 'Array of {job, onFailure, status, jobId, joined, startedAt, completedAt, error}; status = pending | waiting | running | completed | failed | cancelled | skipped';
