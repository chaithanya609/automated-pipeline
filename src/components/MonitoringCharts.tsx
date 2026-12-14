import { useEffect, useRef } from 'react';
import {
  Chart,
  BarController,
  BarElement,
  LineController,
  LineElement,
  PointElement,
  DoughnutController,
  ArcElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend,
  Filler,
  ChartConfiguration,
} from 'chart.js';
import { HealthCheckRecord, Website } from '../types';

Chart.register(
  BarController,
  BarElement,
  LineController,
  LineElement,
  PointElement,
  DoughnutController,
  ArcElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend,
  Filler
);

interface MonitoringChartsProps {
  websites: Website[];
  historySeries: HealthCheckRecord[];
}

function useChart(
  canvasRef: React.RefObject<HTMLCanvasElement | null>,
  buildConfig: () => ChartConfiguration | null,
  deps: unknown[]
) {
  const chartInstance = useRef<Chart | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (chartInstance.current) {
      chartInstance.current.destroy();
      chartInstance.current = null;
    }
    const config = buildConfig();
    if (!config) return;
    chartInstance.current = new Chart(canvas, config);

    return () => {
      if (chartInstance.current) {
        chartInstance.current.destroy();
        chartInstance.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

export function MonitoringCharts({ websites, historySeries }: MonitoringChartsProps) {
  const availabilityCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const responseTimeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const upDownCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const historyCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // 1. Website Availability (%) per site computed from SQLite history
  useChart(
    availabilityCanvasRef,
    () => {
      if (websites.length === 0) return null;
      const labels = websites.map((w) => (w.name.length > 18 ? `${w.name.slice(0, 16)}…` : w.name));
      const values = websites.map((w) => {
        const siteChecks = historySeries.filter((h) => h.website_id === w.id);
        if (siteChecks.length === 0) {
          return w.current_status === 'UP' ? 100 : 0;
        }
        const upCount = siteChecks.filter((h) => h.health_status === 'UP').length;
        return Number(((upCount / siteChecks.length) * 100).toFixed(1));
      });
      const colors = values.map((v) => (v >= 90 ? '#16a34a' : v >= 50 ? '#d97706' : '#dc2626'));

      return {
        type: 'bar',
        data: {
          labels,
          datasets: [
            {
              label: 'Availability (%)',
              data: values,
              backgroundColor: colors,
              borderRadius: 4,
              maxBarThickness: 36,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: (ctx) => `${ctx.parsed.y}% availability`,
              },
            },
          },
          scales: {
            y: {
              min: 0,
              max: 100,
              ticks: {
                callback: (val) => `${val}%`,
                color: '#64748b',
                font: { size: 11 },
              },
              grid: { color: '#f1f5f9' },
            },
            x: {
              ticks: { color: '#475569', font: { size: 11 } },
              grid: { display: false },
            },
          },
        },
      };
    },
    [websites, historySeries]
  );

  // 2. Latest Response Time (ms) per website
  useChart(
    responseTimeCanvasRef,
    () => {
      const checkedSites = websites.filter((w) => w.last_response_time_ms !== null);
      if (checkedSites.length === 0) return null;
      const labels = checkedSites.map((w) => (w.name.length > 18 ? `${w.name.slice(0, 16)}…` : w.name));
      const values = checkedSites.map((w) => w.last_response_time_ms ?? 0);

      return {
        type: 'bar',
        data: {
          labels,
          datasets: [
            {
              label: 'Response Time (ms)',
              data: values,
              backgroundColor: '#2563eb',
              borderRadius: 4,
              maxBarThickness: 36,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: (ctx) => `${ctx.parsed.y} ms`,
              },
            },
          },
          scales: {
            y: {
              beginAtZero: true,
              ticks: {
                callback: (val) => `${val} ms`,
                color: '#64748b',
                font: { size: 11 },
              },
              grid: { color: '#f1f5f9' },
            },
            x: {
              ticks: { color: '#475569', font: { size: 11 } },
              grid: { display: false },
            },
          },
        },
      };
    },
    [websites]
  );

  // 3. UP vs DOWN Statistics Doughnut
  useChart(
    upDownCanvasRef,
    () => {
      const upCount = websites.filter((w) => w.current_status === 'UP').length;
      const downCount = websites.filter((w) => w.current_status === 'DOWN').length;
      const pendingCount = websites.filter((w) => w.current_status === 'PENDING').length;
      if (upCount + downCount + pendingCount === 0) return null;

      return {
        type: 'doughnut',
        data: {
          labels: ['UP', 'DOWN', 'Pending'],
          datasets: [
            {
              data: [upCount, downCount, pendingCount],
              backgroundColor: ['#16a34a', '#dc2626', '#94a3b8'],
              borderColor: '#ffffff',
              borderWidth: 2,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: false,
          cutout: '64%',
          plugins: {
            legend: {
              position: 'bottom',
              labels: {
                color: '#334155',
                boxWidth: 12,
                padding: 16,
                font: { size: 12 },
              },
            },
          },
        },
      };
    },
    [websites]
  );

  // 4. Monitoring History Graph (Response time across recent checks)
  useChart(
    historyCanvasRef,
    () => {
      if (historySeries.length === 0) return null;
      const recent = historySeries.slice(-30);
      const labels = recent.map((r) => {
        const d = new Date(r.checked_at);
        return `${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
      });

      return {
        type: 'line',
        data: {
          labels,
          datasets: [
            {
              label: 'Response Time (ms)',
              data: recent.map((r) => r.response_time_ms),
              borderColor: '#0f172a',
              backgroundColor: 'rgba(37, 99, 235, 0.08)',
              pointBackgroundColor: recent.map((r) => (r.health_status === 'UP' ? '#16a34a' : '#dc2626')),
              pointBorderColor: '#ffffff',
              pointBorderWidth: 1.5,
              pointRadius: 4,
              tension: 0.2,
              fill: true,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                title: (items) => {
                  const idx = items[0]?.dataIndex ?? 0;
                  return recent[idx]?.website_name || '';
                },
                label: (ctx) => {
                  const idx = ctx.dataIndex;
                  const row = recent[idx];
                  return `${row.health_status} · ${row.response_time_ms} ms (HTTP ${row.http_status_code ?? 'N/A'})`;
                },
              },
            },
          },
          scales: {
            y: {
              beginAtZero: true,
              ticks: {
                callback: (val) => `${val} ms`,
                color: '#64748b',
                font: { size: 11 },
              },
              grid: { color: '#f1f5f9' },
            },
            x: {
              ticks: {
                maxRotation: 0,
                autoSkip: true,
                maxTicksLimit: 6,
                color: '#64748b',
                font: { size: 11 },
              },
              grid: { display: false },
            },
          },
        },
      };
    },
    [historySeries]
  );

  const hasData = websites.length > 0;
  const hasHistory = historySeries.length > 0;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="mb-4">
          <h3 className="text-sm font-semibold text-slate-900">Website Availability</h3>
          <p className="text-xs text-slate-500 mt-0.5">Historical uptime percentage per monitored target</p>
        </div>
        <div className="h-56 relative">
          {hasData ? (
            <canvas ref={availabilityCanvasRef} />
          ) : (
            <div className="h-full flex items-center justify-center text-xs text-slate-400">
              Add websites and run checks to populate availability metrics.
            </div>
          )}
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="mb-4">
          <h3 className="text-sm font-semibold text-slate-900">Current Response Time</h3>
          <p className="text-xs text-slate-500 mt-0.5">Latest HTTP GET latency in milliseconds</p>
        </div>
        <div className="h-56 relative">
          {websites.some((w) => w.last_response_time_ms !== null) ? (
            <canvas ref={responseTimeCanvasRef} />
          ) : (
            <div className="h-full flex items-center justify-center text-xs text-slate-400">
              Run a health check to record response times.
            </div>
          )}
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="mb-4">
          <h3 className="text-sm font-semibold text-slate-900">UP vs DOWN Distribution</h3>
          <p className="text-xs text-slate-500 mt-0.5">Current operational status across configured endpoints</p>
        </div>
        <div className="h-56 relative">
          {hasData ? (
            <canvas ref={upDownCanvasRef} />
          ) : (
            <div className="h-full flex items-center justify-center text-xs text-slate-400">
              No configured websites yet.
            </div>
          )}
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="mb-4">
          <h3 className="text-sm font-semibold text-slate-900">Monitoring History</h3>
          <p className="text-xs text-slate-500 mt-0.5">Recent check latency timeline with UP (green) / DOWN (red) markers</p>
        </div>
        <div className="h-56 relative">
          {hasHistory ? (
            <canvas ref={historyCanvasRef} />
          ) : (
            <div className="h-full flex items-center justify-center text-xs text-slate-400">
              Monitoring history will appear after checks are recorded.
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
