-- Store the customer's selected Diya branch. Existing claims predate this
-- field, so it remains nullable while all new API submissions require it.
ALTER TABLE public.claims
    ADD COLUMN IF NOT EXISTS branch TEXT;

ALTER TABLE public.claims
    DROP CONSTRAINT IF EXISTS claims_branch_valid;

ALTER TABLE public.claims
    ADD CONSTRAINT claims_branch_valid
    CHECK (branch IS NULL OR branch IN (
        'PERAMBRA', 'MUKKAM', 'THAMARASSERY', 'IRITTY', 'BALUSSERY', 'MEPAYYUR'
    ));
