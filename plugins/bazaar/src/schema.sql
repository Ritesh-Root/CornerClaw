CREATE TABLE vendors (
  id TEXT PRIMARY KEY,                -- 'phonehub'
  agent_id TEXT UNIQUE NOT NULL,      -- OpenClaw agent id bound to this vendor
  name TEXT NOT NULL,
  category TEXT NOT NULL,             -- phones|repair|resale|garments|tailor
  lat REAL NOT NULL, lng REAL NOT NULL,
  address TEXT,
  open_hours TEXT,                    -- '10:00-21:00'
  verified INTEGER NOT NULL DEFAULT 0,-- demo: 1 for seeded shops (buyback only to verified)
  trust_score REAL NOT NULL DEFAULT 0.8 CHECK(trust_score BETWEEN 0 AND 1), -- 0..1, updated from response rate & hold no-shows
  response_rate REAL NOT NULL DEFAULT 1.0,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE listings (
  id TEXT PRIMARY KEY,
  vendor_id TEXT NOT NULL REFERENCES vendors(id),
  kind TEXT NOT NULL CHECK (kind IN ('product','service','buyback')),
  title TEXT NOT NULL,                -- 'Redmi 13C 4/128'
  normalized TEXT NOT NULL,           -- lowercase keywords for matching
  tags TEXT,                          -- 'phone,5g,android'
  price_minor INTEGER NOT NULL CHECK (price_minor > 0),
  currency TEXT NOT NULL,
  qty INTEGER CHECK(qty IS NULL OR qty >= 0),                        -- NULL for services
  turnaround_hours INTEGER,           -- services only
  condition TEXT,                     -- new|used|refurb (products) / notes for buyback
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('draft','active','paused')),
  last_confirmed_at TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE(id, vendor_id)
) STRICT;

CREATE TABLE quote_requests (
  id TEXT PRIMARY KEY,
  buyer_ref TEXT NOT NULL,            -- opaque hash of Telegram user id, never the raw id
  kind TEXT NOT NULL,
  query TEXT NOT NULL,
  details_json TEXT,                  -- model/size/problem/photo description
  lat_rounded REAL NOT NULL, lng_rounded REAL NOT NULL,  -- rounded to ~100 m
  radius_km REAL NOT NULL DEFAULT 3,
  max_budget_minor INTEGER,
  status TEXT NOT NULL CHECK (status IN ('open','closed','expired')),
  deadline_at TEXT NOT NULL,          -- created + 60 s
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE quote_targets (           -- which vendors were asked
  request_id TEXT NOT NULL REFERENCES quote_requests(id) ON DELETE CASCADE,
  vendor_id TEXT NOT NULL REFERENCES vendors(id),
  notified_at TEXT, responded_at TEXT,
  PRIMARY KEY (request_id, vendor_id)
) STRICT;

CREATE TABLE quotes (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES quote_requests(id) ON DELETE CASCADE,
  vendor_id TEXT NOT NULL REFERENCES vendors(id),
  listing_id TEXT,                    -- may be NULL for custom service quotes
  price_minor INTEGER NOT NULL CHECK (price_minor > 0),
  currency TEXT NOT NULL,
  available_qty INTEGER CHECK(available_qty IS NULL OR available_qty >= 0),
  turnaround_hours INTEGER,
  valid_until TEXT NOT NULL,
  note TEXT,                          -- max 200 chars, sanitized
  source TEXT NOT NULL CHECK (source IN ('live_agent','owner_confirmed','listing_fallback')),
  created_at TEXT NOT NULL,
  FOREIGN KEY (request_id,vendor_id) REFERENCES quote_targets(request_id,vendor_id) ON DELETE CASCADE,
  FOREIGN KEY (listing_id,vendor_id) REFERENCES listings(id,vendor_id),
  UNIQUE (request_id, vendor_id)
) STRICT;

CREATE TABLE holds (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL, vendor_id TEXT NOT NULL,

  buyer_ref TEXT NOT NULL,
  qty INTEGER NOT NULL DEFAULT 1 CHECK(qty > 0),
  status TEXT NOT NULL CHECK (status IN ('pending','accepted','declined','expired','completed','no_show')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (listing_id,vendor_id) REFERENCES listings(id,vendor_id)
) STRICT;

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL, agent_id TEXT, tool TEXT, args_json TEXT, result TEXT
) STRICT;

CREATE INDEX listings_vendor ON listings(vendor_id);
CREATE INDEX listings_kind_status ON listings(kind, status);
CREATE INDEX quotes_request ON quotes(request_id);
CREATE INDEX holds_status_expiry ON holds(status, expires_at);
CREATE INDEX holds_listing ON holds(listing_id, status, expires_at);
