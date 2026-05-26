CREATE TABLE IF NOT EXISTS poll_registrations (
  id TEXT PRIMARY KEY,
  guild_id TEXT,
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  question TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_poll_registrations_message
  ON poll_registrations(channel_id, message_id);

CREATE TABLE IF NOT EXISTS reminder_dates (
  id TEXT PRIMARY KEY,
  registration_id TEXT NOT NULL,
  guild_id TEXT,
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  answer_id INTEGER NOT NULL,
  answer_text TEXT NOT NULL,
  care_date TEXT NOT NULL,
  morning_message_id TEXT,
  morning_sent_at TEXT,
  evening_message_id TEXT,
  evening_sent_at TEXT,
  completed_at TEXT,
  completed_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (registration_id) REFERENCES poll_registrations(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_reminder_dates_answer
  ON reminder_dates(channel_id, message_id, answer_id);

CREATE INDEX IF NOT EXISTS idx_reminder_dates_due
  ON reminder_dates(care_date, completed_at, morning_sent_at, evening_sent_at);

CREATE TABLE IF NOT EXISTS reminder_voters (
  reminder_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL,
  global_name TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (reminder_id, user_id),
  FOREIGN KEY (reminder_id) REFERENCES reminder_dates(id) ON DELETE CASCADE
);
