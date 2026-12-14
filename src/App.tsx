import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  Globe,
  History,
  LayoutDashboard,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  XCircle,
} from 'lucide-react';
import { MonitoringCharts } from './components/MonitoringCharts';
import { WebsiteModal } from './components/WebsiteModal';
import { DashboardPayload, HealthCheckRecord, Website } from './types';

type ActiveSection = 'overview' | 'websites' | 'history' | 'reports';
type StatusFilter = 'ALL' | 'UP' | 'DOWN' | 'PENDING';

function formatTimestamp(iso: string | null): string {
  if (!iso) return 'Never checked';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function StatusIndicator({ status }: { status: 'UP' | 'DOWN' | 'PENDING' }) {
  if (status === 'UP') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
        UP
      </span>
    );
  }
  if (status === 'DOWN') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700">
        <XCircle className="w-4 h-4 text-red-600 shrink-0" />
        DOWN
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500">
      <Clock className="w-4 h-4 text-slate-400 shrink-0" />
      PENDING
    </span>
  );
}

export default function App() {
  const [activeSection, setActiveSection] = useState<ActiveSection>('overview');
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [historyRows, setHistoryRows] = useState<HealthCheckRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [checkingAll, setCheckingAll] = useState(false);
  const [checkingSiteId, setCheckingSiteId] = useState<number | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [historyWebsiteFilter, setHistoryWebsiteFilter] = useState<string>('ALL');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<string>('ALL');

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingWebsite, setEditingWebsite] = useState<Website | null>(null);

  // Scheduler settings form
  const [intervalMinutes, setIntervalMinutes] = useState<number>(5);
  const [timeoutSeconds, setTimeoutSeconds] = useState<number>(10);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsMessage, setSettingsMessage] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    try {
      const res = await fetch('/api/dashboard');
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'Failed to load dashboard');
      }
      const data: DashboardPayload = await res.json();
      setDashboard(data);
      setIntervalMinutes(data.monitoring.interval_minutes);
      setTimeoutSeconds(data.monitoring.timeout_seconds);
      setErrorBanner(null);
    } catch (err: unknown) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to reach monitoring server.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      const params = new URLSearchParams({ limit: '250' });
      if (historyWebsiteFilter !== 'ALL') {
        params.set('website_id', historyWebsiteFilter);
      }
      if (historyStatusFilter !== 'ALL') {
        params.set('status', historyStatusFilter);
      }
      const res = await fetch(`/api/history?${params.toString()}`);
      if (!res.ok) return;
      const data = await res.json();
      setHistoryRows(data.history || []);
    } catch {
      // Keep previous history on transient fetch failure
    }
  }, [historyWebsiteFilter, historyStatusFilter]);

  useEffect(() => {
    void loadDashboard();
    const timer = setInterval(() => {
      void loadDashboard();
    }, 15000);
    return () => clearInterval(timer);
  }, [loadDashboard]);

  useEffect(() => {
    if (activeSection === 'history') {
      void loadHistory();
    }
  }, [activeSection, loadHistory]);

  const handleSaveWebsite = async (payload: {
    name: string;
    url: string;
    enabled: boolean;
    check_now: boolean;
  }) => {
    const endpoint = editingWebsite ? `/api/websites/${editingWebsite.id}` : '/api/websites';
    const method = editingWebsite ? 'PUT' : 'POST';
    const res = await fetch(endpoint, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(body.error || 'Failed to save website.');
    }
    await loadDashboard();
  };

  const handleToggleEnabled = async (site: Website) => {
    try {
      const res = await fetch(`/api/websites/${site.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !site.enabled }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'Failed to update monitoring toggle');
      }
      await loadDashboard();
    } catch (err: unknown) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to toggle website.');
    }
  };

  const handleDeleteWebsite = async (site: Website) => {
    try {
      const res = await fetch(`/api/websites/${site.id}`, { method: 'DELETE' });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'Failed to delete website');
      }
      await loadDashboard();
      if (activeSection === 'history') {
        await loadHistory();
      }
    } catch (err: unknown) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to delete website.');
    }
  };

  const handleCheckSingle = async (siteId: number) => {
    setCheckingSiteId(siteId);
    try {
      const res = await fetch(`/api/check/${siteId}`, { method: 'POST' });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'Health check failed');
      }
      await loadDashboard();
      if (activeSection === 'history') {
        await loadHistory();
      }
    } catch (err: unknown) {
      setErrorBanner(err instanceof Error ? err.message : 'Health check failed.');
    } finally {
      setCheckingSiteId(null);
    }
  };

  const handleCheckAll = async () => {
    setCheckingAll(true);
    try {
      const res = await fetch('/api/check-all', { method: 'POST' });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'Failed to check all websites');
      }
      await loadDashboard();
      if (activeSection === 'history') {
        await loadHistory();
      }
    } catch (err: unknown) {
      setErrorBanner(err instanceof Error ? err.message : 'Bulk health check failed.');
    } finally {
      setCheckingAll(false);
    }
  };

  const handleToggleMonitoring = async () => {
    if (!dashboard) return;
    const isRunning = dashboard.monitoring.is_running;
    const endpoint = isRunning ? '/api/monitoring/stop' : '/api/monitoring/start';
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ interval_minutes: intervalMinutes, timeout_seconds: timeoutSeconds }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'Failed to toggle scheduler');
      }
      await loadDashboard();
      setSettingsMessage(isRunning ? 'Background monitoring stopped.' : 'Background monitoring started.');
    } catch (err: unknown) {
      setErrorBanner(err instanceof Error ? err.message : 'Scheduler update failed.');
    }
  };

  const handleSaveSchedulerSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setSettingsMessage(null);
    try {
      const res = await fetch('/api/monitoring/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          interval_minutes: intervalMinutes,
          timeout_seconds: timeoutSeconds,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'Failed to save settings');
      }
      await loadDashboard();
      setSettingsMessage('Scheduler settings saved to SQLite.');
    } catch (err: unknown) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleDownloadReport = (websiteId?: number) => {
    const url = websiteId ? `/api/reports/download?website_id=${websiteId}` : '/api/reports/download';
    const link = document.createElement('a');
    link.href = url;
    link.download = '';
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const filteredWebsites = useMemo(() => {
    const list = dashboard?.websites ?? [];
    const q = searchQuery.trim().toLowerCase();
    return list.filter((w) => {
      const matchesStatus = statusFilter === 'ALL' || w.current_status === statusFilter;
      const matchesQuery =
        !q || w.name.toLowerCase().includes(q) || w.url.toLowerCase().includes(q);
      return matchesStatus && matchesQuery;
    });
  }, [dashboard?.websites, searchQuery, statusFilter]);

  const summary = dashboard?.summary ?? {
    total_websites: 0,
    enabled_websites: 0,
    websites_up: 0,
    websites_down: 0,
    websites_pending: 0,
    average_response_time_ms: 0,
    overall_availability_pct: 0,
  };

  const sectionLabel: Record<ActiveSection, string> = {
    overview: 'Monitoring Overview',
    websites: 'Website Management',
    history: 'Check History & Logs',
    reports: 'Reports & Automation',
  };

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Sidebar Navigation (240px Dark Navy) */}
      <aside className="w-60 shrink-0 bg-slate-900 text-slate-100 flex flex-col border-r border-slate-800">
        <div className="h-16 px-5 flex items-center border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <Activity className="w-5 h-5 text-blue-400 shrink-0" />
            <span className="text-sm font-bold tracking-tight text-white whitespace-nowrap">
              HealthChecker
            </span>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1" aria-label="Primary Navigation">
          <button
            type="button"
            onClick={() => setActiveSection('overview')}
            className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
              activeSection === 'overview'
                ? 'bg-blue-600 text-white'
                : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <LayoutDashboard className="w-4 h-4 shrink-0" />
            Overview
          </button>

          <button
            type="button"
            onClick={() => setActiveSection('websites')}
            className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
              activeSection === 'websites'
                ? 'bg-blue-600 text-white'
                : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <Globe className="w-4 h-4 shrink-0" />
            Websites
          </button>

          <button
            type="button"
            onClick={() => setActiveSection('history')}
            className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
              activeSection === 'history'
                ? 'bg-blue-600 text-white'
                : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <History className="w-4 h-4 shrink-0" />
            Check History
          </button>

          <button
            type="button"
            onClick={() => setActiveSection('reports')}
            className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
              activeSection === 'reports'
                ? 'bg-blue-600 text-white'
                : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <Settings className="w-4 h-4 shrink-0" />
            Reports & Scheduler
          </button>
        </nav>

        <div className="p-4 border-t border-slate-800 space-y-2.5">
          <div className="text-xs text-slate-400">
            Scheduler · {dashboard?.monitoring.is_running ? 'Active' : 'Stopped'}
          </div>
          <div className="text-xs font-mono text-slate-300 tabular-nums">
            Every {dashboard?.monitoring.interval_minutes ?? 5} min
          </div>
          <button
            type="button"
            onClick={handleToggleMonitoring}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-md bg-slate-800 text-slate-100 hover:bg-slate-700 border border-slate-700 transition-colors whitespace-nowrap"
          >
            {dashboard?.monitoring.is_running ? (
              <>
                <Pause className="w-3.5 h-3.5" />
                Stop Monitoring
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" />
                Start Monitoring
              </>
            )}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Breadcrumb on left, primary actions on right */}
        <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-6 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span>Automated Website Health Checker</span>
              <span aria-hidden="true">/</span>
              <span className="text-slate-900 font-medium">{sectionLabel[activeSection]}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => handleDownloadReport()}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download CSV
            </button>
            <button
              type="button"
              onClick={handleCheckAll}
              disabled={checkingAll}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingAll ? 'animate-spin' : ''}`} />
              {checkingAll ? 'Checking All...' : 'Check All Websites'}
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-[1400px] w-full mx-auto space-y-6">
          {errorBanner && (
            <div className="flex items-center justify-between gap-4 px-4 py-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-800">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                <span>{errorBanner}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorBanner(null)}
                className="font-semibold hover:underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-24 bg-white border border-slate-200 rounded-lg animate-pulse" />
              ))}
            </div>
          ) : null}

          {!loading && activeSection === 'overview' && (
            <>
              {/* A. Overview KPI Cards */}
              <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                <div className="bg-white border border-slate-200 rounded-lg p-4">
                  <div className="text-xs font-medium text-slate-500">Total Websites</div>
                  <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                    {summary.total_websites}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 tabular-nums">
                    {summary.enabled_websites} active targets
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-lg p-4">
                  <div className="text-xs font-medium text-slate-500">Websites UP</div>
                  <div className="mt-2 text-2xl font-bold text-emerald-700 tabular-nums">
                    {summary.websites_up}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">HTTP 200–399 healthy</div>
                </div>

                <div className="bg-white border border-slate-200 rounded-lg p-4">
                  <div className="text-xs font-medium text-slate-500">Websites DOWN</div>
                  <div className="mt-2 text-2xl font-bold text-red-700 tabular-nums">
                    {summary.websites_down}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">Errors, timeouts, 4xx/5xx</div>
                </div>

                <div className="bg-white border border-slate-200 rounded-lg p-4">
                  <div className="text-xs font-medium text-slate-500">Avg Response Time</div>
                  <div className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
                    {summary.average_response_time_ms} ms
                  </div>
                  <div className="mt-1 text-xs text-slate-500">Across checked targets</div>
                </div>

                <div className="bg-white border border-slate-200 rounded-lg p-4">
                  <div className="text-xs font-medium text-slate-500">Overall Availability</div>
                  <div className="mt-2 text-2xl font-bold text-blue-700 font-mono tabular-nums">
                    {summary.overall_availability_pct}%
                  </div>
                  <div className="mt-1 text-xs text-slate-500">Current operational ratio</div>
                </div>
              </section>

              {/* B. Website Monitoring Table */}
              <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">Website Monitoring</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Real-time endpoint availability, HTTP codes, and response latency
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search name or URL..."
                        className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>

                    <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                      {(['ALL', 'UP', 'DOWN'] as StatusFilter[]).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setStatusFilter(st)}
                          className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                            statusFilter === st
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {st === 'ALL' ? 'All' : st}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setEditingWebsite(null);
                        setModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Website
                    </button>
                  </div>
                </div>

                {filteredWebsites.length === 0 ? (
                  <div className="p-10 text-center">
                    <p className="text-sm font-medium text-slate-700">No matching websites found</p>
                    <p className="text-xs text-slate-500 mt-1">
                      Add a target URL or adjust your search filter to inspect monitoring results.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingWebsite(null);
                        setModalOpen(true);
                      }}
                      className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Website
                    </button>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                          <th className="py-2.5 px-4">Website Name</th>
                          <th className="py-2.5 px-4">Website URL</th>
                          <th className="py-2.5 px-4">Current Status</th>
                          <th className="py-2.5 px-4 text-right">HTTP Code</th>
                          <th className="py-2.5 px-4 text-right">Response Time</th>
                          <th className="py-2.5 px-4">Last Checked</th>
                          <th className="py-2.5 px-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 text-sm">
                        {filteredWebsites.map((site) => (
                          <tr key={site.id} className="hover:bg-slate-50 transition-colors">
                            <td className="py-3 px-4">
                              <div className="font-medium text-slate-900">{site.name}</div>
                              {!site.enabled && (
                                <div className="text-xs text-slate-400">Monitoring paused</div>
                              )}
                            </td>
                            <td className="py-3 px-4 font-mono text-xs text-slate-600 max-w-xs truncate">
                              <a
                                href={site.url}
                                target="_blank"
                                rel="noreferrer"
                                className="hover:text-blue-600 hover:underline"
                              >
                                {site.url}
                              </a>
                            </td>
                            <td className="py-3 px-4">
                              <StatusIndicator status={site.current_status} />
                              {site.last_error && (
                                <div className="text-xs text-red-600 mt-0.5 max-w-[220px] truncate" title={site.last_error}>
                                  {site.last_error}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                              {site.last_status_code ?? '—'}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                              {site.last_response_time_ms !== null ? `${site.last_response_time_ms} ms` : '—'}
                            </td>
                            <td className="py-3 px-4 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                              {formatTimestamp(site.last_checked_at)}
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleCheckSingle(site.id)}
                                  disabled={checkingSiteId === site.id}
                                  className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded transition-colors disabled:opacity-50"
                                  title="Check website now"
                                >
                                  {checkingSiteId === site.id ? 'Checking...' : 'Check'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleToggleEnabled(site)}
                                  className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded transition-colors"
                                  title={site.enabled ? 'Disable monitoring' : 'Enable monitoring'}
                                >
                                  {site.enabled ? 'Disable' : 'Enable'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingWebsite(site);
                                    setModalOpen(true);
                                  }}
                                  className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100 transition-colors"
                                  aria-label={`Edit ${site.name}`}
                                  title="Edit website"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteWebsite(site)}
                                  className="p-1.5 text-slate-500 hover:text-red-600 rounded hover:bg-red-50 transition-colors"
                                  aria-label={`Delete ${site.name}`}
                                  title="Delete website"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* C. Monitoring Graphs */}
              <MonitoringCharts
                websites={dashboard?.websites ?? []}
                historySeries={dashboard?.history_series ?? []}
              />

              {/* D. Recent Activity */}
              <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">Recent Activity</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Latest website checks, failure alerts, and recovery events
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveSection('history')}
                    className="text-xs font-semibold text-blue-600 hover:underline"
                  >
                    View Full History
                  </button>
                </div>

                {(!dashboard?.recent_activity || dashboard.recent_activity.length === 0) ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No activity recorded yet. Click "Check All Websites" to run initial checks.
                  </div>
                ) : (
                  <ul className="divide-y divide-slate-200">
                    {dashboard.recent_activity.slice(0, 10).map((ev) => (
                      <li key={ev.id} className="px-5 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-sm">
                        <div className="flex items-center gap-3 min-w-0">
                          <StatusIndicator status={ev.health_status} />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-xs text-slate-900 font-medium truncate">
                              <span>{ev.website_name}</span>
                              {ev.event_type === 'FAILURE' && (
                                <span className="text-red-700 font-semibold">· Failure detected</span>
                              )}
                              {ev.event_type === 'RECOVERY' && (
                                <span className="text-emerald-700 font-semibold">· Recovered</span>
                              )}
                            </div>
                            <div className="text-xs text-slate-500 font-mono truncate">
                              {ev.website_url}
                              {ev.error_message ? ` · ${ev.error_message}` : ''}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 text-xs text-slate-500 font-mono tabular-nums shrink-0">
                          <span>HTTP {ev.http_status_code ?? 'N/A'}</span>
                          <span aria-hidden="true">·</span>
                          <span>{ev.response_time_ms} ms</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatTimestamp(ev.checked_at)}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          )}

          {!loading && activeSection === 'websites' && (
            <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">Configured Websites</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Add, edit, enable/disable, or delete endpoints tracked by the health engine
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingWebsite(null);
                    setModalOpen(true);
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Website
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-2.5 px-4">Name</th>
                      <th className="py-2.5 px-4">URL</th>
                      <th className="py-2.5 px-4">Monitoring</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4 text-right">HTTP</th>
                      <th className="py-2.5 px-4 text-right">Latency</th>
                      <th className="py-2.5 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm">
                    {(dashboard?.websites ?? []).map((site) => (
                      <tr key={site.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-medium text-slate-900">{site.name}</td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-600">{site.url}</td>
                        <td className="py-3 px-4 text-xs">
                          <button
                            type="button"
                            onClick={() => handleToggleEnabled(site)}
                            className={`px-2.5 py-1 rounded font-medium ${
                              site.enabled
                                ? 'bg-blue-50 text-blue-700 hover:bg-blue-100'
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            {site.enabled ? 'Enabled' : 'Disabled'}
                          </button>
                        </td>
                        <td className="py-3 px-4">
                          <StatusIndicator status={site.current_status} />
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                          {site.last_status_code ?? '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                          {site.last_response_time_ms !== null ? `${site.last_response_time_ms} ms` : '—'}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleCheckSingle(site.id)}
                              disabled={checkingSiteId === site.id}
                              className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded"
                            >
                              {checkingSiteId === site.id ? 'Checking...' : 'Check Now'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadReport(site.id)}
                              className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded"
                            >
                              CSV
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingWebsite(site);
                                setModalOpen(true);
                              }}
                              className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100"
                              aria-label={`Edit ${site.name}`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteWebsite(site)}
                              className="p-1.5 text-slate-500 hover:text-red-600 rounded hover:bg-red-50"
                              aria-label={`Delete ${site.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {!loading && activeSection === 'history' && (
            <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">SQLite Monitoring History</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Persistent check logs with HTTP status codes, response times, and error messages
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <select
                    value={historyWebsiteFilter}
                    onChange={(e) => setHistoryWebsiteFilter(e.target.value)}
                    className="px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                    aria-label="Filter history by website"
                  >
                    <option value="ALL">All Websites</option>
                    {(dashboard?.websites ?? []).map((w) => (
                      <option key={w.id} value={String(w.id)}>
                        {w.name}
                      </option>
                    ))}
                  </select>

                  <select
                    value={historyStatusFilter}
                    onChange={(e) => setHistoryStatusFilter(e.target.value)}
                    className="px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                    aria-label="Filter history by status"
                  >
                    <option value="ALL">All Statuses</option>
                    <option value="UP">UP Only</option>
                    <option value="DOWN">DOWN Only</option>
                  </select>

                  <button
                    type="button"
                    onClick={() => loadHistory()}
                    className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                  >
                    Refresh
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-2.5 px-4">Timestamp</th>
                      <th className="py-2.5 px-4">Website</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4 text-right">HTTP Code</th>
                      <th className="py-2.5 px-4 text-right">Response Time</th>
                      <th className="py-2.5 px-4">Error Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm">
                    {historyRows.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-10 text-center text-xs text-slate-500">
                          No history entries match the selected filters.
                        </td>
                      </tr>
                    ) : (
                      historyRows.map((row) => (
                        <tr key={row.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 text-xs text-slate-600 font-mono tabular-nums whitespace-nowrap">
                            {formatTimestamp(row.checked_at)}
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="text-xs font-semibold text-slate-900">{row.website_name}</div>
                            <div className="text-xs font-mono text-slate-500">{row.website_url}</div>
                          </td>
                          <td className="py-2.5 px-4">
                            <StatusIndicator status={row.health_status} />
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums">
                            {row.http_status_code ?? '—'}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums">
                            {row.response_time_ms} ms
                          </td>
                          <td className="py-2.5 px-4 text-xs text-red-600">
                            {row.error_message || '—'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {!loading && activeSection === 'reports' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">Automated Monitoring Scheduler</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Configure background check frequency and HTTP request timeout stored in SQLite
                  </p>
                </div>

                {settingsMessage && (
                  <div className="p-3 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md">
                    {settingsMessage}
                  </div>
                )}

                <form onSubmit={handleSaveSchedulerSettings} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="interval-minutes" className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Monitoring Interval (minutes)
                      </label>
                      <input
                        id="interval-minutes"
                        type="number"
                        min={1}
                        max={1440}
                        value={intervalMinutes}
                        onChange={(e) => setIntervalMinutes(Math.max(1, Number(e.target.value) || 5))}
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                      />
                    </div>

                    <div>
                      <label htmlFor="timeout-seconds" className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Request Timeout (seconds)
                      </label>
                      <input
                        id="timeout-seconds"
                        type="number"
                        min={1}
                        max={60}
                        value={timeoutSeconds}
                        onChange={(e) => setTimeoutSeconds(Math.max(1, Number(e.target.value) || 10))}
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                      />
                    </div>
                  </div>

                  <div className="text-xs text-slate-600 space-y-1 pt-1">
                    <div>
                      Scheduler State: <strong className="text-slate-900">{dashboard?.monitoring.is_running ? 'Running' : 'Stopped'}</strong>
                    </div>
                    <div>
                      Last Automated Run:{' '}
                      <span className="font-mono tabular-nums">
                        {formatTimestamp(dashboard?.monitoring.last_run_at ?? null)}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 pt-2">
                    <button
                      type="submit"
                      disabled={savingSettings}
                      className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-60"
                    >
                      {savingSettings ? 'Saving...' : 'Save Configuration'}
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleMonitoring}
                      className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                    >
                      {dashboard?.monitoring.is_running ? 'Stop Scheduler' : 'Start Scheduler'}
                    </button>
                  </div>
                </form>
              </section>

              <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">Health Report Downloads</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Export complete monitoring history, HTTP status codes, response times, and timestamps as CSV
                  </p>
                </div>

                <div className="p-4 bg-slate-50 border border-slate-200 rounded-md flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">Full Consolidated Report</div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      Includes all websites and full SQLite check history
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDownloadReport()}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download Full CSV
                  </button>
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-slate-700 mb-2">Website-Wise CSV Reports</h3>
                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-md max-h-60 overflow-y-auto">
                    {(dashboard?.websites ?? []).map((site) => (
                      <div key={site.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">{site.name}</div>
                          <div className="font-mono text-slate-500 truncate">{site.url}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDownloadReport(site.id)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded whitespace-nowrap shrink-0"
                        >
                          <Download className="w-3 h-3" />
                          CSV
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            </div>
          )}
        </main>
      </div>

      <WebsiteModal
        isOpen={modalOpen}
        editingWebsite={editingWebsite}
        onClose={() => setModalOpen(false)}
        onSubmit={handleSaveWebsite}
      />
    </div>
  );
}
