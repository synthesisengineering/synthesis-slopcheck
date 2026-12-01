CREATE TABLE IF NOT EXISTS review_quota (
  scope TEXT NOT NULL,
  day TEXT NOT NULL,
  used BIGINT NOT NULL CHECK (used > 0),
  PRIMARY KEY (scope, day)
);
