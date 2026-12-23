-- Additive: safe to apply to an existing diagnostics database before deployment, and to apply again.
-- One report can stand for several failures: the extension groups the repeats of a fault for an hour and
-- sends how many there were. total_occurrences counts reports, so ten failures looked like one. This keeps
-- what a report counts beyond itself; an issue has failed total_occurrences + sum(extra) times.
CREATE TABLE IF NOT EXISTS report_repeats (
  report_id TEXT PRIMARY KEY NOT NULL REFERENCES report_receipts(id) ON DELETE CASCADE,
  issue_id INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  extra INTEGER NOT NULL CHECK (extra BETWEEN 1 AND 9999),
  created_at INTEGER NOT NULL CHECK (created_at BETWEEN 0 AND 253402300799999)
) STRICT;
CREATE INDEX IF NOT EXISTS idx_report_repeats_issue ON report_repeats (issue_id, extra);
CREATE INDEX IF NOT EXISTS idx_report_repeats_created ON report_repeats (created_at);

-- The one Discord message of an issue (src/services/issue-discord.ts), edited as the issue goes on. The
-- shown_* columns are what it says now, so a pass can tell which messages fell behind.
CREATE TABLE IF NOT EXISTS issue_discord_messages (
  issue_id INTEGER PRIMARY KEY NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  message_id TEXT CHECK (message_id IS NULL OR (length(message_id) BETWEEN 1 AND 32 AND message_id NOT GLOB '*[^0-9]*')),
  shown_status TEXT CHECK (shown_status IS NULL OR shown_status IN ('new', 'investigating', 'fixed', 'regressed', 'ignored')),
  shown_version TEXT CHECK (shown_version IS NULL OR length(shown_version) BETWEEN 5 AND 64),
  shown_failures INTEGER NOT NULL DEFAULT 0 CHECK (shown_failures >= 0),
  sent_at INTEGER CHECK (sent_at IS NULL OR sent_at BETWEEN 0 AND 253402300799999),
  lease_token TEXT CHECK (lease_token IS NULL OR length(lease_token) BETWEEN 1 AND 128),
  lease_expires_at INTEGER CHECK (lease_expires_at IS NULL OR lease_expires_at BETWEEN 0 AND 253402300799999),
  CHECK ((lease_token IS NULL) = (lease_expires_at IS NULL))
) STRICT;

-- What the owner has already looked at, for the number on the app's icon. seen_key is the issue's status
-- and "fixed in" at that moment, so one that comes back counts again.
CREATE TABLE IF NOT EXISTS issue_views (
  issue_id INTEGER PRIMARY KEY NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  seen_key TEXT NOT NULL CHECK (length(seen_key) BETWEEN 1 AND 96),
  seen_at INTEGER NOT NULL CHECK (seen_at BETWEEN 0 AND 253402300799999)
) STRICT;

-- Which kinds of push notification are on. No row means all of them.
CREATE TABLE IF NOT EXISTS notification_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  problems INTEGER NOT NULL DEFAULT 1 CHECK (problems IN (0, 1)),
  reviews INTEGER NOT NULL DEFAULT 1 CHECK (reviews IN (0, 1)),
  github INTEGER NOT NULL DEFAULT 1 CHECK (github IN (0, 1)),
  updated_at INTEGER NOT NULL CHECK (updated_at BETWEEN 0 AND 253402300799999)
) STRICT;

