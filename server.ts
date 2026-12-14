import express, { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import dotenv from 'dotenv';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const DB_PATH = path.resolve(process.cwd(), process.env.DATABASE_PATH || './instance/health_checker.db');
const REPORTS_DIR = path.resolve(process.cwd(), process.env.REPORTS_DIR || './reports');
const DEFAULT_INTERVAL_MINUTES = Math.max(1, Number(process.env.DEFAULT_INTERVAL_MINUTES || 5));
const DEFAULT_TIMEOUT_SECONDS = Math.max(1, Number(process.env.REQUEST_TIMEOUT_SECONDS || 10));

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
fs.mkdirSync(REPORTS_DIR, { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS websites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    url TEXT NOT NULL UNIQUE,
    enabled INTEGER NOT NULL DEFAULT 1,
    current_status TEXT NOT NULL DEFAULT 'PENDING',
    last_status_code INTEGER,
    last_response_time_ms INTEGER,
    last_error TEXT,
    last_checked_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS health_checks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    website_id INTEGER NOT NULL,
    website_name TEXT NOT NULL,
    website_url TEXT NOT NULL,
    http_status_code INTEGER,
    health_status TEXT NOT NULL,
    response_time_ms INTEGER NOT NULL,
    error_message TEXT,
    checked_at TEXT NOT NULL,
    FOREIGN KEY (website_id) REFERENCES websites(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS monitoring_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    is_running INTEGER NOT NULL DEFAULT 1,
    interval_minutes INTEGER NOT NULL DEFAULT 5,
    timeout_seconds INTEGER NOT NULL DEFAULT 10,
    last_run_at TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_health_checks_website_checked
    ON health_checks(website_id, checked_at DESC);
`);

interface WebsiteRow {
  id: number;
  name: string;
  url: string;
  enabled: number;
  current_status: 'UP' | 'DOWN' | 'PENDING';
  last_status_code: number | null;
  last_response_time_ms: number | null;
  last_error: string | null;
  last_checked_at: string | null;
  created_at: string;
  updated_at: string;
}

interface HealthCheckRow {
  id: number;
  website_id: number;
  website_name: string;
  website_url: string;
  http_status_code: number | null;
  health_status: 'UP' | 'DOWN';
  response_time_ms: number;
  error_message: string | null;
  checked_at: string;
}

interface SettingsRow {
  id: number;
  is_running: number;
  interval_minutes: number;
  timeout_seconds: number;
  last_run_at: string | null;
  updated_at: string;
}

function nowIso(): string {
  return new Date().toISOString();
}

function normalizeAndValidateUrl(rawUrl: string): { valid: true; url: string } | { valid: false; error: string } {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'Website URL is required.' };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, error: 'URL must begin with http:// or https://.' };
    }
    if (!parsed.hostname) {
      return { valid: false, error: 'URL must include a valid hostname.' };
    }
    let normalized = parsed.toString();
    if (parsed.pathname === '/' && !trimmed.endsWith('/') && !parsed.search && !parsed.hash) {
      normalized = normalized.slice(0, -1);
    }
    return { valid: true, url: normalized };
  } catch {
    return { valid: false, error: 'Invalid URL format. Include http:// or https:// (e.g., https://example.com).' };
  }
}

function mapWebsite(row: WebsiteRow) {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    enabled: Boolean(row.enabled),
    current_status: row.current_status,
    last_status_code: row.last_status_code,
    last_response_time_ms: row.last_response_time_ms,
    last_error: row.last_error,
    last_checked_at: row.last_checked_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function ensureSettings(): SettingsRow {
  const existing = db.prepare('SELECT * FROM monitoring_settings WHERE id = 1').get() as unknown as SettingsRow | undefined;
  if (existing) {
    return existing;
  }
  const ts = nowIso();
  db.prepare(
    `INSERT INTO monitoring_settings (id, is_running, interval_minutes, timeout_seconds, last_run_at, updated_at)
     VALUES (1, 1, ?, ?, NULL, ?)`
  ).run(DEFAULT_INTERVAL_MINUTES, DEFAULT_TIMEOUT_SECONDS, ts);
  return db.prepare('SELECT * FROM monitoring_settings WHERE id = 1').get() as unknown as SettingsRow;
}

function seedInitialTargetsIfEmpty() {
  const countRow = db.prepare('SELECT COUNT(*) AS count FROM websites').get() as { count: number };
  if (countRow.count > 0) {
    return;
  }
  const ts = nowIso();
  const initialTargets = [
    { name: 'Local Health Endpoint', url: `http://127.0.0.1:${PORT}/api/health` },
    { name: 'Python Official', url: 'https://www.python.org' },
    { name: 'GitHub', url: 'https://github.com' },
    { name: 'HTTPBin Status 200', url: 'https://httpbin.org/status/200' },
    { name: 'HTTPBin Status 503 Demo', url: 'https://httpbin.org/status/503' },
  ];
  const insertStmt = db.prepare(
    `INSERT OR IGNORE INTO websites (name, url, enabled, current_status, created_at, updated_at)
     VALUES (?, ?, 1, 'PENDING', ?, ?)`
  );
  for (const target of initialTargets) {
    insertStmt.run(target.name, target.url, ts, ts);
  }
}

function csvEscape(value: string | number | null | undefined): string {
  if (value === null || value === undefined) {
    return '';
  }
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function generateCsvContent(websiteId?: number): string {
  let rows: HealthCheckRow[];
  if (websiteId) {
    rows = db
      .prepare('SELECT * FROM health_checks WHERE website_id = ? ORDER BY checked_at DESC, id DESC')
      .all(websiteId) as unknown as HealthCheckRow[];
  } else {
    rows = db
      .prepare('SELECT * FROM health_checks ORDER BY checked_at DESC, id DESC')
      .all() as unknown as HealthCheckRow[];
  }

  const header = [
    'Check ID',
    'Website ID',
    'Website Name',
    'Website URL',
    'Health Status',
    'HTTP Status Code',
    'Response Time (ms)',
    'Error Message',
    'Checked At (UTC)',
  ].join(',');

  const lines = rows.map((r) =>
    [
      csvEscape(r.id),
      csvEscape(r.website_id),
      csvEscape(r.website_name),
      csvEscape(r.website_url),
      csvEscape(r.health_status),
      csvEscape(r.http_status_code ?? 'N/A'),
      csvEscape(r.response_time_ms),
      csvEscape(r.error_message ?? ''),
      csvEscape(r.checked_at),
    ].join(',')
  );

  return [header, ...lines].join('\r\n');
}

function writeLatestReportFile() {
  try {
    const csv = generateCsvContent();
    const reportPath = path.join(REPORTS_DIR, 'health_report_latest.csv');
    fs.writeFileSync(reportPath, csv, 'utf8');
  } catch (err) {
    console.error('Failed to write CSV report file:', err);
  }
}

async function performSingleWebsiteCheck(website: WebsiteRow, timeoutSeconds: number): Promise<HealthCheckRow> {
  const controller = new AbortController();
  const timeoutMs = Math.max(1000, timeoutSeconds * 1000);
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = performance.now();

  let httpStatusCode: number | null = null;
  let healthStatus: 'UP' | 'DOWN' = 'DOWN';
  let errorMessage: string | null = null;

  try {
    const response = await fetch(website.url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Automated-Website-Health-Checker/1.0',
        Accept: 'text/html,application/json,*/*;q=0.8',
      },
    });
    httpStatusCode = response.status;
    if (response.status >= 200 && response.status <= 399) {
      healthStatus = 'UP';
    } else {
      healthStatus = 'DOWN';
      errorMessage = `HTTP ${response.status} ${response.statusText || 'Error'}`.trim();
    }
    try {
      await response.body?.cancel();
    } catch {
      // Ignore stream cancellation error
    }
  } catch (err: unknown) {
    healthStatus = 'DOWN';
    httpStatusCode = null;
    if (err instanceof Error) {
      if (err.name === 'AbortError') {
        errorMessage = `Request timed out after ${timeoutSeconds}s`;
      } else {
        const cause = (err as Error & { cause?: { code?: string; message?: string } }).cause;
        if (cause?.code) {
          errorMessage = `${cause.code}: ${cause.message || err.message}`;
        } else {
          errorMessage = err.message || 'Connection error';
        }
      }
    } else {
      errorMessage = 'Unknown connection error';
    }
  } finally {
    clearTimeout(timer);
  }

  const responseTimeMs = Math.max(1, Math.round(performance.now() - start));
  const checkedAt = nowIso();

  const insertResult = db
    .prepare(
      `INSERT INTO health_checks
       (website_id, website_name, website_url, http_status_code, health_status, response_time_ms, error_message, checked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      website.id,
      website.name,
      website.url,
      httpStatusCode,
      healthStatus,
      responseTimeMs,
      errorMessage,
      checkedAt
    );

  db.prepare(
    `UPDATE websites
     SET current_status = ?,
         last_status_code = ?,
         last_response_time_ms = ?,
         last_error = ?,
         last_checked_at = ?,
         updated_at = ?
     WHERE id = ?`
  ).run(healthStatus, httpStatusCode, responseTimeMs, errorMessage, checkedAt, checkedAt, website.id);

  return db
    .prepare('SELECT * FROM health_checks WHERE id = ?')
    .get(Number(insertResult.lastInsertRowid)) as unknown as HealthCheckRow;
}

let isCheckingAll = false;
let schedulerHandle: NodeJS.Timeout | null = null;

async function checkAllEnabledWebsites(includeDisabled = false): Promise<{
  checked: number;
  skipped: boolean;
  results: HealthCheckRow[];
}> {
  if (isCheckingAll) {
    return { checked: 0, skipped: true, results: [] };
  }
  isCheckingAll = true;
  try {
    const settings = ensureSettings();
    const query = includeDisabled
      ? 'SELECT * FROM websites ORDER BY id ASC'
      : 'SELECT * FROM websites WHERE enabled = 1 ORDER BY id ASC';
    const websites = db.prepare(query).all() as unknown as WebsiteRow[];
    const results: HealthCheckRow[] = [];

    for (const site of websites) {
      try {
        const res = await performSingleWebsiteCheck(site, settings.timeout_seconds);
        results.push(res);
      } catch (err) {
        console.error(`Failed checking ${site.url}:`, err);
      }
    }

    const ts = nowIso();
    db.prepare('UPDATE monitoring_settings SET last_run_at = ?, updated_at = ? WHERE id = 1').run(ts, ts);
    writeLatestReportFile();

    return { checked: results.length, skipped: false, results };
  } finally {
    isCheckingAll = false;
  }
}

function reconfigureScheduler() {
  if (schedulerHandle) {
    clearInterval(schedulerHandle);
    schedulerHandle = null;
  }
  const settings = ensureSettings();
  if (!settings.is_running) {
    return;
  }
  const intervalMs = Math.max(1, settings.interval_minutes) * 60 * 1000;
  schedulerHandle = setInterval(() => {
    void checkAllEnabledWebsites(false);
  }, intervalMs);
}

function buildRecentActivity() {
  const checks = db
    .prepare('SELECT * FROM health_checks ORDER BY checked_at ASC, id ASC LIMIT 500')
    .all() as unknown as HealthCheckRow[];

  const prevStatusBySite = new Map<number, 'UP' | 'DOWN'>();
  const events = checks.map((check) => {
    const prev = prevStatusBySite.get(check.website_id);
    let eventType: 'CHECK' | 'FAILURE' | 'RECOVERY' = 'CHECK';
    if (check.health_status === 'DOWN' && prev !== 'DOWN') {
      eventType = 'FAILURE';
    } else if (check.health_status === 'UP' && prev === 'DOWN') {
      eventType = 'RECOVERY';
    }
    prevStatusBySite.set(check.website_id, check.health_status);
    return {
      ...check,
      event_type: eventType,
    };
  });

  return events.reverse().slice(0, 25);
}

function buildDashboardPayload() {
  const settings = ensureSettings();
  const websitesRaw = db.prepare('SELECT * FROM websites ORDER BY id DESC').all() as unknown as WebsiteRow[];
  const websites = websitesRaw.map(mapWebsite);

  const totalWebsites = websites.length;
  const enabledWebsites = websites.filter((w) => w.enabled).length;
  const websitesUp = websites.filter((w) => w.current_status === 'UP').length;
  const websitesDown = websites.filter((w) => w.current_status === 'DOWN').length;
  const websitesPending = websites.filter((w) => w.current_status === 'PENDING').length;

  const responseTimes = websites
    .map((w) => w.last_response_time_ms)
    .filter((ms): ms is number => typeof ms === 'number' && ms > 0);
  const averageResponseTimeMs =
    responseTimes.length > 0
      ? Math.round(responseTimes.reduce((acc, v) => acc + v, 0) / responseTimes.length)
      : 0;

  const checkedWebsitesCount = websitesUp + websitesDown;
  const overallAvailabilityPct =
    checkedWebsitesCount > 0 ? Number(((websitesUp / checkedWebsitesCount) * 100).toFixed(1)) : 0;

  const historySeries = (
    db.prepare('SELECT * FROM health_checks ORDER BY checked_at DESC, id DESC LIMIT 120').all() as unknown as HealthCheckRow[]
  ).reverse();

  return {
    summary: {
      total_websites: totalWebsites,
      enabled_websites: enabledWebsites,
      websites_up: websitesUp,
      websites_down: websitesDown,
      websites_pending: websitesPending,
      average_response_time_ms: averageResponseTimeMs,
      overall_availability_pct: overallAvailabilityPct,
    },
    websites,
    recent_activity: buildRecentActivity(),
    history_series: historySeries,
    monitoring: {
      is_running: Boolean(settings.is_running),
      interval_minutes: settings.interval_minutes,
      timeout_seconds: settings.timeout_seconds,
      last_run_at: settings.last_run_at,
      is_checking_now: isCheckingAll,
    },
  };
}

async function createServer() {
  ensureSettings();
  seedInitialTargetsIfEmpty();

  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'Automated Website Health Checker', timestamp: nowIso() });
  });

  app.get('/api/dashboard', (_req: Request, res: Response) => {
    try {
      res.json(buildDashboardPayload());
    } catch (err) {
      console.error('Dashboard error:', err);
      res.status(500).json({ error: 'Failed to load dashboard data.' });
    }
  });

  app.get('/api/websites', (_req: Request, res: Response) => {
    try {
      const rows = db.prepare('SELECT * FROM websites ORDER BY id DESC').all() as unknown as WebsiteRow[];
      res.json({ websites: rows.map(mapWebsite) });
    } catch (err) {
      console.error('GET /api/websites error:', err);
      res.status(500).json({ error: 'Failed to retrieve websites.' });
    }
  });

  app.post('/api/websites', async (req: Request, res: Response) => {
    try {
      const name = String(req.body?.name || '').trim();
      const rawUrl = String(req.body?.url || '').trim();
      const enabled = req.body?.enabled === undefined ? true : Boolean(req.body.enabled);
      const checkImmediately = req.body?.check_now !== false;

      if (!name) {
        res.status(400).json({ error: 'Website name is required.' });
        return;
      }
      if (name.length > 100) {
        res.status(400).json({ error: 'Website name must be 100 characters or fewer.' });
        return;
      }

      const urlValidation = normalizeAndValidateUrl(rawUrl);
      if (!urlValidation.valid) {
        res.status(400).json({ error: urlValidation.error });
        return;
      }

      const duplicate = db
        .prepare('SELECT id FROM websites WHERE LOWER(url) = LOWER(?)')
        .get(urlValidation.url) as { id: number } | undefined;
      if (duplicate) {
        res.status(409).json({ error: 'A website with this URL is already configured.' });
        return;
      }

      const ts = nowIso();
      const insert = db
        .prepare(
          `INSERT INTO websites (name, url, enabled, current_status, created_at, updated_at)
           VALUES (?, ?, ?, 'PENDING', ?, ?)`
        )
        .run(name, urlValidation.url, enabled ? 1 : 0, ts, ts);

      const id = Number(insert.lastInsertRowid);
      let websiteRow = db.prepare('SELECT * FROM websites WHERE id = ?').get(id) as unknown as WebsiteRow;

      if (enabled && checkImmediately) {
        const settings = ensureSettings();
        await performSingleWebsiteCheck(websiteRow, settings.timeout_seconds);
        writeLatestReportFile();
        websiteRow = db.prepare('SELECT * FROM websites WHERE id = ?').get(id) as unknown as WebsiteRow;
      }

      res.status(201).json({ website: mapWebsite(websiteRow) });
    } catch (err) {
      console.error('POST /api/websites error:', err);
      res.status(500).json({ error: 'Failed to create website.' });
    }
  });

  app.put('/api/websites/:id', (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid website ID.' });
        return;
      }

      const existing = db.prepare('SELECT * FROM websites WHERE id = ?').get(id) as unknown as WebsiteRow | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Website not found.' });
        return;
      }

      const name = req.body?.name !== undefined ? String(req.body.name).trim() : existing.name;
      if (!name) {
        res.status(400).json({ error: 'Website name cannot be empty.' });
        return;
      }

      let nextUrl = existing.url;
      if (req.body?.url !== undefined) {
        const validation = normalizeAndValidateUrl(String(req.body.url));
        if (!validation.valid) {
          res.status(400).json({ error: validation.error });
          return;
        }
        nextUrl = validation.url;
      }

      const duplicate = db
        .prepare('SELECT id FROM websites WHERE LOWER(url) = LOWER(?) AND id != ?')
        .get(nextUrl, id) as { id: number } | undefined;
      if (duplicate) {
        res.status(409).json({ error: 'Another website with this URL already exists.' });
        return;
      }

      const enabled = req.body?.enabled !== undefined ? (req.body.enabled ? 1 : 0) : existing.enabled;
      const ts = nowIso();

      db.prepare(
        `UPDATE websites
         SET name = ?, url = ?, enabled = ?, updated_at = ?
         WHERE id = ?`
      ).run(name, nextUrl, enabled, ts, id);

      const updated = db.prepare('SELECT * FROM websites WHERE id = ?').get(id) as unknown as WebsiteRow;
      res.json({ website: mapWebsite(updated) });
    } catch (err) {
      console.error('PUT /api/websites/:id error:', err);
      res.status(500).json({ error: 'Failed to update website.' });
    }
  });

  app.delete('/api/websites/:id', (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid website ID.' });
        return;
      }

      const existing = db.prepare('SELECT id FROM websites WHERE id = ?').get(id) as { id: number } | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Website not found.' });
        return;
      }

      db.prepare('DELETE FROM websites WHERE id = ?').run(id);
      writeLatestReportFile();
      res.json({ deleted: true, id });
    } catch (err) {
      console.error('DELETE /api/websites/:id error:', err);
      res.status(500).json({ error: 'Failed to delete website.' });
    }
  });

  app.post('/api/check/:id', async (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid website ID.' });
        return;
      }

      const website = db.prepare('SELECT * FROM websites WHERE id = ?').get(id) as unknown as WebsiteRow | undefined;
      if (!website) {
        res.status(404).json({ error: 'Website not found.' });
        return;
      }

      const settings = ensureSettings();
      const result = await performSingleWebsiteCheck(website, settings.timeout_seconds);
      writeLatestReportFile();
      const updatedWebsite = db.prepare('SELECT * FROM websites WHERE id = ?').get(id) as unknown as WebsiteRow;

      res.json({
        check: result,
        website: mapWebsite(updatedWebsite),
      });
    } catch (err) {
      console.error('POST /api/check/:id error:', err);
      res.status(500).json({ error: 'Failed to execute website health check.' });
    }
  });

  app.post('/api/check-all', async (_req: Request, res: Response) => {
    try {
      const summary = await checkAllEnabledWebsites(false);
      res.json(summary);
    } catch (err) {
      console.error('POST /api/check-all error:', err);
      res.status(500).json({ error: 'Failed to check all websites.' });
    }
  });

  app.get('/api/history', (req: Request, res: Response) => {
    try {
      const websiteIdParam = req.query.website_id ? Number(req.query.website_id) : null;
      const statusParam = req.query.status ? String(req.query.status).toUpperCase() : null;
      const limitParam = Math.min(500, Math.max(1, Number(req.query.limit || 200)));

      const conditions: string[] = [];
      const params: (string | number)[] = [];

      if (websiteIdParam && Number.isInteger(websiteIdParam)) {
        conditions.push('website_id = ?');
        params.push(websiteIdParam);
      }
      if (statusParam === 'UP' || statusParam === 'DOWN') {
        conditions.push('health_status = ?');
        params.push(statusParam);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const sql = `SELECT * FROM health_checks ${whereClause} ORDER BY checked_at DESC, id DESC LIMIT ?`;
      params.push(limitParam);

      const history = db.prepare(sql).all(...params) as unknown as HealthCheckRow[];
      res.json({ history });
    } catch (err) {
      console.error('GET /api/history error:', err);
      res.status(500).json({ error: 'Failed to load monitoring history.' });
    }
  });

  app.get('/api/reports/download', (req: Request, res: Response) => {
    try {
      const websiteId = req.query.website_id ? Number(req.query.website_id) : undefined;
      const csv = generateCsvContent(websiteId && Number.isInteger(websiteId) ? websiteId : undefined);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const filename = websiteId
        ? `website_${websiteId}_health_report_${stamp}.csv`
        : `website_health_report_${stamp}.csv`;

      fs.writeFileSync(path.join(REPORTS_DIR, filename), csv, 'utf8');

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(csv);
    } catch (err) {
      console.error('GET /api/reports/download error:', err);
      res.status(500).json({ error: 'Failed to generate CSV report.' });
    }
  });

  app.post('/api/monitoring/start', (req: Request, res: Response) => {
    try {
      const current = ensureSettings();
      const intervalMinutes = req.body?.interval_minutes
        ? Math.min(1440, Math.max(1, Number(req.body.interval_minutes)))
        : current.interval_minutes;
      const timeoutSeconds = req.body?.timeout_seconds
        ? Math.min(60, Math.max(1, Number(req.body.timeout_seconds)))
        : current.timeout_seconds;

      const ts = nowIso();
      db.prepare(
        `UPDATE monitoring_settings
         SET is_running = 1, interval_minutes = ?, timeout_seconds = ?, updated_at = ?
         WHERE id = 1`
      ).run(intervalMinutes, timeoutSeconds, ts);

      reconfigureScheduler();
      const updated = ensureSettings();
      res.json({
        monitoring: {
          is_running: Boolean(updated.is_running),
          interval_minutes: updated.interval_minutes,
          timeout_seconds: updated.timeout_seconds,
          last_run_at: updated.last_run_at,
          is_checking_now: isCheckingAll,
        },
      });
    } catch (err) {
      console.error('POST /api/monitoring/start error:', err);
      res.status(500).json({ error: 'Failed to start monitoring scheduler.' });
    }
  });

  app.post('/api/monitoring/stop', (_req: Request, res: Response) => {
    try {
      const ts = nowIso();
      db.prepare('UPDATE monitoring_settings SET is_running = 0, updated_at = ? WHERE id = 1').run(ts);
      reconfigureScheduler();
      const updated = ensureSettings();
      res.json({
        monitoring: {
          is_running: Boolean(updated.is_running),
          interval_minutes: updated.interval_minutes,
          timeout_seconds: updated.timeout_seconds,
          last_run_at: updated.last_run_at,
          is_checking_now: isCheckingAll,
        },
      });
    } catch (err) {
      console.error('POST /api/monitoring/stop error:', err);
      res.status(500).json({ error: 'Failed to stop monitoring scheduler.' });
    }
  });

  app.put('/api/monitoring/settings', (req: Request, res: Response) => {
    try {
      const current = ensureSettings();
      const intervalMinutes = req.body?.interval_minutes
        ? Math.min(1440, Math.max(1, Number(req.body.interval_minutes)))
        : current.interval_minutes;
      const timeoutSeconds = req.body?.timeout_seconds
        ? Math.min(60, Math.max(1, Number(req.body.timeout_seconds)))
        : current.timeout_seconds;

      const ts = nowIso();
      db.prepare(
        `UPDATE monitoring_settings
         SET interval_minutes = ?, timeout_seconds = ?, updated_at = ?
         WHERE id = 1`
      ).run(intervalMinutes, timeoutSeconds, ts);

      reconfigureScheduler();
      const updated = ensureSettings();
      res.json({
        monitoring: {
          is_running: Boolean(updated.is_running),
          interval_minutes: updated.interval_minutes,
          timeout_seconds: updated.timeout_seconds,
          last_run_at: updated.last_run_at,
          is_checking_now: isCheckingAll,
        },
      });
    } catch (err) {
      console.error('PUT /api/monitoring/settings error:', err);
      res.status(500).json({ error: 'Failed to update monitoring settings.' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Automated Website Health Checker running on http://0.0.0.0:${PORT}`);
    reconfigureScheduler();
    // Run initial baseline check if no checks exist yet so SQLite has real initial telemetry
    const checkCount = db.prepare('SELECT COUNT(*) AS count FROM health_checks').get() as { count: number };
    if (checkCount.count === 0) {
      void checkAllEnabledWebsites(false);
    }
  });
}

createServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
