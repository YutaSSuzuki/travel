PRAGMA foreign_keys = ON;

CREATE TABLE trips (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  zone TEXT NOT NULL,
  document TEXT NOT NULL CHECK (json_valid(document)),
  version INTEGER NOT NULL DEFAULT 1,
  actor TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'edit' CHECK (kind IN ('edit', 'actual', 'proposal', 'undo')),
  undo_target INTEGER
);

CREATE TABLE members (
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('organizer', 'editor', 'viewer')),
  PRIMARY KEY (trip_id, email)
);
CREATE INDEX members_by_email ON members(email, trip_id);
CREATE UNIQUE INDEX one_organizer ON members(trip_id) WHERE role = 'organizer';

CREATE TABLE history (
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  actor TEXT NOT NULL,
  kind TEXT NOT NULL,
  undo_target INTEGER,
  before_doc TEXT NOT NULL,
  after_doc TEXT NOT NULL,
  PRIMARY KEY (trip_id, version),
  UNIQUE (trip_id, undo_target)
);

CREATE TRIGGER save_trip_history AFTER UPDATE OF version ON trips
WHEN NEW.version = OLD.version + 1
BEGIN
  INSERT INTO history (trip_id, version, actor, kind, undo_target, before_doc, after_doc)
  VALUES (NEW.id, NEW.version, NEW.actor, NEW.kind, NEW.undo_target, OLD.document, NEW.document);
END;

CREATE TABLE proposals (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  input TEXT NOT NULL CHECK (json_valid(input)),
  candidates TEXT NOT NULL CHECK (json_valid(candidates)),
  created_at INTEGER NOT NULL
);
CREATE INDEX proposals_by_trip ON proposals(trip_id, created_at);

CREATE TABLE ai_usage (
  email TEXT NOT NULL,
  day TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (email, day)
);
