-- Install in a database dedicated to private editorial history.
CREATE TABLE IF NOT EXISTS saved_reviews (
  scope text NOT NULL,
  id uuid NOT NULL,
  owner_subject text NOT NULL,
  story jsonb NOT NULL,
  draft_hash text NOT NULL,
  input jsonb NOT NULL,
  review jsonb NOT NULL,
  saved_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (scope,id)
);
CREATE INDEX IF NOT EXISTS saved_reviews_expiry ON saved_reviews (expires_at);
CREATE INDEX IF NOT EXISTS saved_reviews_owner ON saved_reviews (scope,owner_subject,saved_at DESC,id DESC);

CREATE TABLE IF NOT EXISTS saved_review_grants (
  scope text NOT NULL,
  review_id uuid NOT NULL,
  id uuid NOT NULL,
  subject text NOT NULL,
  email text NOT NULL,
  axis text NOT NULL,
  PRIMARY KEY (scope,review_id,id),
  UNIQUE (scope,review_id,subject,axis),
  FOREIGN KEY (scope,review_id) REFERENCES saved_reviews (scope,id) ON DELETE CASCADE
);

-- A consumed, short-lived receipt prevents an old tab from recreating a deleted save.
-- It contains no owner, story, text, email, or digest.
CREATE TABLE IF NOT EXISTS saved_review_receipts (
  scope text NOT NULL,
  id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (scope,id)
);
CREATE INDEX IF NOT EXISTS saved_review_receipts_expiry ON saved_review_receipts (expires_at);

-- A standalone installation has its own records and spent receipts. A CMS process,
-- including an earlier version, cannot query them through its ordinary history path.
CREATE TABLE IF NOT EXISTS standalone_saved_reviews (
  scope text NOT NULL,
  id uuid NOT NULL,
  owner_subject text NOT NULL,
  story jsonb CHECK (story IS NULL),
  draft_hash text NOT NULL,
  input jsonb NOT NULL CHECK (input->'source' IS NULL OR input->'source'='null'::jsonb),
  review jsonb NOT NULL,
  saved_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (scope,id)
);
CREATE INDEX IF NOT EXISTS standalone_saved_reviews_expiry ON standalone_saved_reviews (expires_at);
CREATE INDEX IF NOT EXISTS standalone_saved_reviews_owner ON standalone_saved_reviews (scope,owner_subject,saved_at DESC,id DESC);
-- New and existing standalone installations both enforce source-free storage.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid='standalone_saved_reviews'::regclass AND conname='standalone_no_reporting_records') THEN
    ALTER TABLE standalone_saved_reviews ADD CONSTRAINT standalone_no_reporting_records
      CHECK (NOT (input ? 'sources'));
  END IF;
END;
$$;
CREATE TABLE IF NOT EXISTS standalone_saved_review_receipts (
  scope text NOT NULL,
  id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (scope,id)
);
CREATE INDEX IF NOT EXISTS standalone_saved_review_receipts_expiry ON standalone_saved_review_receipts (expires_at);
