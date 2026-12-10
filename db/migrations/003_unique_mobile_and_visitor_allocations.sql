-- ==========================================================================
-- Diya Gold & Diamonds: single-claim-per-mobile & persistent visitor allocations
--
-- DO NOT RUN AUTOMATICALLY.
--
-- PREREQUISITE — SEPARATELY APPROVED CAMPAIGN RESET:
--   Before running this migration, execute the separately approved campaign
--   reset so no duplicate normalized_mobile_number rows remain in public.claims.
--   During that approved campaign reset, BOTH of these tables must be cleared:
--     1. public.claims
--     2. public.visitor_allocations (if already created)
--
-- This migration:
--   1. Drops the legacy composite constraint claims_normalized_mobile_number_offer_id_key.
--   2. Adds UNIQUE (normalized_mobile_number) as claims_normalized_mobile_number_key.
--   3. Creates public.visitor_allocations for server-side allocation persistence.
-- ==========================================================================

BEGIN;

ALTER TABLE public.claims
    DROP CONSTRAINT IF EXISTS claims_normalized_mobile_number_offer_id_key;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'claims_normalized_mobile_number_key'
          AND conrelid = 'public.claims'::regclass
    ) THEN
        ALTER TABLE public.claims
            ADD CONSTRAINT claims_normalized_mobile_number_key
            UNIQUE (normalized_mobile_number);
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.visitor_allocations (
    visitor_id TEXT PRIMARY KEY,
    offer_id   TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMIT;
