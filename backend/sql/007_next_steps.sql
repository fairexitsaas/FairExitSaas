-- ===========================================================================
-- FairExit Database Migration 007: "Next steps" early-interest sign-ups
-- ===========================================================================
-- Round 4, Part 4 (new work). One row per sign-up from /next-steps, plus one row per click on the
-- "See what's coming" button / "Next steps" footer link so the ops dashboard can show clicks.
-- Interest only: nothing is emailed to the person, nothing is shared with any provider.
-- Rows are deleted 12 months after sign-up (delete_after) or earlier when the person asks.
-- RLS is on with no policies: only the backend's service-role client can read or write.
-- ===========================================================================

CREATE TABLE IF NOT EXISTS public.next_steps_signups (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at       timestamptz NOT NULL DEFAULT now(),
  source           text NOT NULL CHECK (source IN ('report', 'footer', 'free')),
  country          text CHECK (country IN ('CA', 'US')),
  region_code      text,
  region_name      text,
  first_name       text,
  email            text NOT NULL,
  services         text[] NOT NULL CHECK (cardinality(services) >= 1),
  timing           text CHECK (timing IN ('now', '1_3_months', 'just_curious')),
  consent          boolean NOT NULL CHECK (consent = true),
  consent_at       timestamptz NOT NULL,
  consent_text     text NOT NULL,
  notify_status    text NOT NULL DEFAULT 'pending',
  delete_after     timestamptz NOT NULL DEFAULT (now() + interval '12 months')
);

CREATE INDEX IF NOT EXISTS idx_next_steps_signups_created ON public.next_steps_signups(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_next_steps_signups_email ON public.next_steps_signups(lower(email));
CREATE INDEX IF NOT EXISTS idx_next_steps_signups_delete_after ON public.next_steps_signups(delete_after);

CREATE TABLE IF NOT EXISTS public.next_steps_clicks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at  timestamptz NOT NULL DEFAULT now(),
  source      text NOT NULL CHECK (source IN ('report', 'footer', 'free'))
);

CREATE INDEX IF NOT EXISTS idx_next_steps_clicks_created ON public.next_steps_clicks(created_at DESC);

ALTER TABLE public.next_steps_signups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.next_steps_clicks ENABLE ROW LEVEL SECURITY;
