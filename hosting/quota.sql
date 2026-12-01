CREATE TABLE IF NOT EXISTS review_quota (
  bucket TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  used INTEGER NOT NULL CHECK (used > 0)
);
