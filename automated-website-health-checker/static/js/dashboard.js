let dashboardState = null;
let charts = {
  availability: null,
  responseTime: null,
  upDown: null,
  history: null,
};
let websiteModalInstance = null;

function formatDateTime(iso) {
  if (!iso) return "Never checked";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text == null ? "" : String(text);
  return div.innerHTML;
}

function renderStatusHtml(status) {
  if (status === "UP") {
    return '<span class="status-up"><i class="bi bi-check-circle-fill me-1"></i>UP</span>';
  }
  if (status === "DOWN") {
    return '<span class="status-down"><i class="bi bi-x-circle-fill me-1"></i>DOWN</span>';
  }
  return '<span class="status-pending"><i class="bi bi-clock me-1"></i>PENDING</span>';
}

function showBanner(message) {
  const el = document.getElementById("alertBanner");
  if (!message) {
    el.classList.add("d-none");
    el.textContent = "";
    return;
  }
  el.textContent = message;
  el.classList.remove("d-none");
}

async function fetchDashboard() {
  try {
    const res = await fetch("/api/dashboard");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load dashboard");
    dashboardState = data;
    showBanner(null);
    renderDashboard();
  } catch (err) {
    showBanner(err.message);
  }
}

function renderDashboard() {
  if (!dashboardState) return;
  const { summary, websites, recent_activity, history_series, monitoring } = dashboardState;

  document.getElementById("kpiTotal").textContent = summary.total_websites;
  document.getElementById("kpiEnabled").textContent = `${summary.enabled_websites} active targets`;
  document.getElementById("kpiUp").textContent = summary.websites_up;
  document.getElementById("kpiDown").textContent = summary.websites_down;
  document.getElementById("kpiAvgLatency").textContent = `${summary.average_response_time_ms} ms`;
  document.getElementById("kpiAvailability").textContent = `${summary.overall_availability_pct}%`;

  const running = Boolean(monitoring.is_running);
  document.getElementById("sidebarSchedulerLabel").textContent = `Scheduler · ${running ? "Active" : "Stopped"}`;
  document.getElementById("sidebarIntervalLabel").textContent = `Every ${monitoring.interval_minutes} min`;
  document.getElementById("sidebarToggleSchedulerBtn").textContent = running ? "Stop Monitoring" : "Start Monitoring";
  document.getElementById("toggleSchedulerBtn").textContent = running ? "Stop Scheduler" : "Start Scheduler";
  document.getElementById("schedulerStateText").textContent = running ? "Running" : "Stopped";
  document.getElementById("schedulerLastRunText").textContent = formatDateTime(monitoring.last_run_at);
  document.getElementById("intervalInput").value = monitoring.interval_minutes;
  document.getElementById("timeoutInput").value = monitoring.timeout_seconds;

  renderWebsiteTables(websites);
  renderRecentActivity(recent_activity);
  renderCharts(websites, history_series);
  renderReportWebsiteList(websites);
  populateHistoryWebsiteFilter(websites);
}

