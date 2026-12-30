-- ===========================================================================
-- FairExit Database Migration 009: Admin Panel Query Performance Indexes
-- ===========================================================================
-- Speeds up /api/v1/admin/bootstrap, /overview, /reports, /lawyers, and /leads
-- without changing any table schema or normal user/report behavior.
-- Safe to re-run.
-- ===========================================================================

CREATE INDEX IF NOT EXISTS idx_cases_country_paid_at
  ON public.cases(country, paid_at DESC)
  WHERE paid_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cases_paid_at
  ON public.cases(paid_at DESC)
  WHERE paid_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cases_country_created_at
  ON public.cases(country, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_cases_status_failed
  ON public.cases(country, updated_at DESC)
  WHERE status = 'failed';

CREATE INDEX IF NOT EXISTS idx_payments_status_updated
  ON public.payments(status, updated_at DESC)
  WHERE status = 'refunded';

CREATE INDEX IF NOT EXISTS idx_leads_country_status
  ON public.leads(country, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_leads_lawyer_sent_at
  ON public.leads(lawyer_id, sent_at DESC)
  WHERE lawyer_id IS NOT NULL;
