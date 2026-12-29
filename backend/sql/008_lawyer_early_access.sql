-- ===========================================================================
-- FairExit Database Migration 008: Lawyer & Attorney Early Access Requests
-- ===========================================================================
-- Stores submissions from the public "Request early access" forms on:
--   - /lawyers   (Canada)
--   - /attorneys (United States)
-- Surfaced in the Admin panel under /admin/lawyers ("Early access requests").
-- RLS is enabled with no public policies: only the backend service-role client
-- can read or write rows. Safe to re-run.
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.fx_touch_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN new.updated_at = now(); return new; end $$;

CREATE TABLE IF NOT EXISTS public.lawyer_early_access (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  country           text NOT NULL CHECK (country IN ('CA', 'US')),
  name              text NOT NULL,
  firm              text NOT NULL,
  region            text NOT NULL,
  jurisdiction_code text,
  email             text NOT NULL,
  status            text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'onboarded', 'declined')),
  notes             text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lawyer_early_access_status
  ON public.lawyer_early_access(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lawyer_early_access_country
  ON public.lawyer_early_access(country, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lawyer_early_access_email
  ON public.lawyer_early_access(lower(email));

DROP TRIGGER IF EXISTS trg_lawyer_early_access_touch ON public.lawyer_early_access;
CREATE TRIGGER trg_lawyer_early_access_touch
  BEFORE UPDATE ON public.lawyer_early_access
  FOR EACH ROW EXECUTE FUNCTION public.fx_touch_updated_at();

ALTER TABLE public.lawyer_early_access ENABLE ROW LEVEL SECURITY;
