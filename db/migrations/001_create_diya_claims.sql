-- ==========================================================================
-- Diya Gold & Diamonds scratch-card campaign: initial schema
--
-- Run ONLY against the separate, empty Diya Gold & Diamonds database.
-- Never run this against the Arabian Majlis database.
--
-- Recreates the claims structure used by the original campaign code
-- (api/claim-handlers.js) and adds a campaign identity marker. The backend
-- refuses to read or write claims unless this marker is present, so claims
-- can only ever be stored in a database prepared for Diya.
--
-- Safe to re-run: every statement is idempotent.
-- ==========================================================================

BEGIN;

-- Campaign identity marker checked by api/_db.js before any claim read/write.
CREATE TABLE IF NOT EXISTS public.campaign_identity (
    campaign    TEXT PRIMARY KEY,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.campaign_identity (campaign)
VALUES ('diya-gold-and-diamonds')
ON CONFLICT (campaign) DO NOTHING;

-- One row per customer per offer.
CREATE TABLE IF NOT EXISTS public.claims (
    id                        BIGSERIAL PRIMARY KEY,
    full_name                 TEXT NOT NULL,
    mobile_number             TEXT NOT NULL,          -- stored in normalized 10-digit form
    normalized_mobile_number  TEXT NOT NULL,          -- 10-digit Indian mobile, used for lookups
    email                     TEXT,                   -- "Not Provided" when the customer skips it
    offer                     TEXT NOT NULL,          -- offer label at claim time
    offer_id                  TEXT NOT NULL,          -- stable ID from shared/offer-catalog.js
    claim_date_time           TIMESTAMPTZ,
    created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Duplicate-claim protection: a customer can claim each offer only once.
    -- The constraint name matches the one the API recognises on unique violations.
    CONSTRAINT claims_normalized_mobile_number_offer_id_key
        UNIQUE (normalized_mobile_number, offer_id),

    CONSTRAINT claims_normalized_mobile_number_format
        CHECK (normalized_mobile_number ~ '^[6-9][0-9]{9}$')
);

-- Supports the API's newest-first ordering per customer.
-- (Lookups by normalized_mobile_number alone are served by the unique index above.)
CREATE INDEX IF NOT EXISTS claims_created_at_idx
    ON public.claims (created_at DESC);

COMMIT;

-- Note: the legacy single-claim constraint "claims_mobile_number_key"
-- (UNIQUE on mobile_number) from the old campaign is intentionally NOT created.
-- The current code supports several distinct offers per customer.
