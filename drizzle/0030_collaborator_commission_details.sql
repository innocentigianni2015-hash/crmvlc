CREATE TABLE collaborator_commission_details (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  revision TEXT NOT NULL CHECK (length(revision) = 36),
  iv BLOB NOT NULL CHECK (length(iv) = 12),
  ciphertext BLOB NOT NULL CHECK (length(ciphertext) BETWEEN 17 AND 4096),
  notice_path TEXT NOT NULL,
  verified_at TEXT,
  verified_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL
);