function renderWebsiteTables(websites) {
  const query = (document.getElementById("searchWebsiteInput").value || "").trim().toLowerCase();
  const statusFilter = document.getElementById("statusFilterSelect").value;

  const filtered = websites.filter((w) => {
    const matchStatus = statusFilter === "ALL" || w.current_status === statusFilter;
    const matchText = !query || w.name.toLowerCase().includes(query) || w.url.toLowerCase().includes(query);
    return matchStatus && matchText;
  });

  const tbody = document.getElementById("monitoringTableBody");
  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="text-center py-4 text-muted">No matching websites configured.</td></tr>';
  } else {
    tbody.innerHTML = filtered
      .map(
        (site) => `
      <tr>
        <td class="fw-medium">
          ${escapeHtml(site.name)}
          ${site.enabled ? "" : '<div class="text-muted" style="font-size:11px">Monitoring paused</div>'}
        </td>
        <td class="font-mono"><a href="${escapeHtml(site.url)}" target="_blank" rel="noreferrer">${escapeHtml(site.url)}</a></td>
        <td>
          ${renderStatusHtml(site.current_status)}
          ${site.last_error ? `<div class="text-danger" style="font-size:11px">${escapeHtml(site.last_error)}</div>` : ""}
        </td>
        <td class="text-end font-mono">${site.last_status_code ?? "—"}</td>
        <td class="text-end font-mono">${site.last_response_time_ms !== null ? `${site.last_response_time_ms} ms` : "—"}</td>
        <td class="font-mono text-muted">${escapeHtml(formatDateTime(site.last_checked_at))}</td>
        <td class="text-end text-nowrap">
          <button class="btn btn-sm btn-outline-primary py-0 px-2 me-1" onclick="checkSingleSite(${site.id})">Check</button>
          <button class="btn btn-sm btn-outline-secondary py-0 px-2 me-1" onclick="toggleSiteEnabled(${site.id}, ${!site.enabled})">${site.enabled ? "Disable" : "Enable"}</button>
          <button class="btn btn-sm btn-outline-dark py-0 px-2 me-1" onclick="openEditModal(${site.id})">Edit</button>
          <button class="btn btn-sm btn-outline-danger py-0 px-2" onclick="deleteSite(${site.id})">Delete</button>
        </td>
      </tr>
    `
      )
      .join("");
  }

  const manageBody = document.getElementById("websitesManageBody");
  manageBody.innerHTML = websites
    .map(
      (site) => `
    <tr>
      <td class="fw-medium">${escapeHtml(site.name)}</td>
      <td class="font-mono">${escapeHtml(site.url)}</td>
      <td>
        <button class="btn btn-sm ${site.enabled ? "btn-outline-primary" : "btn-outline-secondary"} py-0 px-2" onclick="toggleSiteEnabled(${site.id}, ${!site.enabled})">
          ${site.enabled ? "Enabled" : "Disabled"}
        </button>
      </td>
      <td>${renderStatusHtml(site.current_status)}</td>
      <td class="text-end font-mono">${site.last_status_code ?? "—"}</td>
      <td class="text-end font-mono">${site.last_response_time_ms !== null ? `${site.last_response_time_ms} ms` : "—"}</td>
      <td class="text-end text-nowrap">
        <button class="btn btn-sm btn-outline-primary py-0 px-2 me-1" onclick="checkSingleSite(${site.id})">Check Now</button>
        <a class="btn btn-sm btn-outline-secondary py-0 px-2 me-1" href="/api/reports/download?website_id=${site.id}">CSV</a>
        <button class="btn btn-sm btn-outline-dark py-0 px-2 me-1" onclick="openEditModal(${site.id})">Edit</button>
        <button class="btn btn-sm btn-outline-danger py-0 px-2" onclick="deleteSite(${site.id})">Delete</button>
      </td>
    </tr>
  `
    )
    .join("");
}

function renderRecentActivity(events) {
  const list = document.getElementById("recentActivityList");
  if (!events || events.length === 0) {
    list.innerHTML = '<li class="list-group-item text-center text-muted py-4">No checks recorded yet.</li>';
    return;
  }
  list.innerHTML = events
    .slice(0, 10)
    .map((ev) => {
      const tag =
        ev.event_type === "FAILURE"
          ? '<span class="text-danger fw-semibold ms-1">· Failure detected</span>'
          : ev.event_type === "RECOVERY"
          ? '<span class="text-success fw-semibold ms-1">· Recovered</span>'
          : "";
      return `
      <li class="list-group-item d-flex flex-wrap justify-content-between align-items-center gap-2">
        <div>
          ${renderStatusHtml(ev.health_status)}
          <strong class="ms-2">${escapeHtml(ev.website_name)}</strong>${tag}
          <div class="text-muted font-mono">${escapeHtml(ev.website_url)}${ev.error_message ? ` · ${escapeHtml(ev.error_message)}` : ""}</div>
        </div>
        <div class="font-mono text-muted">
          HTTP ${ev.http_status_code ?? "N/A"} · ${ev.response_time_ms} ms · ${escapeHtml(formatDateTime(ev.checked_at))}
        </div>
      </li>
    `;
    })
    .join("");
}

