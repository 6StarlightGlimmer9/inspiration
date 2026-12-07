CREATE TABLE IF NOT EXISTS topics (
  id TEXT PRIMARY KEY,
  topic_name TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'douyin',
  note_format TEXT NOT NULL DEFAULT '图文/视频皆可',
  date TEXT NOT NULL,
  heat TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  recommendation_rating INTEGER,
  content_brief TEXT NOT NULL DEFAULT '',
  adaptation TEXT NOT NULL DEFAULT '',
  video_url TEXT NOT NULL DEFAULT '',
  ref_links_json TEXT NOT NULL DEFAULT '[]',
  images_json TEXT NOT NULL DEFAULT '[]',
  video_files_json TEXT NOT NULL DEFAULT '[]',
  priority_rank INTEGER,
  priority_reason TEXT NOT NULL DEFAULT '',
  ref_data TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_topics_date ON topics(date DESC);

CREATE TABLE IF NOT EXISTS media_files (
  key TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  mime TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  size INTEGER NOT NULL,
  chunk_bytes INTEGER NOT NULL,
  chunk_count INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS media_chunks (
  key TEXT NOT NULL,
  seq INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (key, seq)
);