-- New issues, pull requests, discussions and replies by other people (src/services/github-activity.ts).
-- Only what is written after baseline_at is stored, so the first check does not announce the past.
CREATE TABLE IF NOT EXISTS github_monitor_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  baseline_at INTEGER CHECK (baseline_at IS NULL OR baseline_at BETWEEN 0 AND 253402300799999),
  last_checked_at INTEGER CHECK (last_checked_at IS NULL OR last_checked_at BETWEEN 0 AND 253402300799999),
  last_success_at INTEGER CHECK (last_success_at IS NULL OR last_success_at BETWEEN 0 AND 253402300799999),
  lease_token TEXT CHECK (lease_token IS NULL OR length(lease_token) BETWEEN 1 AND 128),
  lease_expires_at INTEGER CHECK (lease_expires_at IS NULL OR lease_expires_at BETWEEN 0 AND 253402300799999),
  CHECK ((lease_token IS NULL) = (lease_expires_at IS NULL))
) STRICT;
CREATE TABLE IF NOT EXISTS github_activity (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) BETWEEN 3 AND 64 AND id NOT GLOB '*[^a-z0-9:_]*'),
  kind TEXT NOT NULL CHECK (kind IN ('issue', 'pull', 'discussion', 'comment', 'discussion_comment')),
  number INTEGER NOT NULL CHECK (number BETWEEN 1 AND 9007199254740991),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 512 AND instr(title, char(0)) = 0),
  author TEXT NOT NULL CHECK (length(author) BETWEEN 1 AND 100 AND instr(author, char(0)) = 0),
  excerpt TEXT NOT NULL CHECK (length(excerpt) <= 500 AND instr(excerpt, char(0)) = 0),
  url TEXT NOT NULL CHECK (length(url) <= 512 AND substr(url, 1, 19) = 'https://github.com/' AND instr(url, char(0)) = 0),
  created_at INTEGER NOT NULL CHECK (created_at BETWEEN 0 AND 253402300799999),
  first_seen_at INTEGER NOT NULL CHECK (first_seen_at BETWEEN 0 AND 253402300799999),
  read_at INTEGER CHECK (read_at IS NULL OR read_at BETWEEN 0 AND 253402300799999),
  notified_at INTEGER CHECK (notified_at IS NULL OR notified_at BETWEEN 0 AND 253402300799999)
) STRICT;
CREATE INDEX IF NOT EXISTS idx_github_activity_created ON github_activity (created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_github_activity_unread ON github_activity (read_at) WHERE read_at IS NULL;

-- The rule engine (src/services/ruleEngine.ts) now names a download the browser itself stopped
-- (BROWSER_STOPPED), an answer from Nexus Mods without a link (NEXUS_NO_LINK) and a failure of the
-- extension's own code (EXTENSION_ERROR). As in 0003, issues already stored take the name now, in the
-- engine's order, instead of waiting for their next report.
UPDATE issues SET category = 'NETWORK_UNREACHABLE', fault_origin = 'client_env',
  suggested_action = 'Έλεγχος διαδρομής/σύνδεσης ή DNS/Firewall χρήστη· η αιτία παραμένει άγνωστη χωρίς επιπλέον στοιχεία δικτύου.'
WHERE category = 'UNKNOWN_ERROR' AND 'NETWORK_SERVER_DOWN' IN (upper(error_category), upper(error_code), upper(failure_stage));

UPDATE issues SET category = 'BROWSER_STOPPED', fault_origin = 'client_env',
  suggested_action = 'Καταγραφή ως διακοπή από τον browser (στο Firefox και για δικούς του αποκλεισμούς)· δεν διορθώνεται με νέα έκδοση.'
WHERE category = 'UNKNOWN_ERROR' AND 'CRASH' IN (upper(error_category), upper(error_code), upper(failure_stage));

UPDATE issues SET category = 'NEXUS_NO_LINK', fault_origin = 'unknown',
  suggested_action = 'Έλεγχος τι απάντησε το Nexus σε κάθε βήμα (στο μήνυμα): σελίδα με ειδοποίηση ασφαλείας, σύνδεση χρήστη, ή link που η επέκταση δεν αναγνώρισε.'
WHERE category = 'UNKNOWN_ERROR' AND (upper(error_category) IN ('NO_NMM_LINK', 'NO_DOWNLOAD_URL')
  OR upper(error_code) IN ('NO_NMM_LINK', 'NO_DOWNLOAD_URL') OR upper(failure_stage) IN ('NO_NMM_LINK', 'NO_DOWNLOAD_URL'));

UPDATE issues SET category = 'EXTENSION_ERROR', fault_origin = 'extension_bug',
  suggested_action = 'Διόρθωση στον κώδικα της επέκτασης: το μήνυμα και η θέση στο script δείχνουν πού έσπασε.'
WHERE category = 'UNKNOWN_ERROR' AND (upper(error_category) IN ('UNCAUGHT_EXCEPTION', 'UNHANDLED_REJECTION', 'BACKGROUND_ERROR', 'POPUP_ERROR')
  OR upper(error_code) IN ('UNCAUGHT_EXCEPTION', 'UNHANDLED_REJECTION', 'BACKGROUND_ERROR', 'POPUP_ERROR')
  OR upper(failure_stage) IN ('UNCAUGHT_EXCEPTION', 'UNHANDLED_REJECTION', 'BACKGROUND_ERROR', 'POPUP_ERROR'));

-- No release changes what the browser stops, so such an issue is open rather than back after a fix.
UPDATE issues SET status = 'new', fixed_in_version = NULL,
  updated_at = max(updated_at, CAST(strftime('%s', 'now') AS INTEGER) * 1000)
WHERE status = 'regressed' AND category = 'BROWSER_STOPPED';