function renderCharts(websites, historySeries) {
  Object.values(charts).forEach((c) => c && c.destroy());

  const labels = websites.map((w) => w.name);
  const availData = websites.map((w) => {
    const checks = historySeries.filter((h) => h.website_id === w.id);
    if (!checks.length) return w.current_status === "UP" ? 100 : 0;
    const ups = checks.filter((h) => h.health_status === "UP").length;
    return Number(((ups / checks.length) * 100).toFixed(1));
  });

  charts.availability = new Chart(document.getElementById("availabilityChart"), {
    type: "bar",
    data: {
      labels,
      datasets: [
        {
          label: "Availability (%)",
          data: availData,
          backgroundColor: availData.map((v) => (v >= 90 ? "#16a34a" : v >= 50 ? "#d97706" : "#dc2626")),
          borderRadius: 4,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: { legend: { display: false } },
      scales: { y: { min: 0, max: 100 } },
    },
  });

  charts.responseTime = new Chart(document.getElementById("responseTimeChart"), {
    type: "bar",
    data: {
      labels,
      datasets: [
        {
          label: "Response Time (ms)",
          data: websites.map((w) => w.last_response_time_ms || 0),
          backgroundColor: "#2563eb",
          borderRadius: 4,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: { legend: { display: false } },
      scales: { y: { beginAtZero: true } },
    },
  });

  const upCount = websites.filter((w) => w.current_status === "UP").length;
  const downCount = websites.filter((w) => w.current_status === "DOWN").length;
  const pendingCount = websites.filter((w) => w.current_status === "PENDING").length;

  charts.upDown = new Chart(document.getElementById("upDownChart"), {
    type: "doughnut",
    data: {
      labels: ["UP", "DOWN", "Pending"],
      datasets: [
        {
          data: [upCount, downCount, pendingCount],
          backgroundColor: ["#16a34a", "#dc2626", "#94a3b8"],
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: { legend: { position: "bottom" } },
    },
  });

  const recent = historySeries.slice(-25);
  charts.history = new Chart(document.getElementById("historyChart"), {
    type: "line",
    data: {
      labels: recent.map((r) => new Date(r.checked_at).toLocaleTimeString()),
      datasets: [
        {
          label: "Response Time (ms)",
          data: recent.map((r) => r.response_time_ms),
          borderColor: "#0f172a",
          backgroundColor: "rgba(37, 99, 235, 0.1)",
          pointBackgroundColor: recent.map((r) => (r.health_status === "UP" ? "#16a34a" : "#dc2626")),
          fill: true,
          tension: 0.2,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: { legend: { display: false } },
      scales: { y: { beginAtZero: true } },
    },
  });
}

function renderReportWebsiteList(websites) {
  const el = document.getElementById("reportPerWebsiteList");
  el.innerHTML = websites
    .map(
      (w) => `
    <li class="list-group-item d-flex justify-content-between align-items-center">
      <div>
        <div class="fw-medium">${escapeHtml(w.name)}</div>
        <div class="font-mono text-muted">${escapeHtml(w.url)}</div>
      </div>
      <a class="btn btn-sm btn-outline-primary py-0 px-2" href="/api/reports/download?website_id=${w.id}">CSV</a>
    </li>
  `
    )
    .join("");
}

function populateHistoryWebsiteFilter(websites) {
  const select = document.getElementById("historyWebsiteSelect");
  const current = select.value;
  select.innerHTML = '<option value="">All Websites</option>';
  websites.forEach((w) => {
    const opt = document.createElement("option");
    opt.value = String(w.id);
    opt.textContent = w.name;
    select.appendChild(opt);
  });
  select.value = current;
}

async function fetchHistory() {
  const wid = document.getElementById("historyWebsiteSelect").value;
  const st = document.getElementById("historyStatusSelect").value;
  const params = new URLSearchParams({ limit: "250" });
  if (wid) params.set("website_id", wid);
  if (st) params.set("status", st);
  const res = await fetch(`/api/history?${params.toString()}`);
  const data = await res.json();
  const tbody = document.getElementById("historyTableBody");
  const rows = data.history || [];
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="text-center py-4 text-muted">No history entries found.</td></tr>';
    return;
  }
  tbody.innerHTML = rows
    .map(
      (r) => `
    <tr>
      <td class="font-mono text-muted">${escapeHtml(formatDateTime(r.checked_at))}</td>
      <td><strong>${escapeHtml(r.website_name)}</strong><div class="font-mono text-muted">${escapeHtml(r.website_url)}</div></td>
      <td>${renderStatusHtml(r.health_status)}</td>
      <td class="text-end font-mono">${r.http_status_code ?? "—"}</td>
      <td class="text-end font-mono">${r.response_time_ms} ms</td>
      <td class="text-danger">${escapeHtml(r.error_message || "—")}</td>
    </tr>
  `
    )
    .join("");
}

window.checkSingleSite = async (id) => {
  await fetch(`/api/check/${id}`, { method: "POST" });
  await fetchDashboard();
};

window.toggleSiteEnabled = async (id, enabled) => {
  await fetch(`/api/websites/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
  await fetchDashboard();
};

window.deleteSite = async (id) => {
  await fetch(`/api/websites/${id}`, { method: "DELETE" });
  await fetchDashboard();
};

window.openEditModal = (id) => {
  const site = (dashboardState?.websites || []).find((w) => w.id === id);
  if (!site) return;
  document.getElementById("websiteModalTitle").textContent = "Edit Website";
  document.getElementById("websiteIdInput").value = site.id;
  document.getElementById("websiteNameInput").value = site.name;
  document.getElementById("websiteUrlInput").value = site.url;
  document.getElementById("websiteEnabledInput").checked = site.enabled;
  document.getElementById("modalError").classList.add("d-none");
  websiteModalInstance.show();
};

function openAddModal() {
  document.getElementById("websiteModalTitle").textContent = "Add Website";
  document.getElementById("websiteIdInput").value = "";
  document.getElementById("websiteNameInput").value = "";
  document.getElementById("websiteUrlInput").value = "";
  document.getElementById("websiteEnabledInput").checked = true;
  document.getElementById("modalError").classList.add("d-none");
  websiteModalInstance.show();
}

async function toggleScheduler() {
  const running = dashboardState?.monitoring?.is_running;
  const endpoint = running ? "/api/monitoring/stop" : "/api/monitoring/start";
  await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  await fetchDashboard();
}

document.addEventListener("DOMContentLoaded", () => {
  websiteModalInstance = new bootstrap.Modal(document.getElementById("websiteModal"));

  const sectionTitles = {
    overview: "Monitoring Overview",
    websites: "Website Management",
    history: "Check History & Logs",
    reports: "Reports & Automation",
  };

  document.querySelectorAll("#sidebarNav .nav-link-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#sidebarNav .nav-link-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const target = btn.dataset.section;
      document.querySelectorAll(".dashboard-section").forEach((sec) => sec.classList.add("d-none"));
      document.getElementById(`section-${target}`).classList.remove("d-none");
      document.getElementById("topbarSectionTitle").textContent = sectionTitles[target];
      if (target === "history") fetchHistory();
    });
  });

  document.getElementById("openAddModalBtn").addEventListener("click", openAddModal);
  document.getElementById("openAddModalBtn2").addEventListener("click", openAddModal);

  document.getElementById("websiteForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = document.getElementById("websiteIdInput").value;
    const payload = {
      name: document.getElementById("websiteNameInput").value.trim(),
      url: document.getElementById("websiteUrlInput").value.trim(),
      enabled: document.getElementById("websiteEnabledInput").checked,
    };
    const res = await fetch(id ? `/api/websites/${id}` : "/api/websites", {
      method: id ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await res.json();
    if (!res.ok) {
      const errBox = document.getElementById("modalError");
      errBox.textContent = body.error || "Failed to save website.";
      errBox.classList.remove("d-none");
      return;
    }
    websiteModalInstance.hide();
    await fetchDashboard();
  });

  document.getElementById("checkAllBtn").addEventListener("click", async () => {
    const btn = document.getElementById("checkAllBtn");
    btn.disabled = true;
    await fetch("/api/check-all", { method: "POST" });
    await fetchDashboard();
    btn.disabled = false;
  });

  document.getElementById("searchWebsiteInput").addEventListener("input", () => renderDashboard());
  document.getElementById("statusFilterSelect").addEventListener("change", () => renderDashboard());
  document.getElementById("refreshHistoryBtn").addEventListener("click", fetchHistory);
  document.getElementById("historyWebsiteSelect").addEventListener("change", fetchHistory);
  document.getElementById("historyStatusSelect").addEventListener("change", fetchHistory);
  document.getElementById("sidebarToggleSchedulerBtn").addEventListener("click", toggleScheduler);
  document.getElementById("toggleSchedulerBtn").addEventListener("click", toggleScheduler);

  document.getElementById("schedulerForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const interval_minutes = Number(document.getElementById("intervalInput").value);
    const timeout_seconds = Number(document.getElementById("timeoutInput").value);
    await fetch("/api/monitoring/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ interval_minutes, timeout_seconds }),
    });
    const alertBox = document.getElementById("settingsAlert");
    alertBox.textContent = "Scheduler settings saved.";
    alertBox.classList.remove("d-none");
    await fetchDashboard();
  });

  fetchDashboard();
  setInterval(fetchDashboard, 15000);
});
