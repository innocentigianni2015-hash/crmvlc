ALTER TABLE sessions ADD COLUMN totp_verified_at TEXT;
--> statement-breakpoint
CREATE TABLE collaborator_profiles (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL CHECK (length(full_name) BETWEEN 2 AND 100),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending', 'approved', 'changes_requested')),
  version INTEGER NOT NULL DEFAULT 1,
  correction TEXT CHECK (correction IN ('data', 'portrait', 'document')),
  badge_code TEXT UNIQUE,
  issued_at TEXT,
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX collaborator_profiles_status_idx ON collaborator_profiles(status, updated_at);
--> statement-breakpoint
CREATE TABLE collaborator_profile_assets (
  user_id TEXT NOT NULL REFERENCES collaborator_profiles(user_id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('portrait', 'document', 'document_back')),
  iv BLOB NOT NULL CHECK (length(iv) = 12),
  ciphertext BLOB NOT NULL CHECK (length(ciphertext) BETWEEN 17 AND 1200016),
  notice_path TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, kind)
);
--> statement-breakpoint
CREATE TRIGGER collaborator_badge_on_account_change
AFTER UPDATE OF role, island, active ON users
WHEN OLD.role <> NEW.role OR OLD.island IS NOT NEW.island OR OLD.active <> NEW.active
BEGIN
  UPDATE collaborator_profiles
     SET status = 'draft', correction = NULL, badge_code = NULL,
         issued_at = NULL, reviewed_by = NULL, version = version + 1, updated_at = NEW.updated_at
   WHERE user_id = NEW.id;
END;
