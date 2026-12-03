CREATE TABLE IF NOT EXISTS review_requests (
  scope TEXT NOT NULL,
  request_key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  created_ms BIGINT NOT NULL,
  result TEXT,
  PRIMARY KEY (scope, request_key)
);
