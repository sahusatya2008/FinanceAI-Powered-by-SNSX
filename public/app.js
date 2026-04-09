const state = {
  authMode: "login",
  dashboard: null,
  notifications: [],
  notificationPermission: "default",
  pollTimer: null,
  pushSubscriptionActive: false,
  pushSyncInFlight: false,
  serviceWorkerRegistration: null,
  user: null,
  webPushPublicKey: "",
};

const refs = {
  loginForm: document.querySelector("#login-form"),
  registerForm: document.querySelector("#register-form"),
  marketingView: document.querySelector("#marketing-view"),
  appView: document.querySelector("#app-view"),
  userHeader: document.querySelector("#user-header"),
  headerName: document.querySelector("#header-name"),
  notificationStatus: document.querySelector("#notification-status"),
  notificationPermissionButton: document.querySelector("#notification-permission-button"),
  authStatus: document.querySelector("#auth-status"),
  greeting: document.querySelector("#greeting"),
  briefingIntro: document.querySelector("#briefing-intro"),
  nextBestAction: document.querySelector("#next-best-action"),
  summaryGrid: document.querySelector("#summary-grid"),
  missingList: document.querySelector("#missing-list"),
  recommendations: document.querySelector("#recommendations"),
  forecastChart: document.querySelector("#forecast-chart"),
  commandBoard: document.querySelector("#command-board"),
  predictionBoard: document.querySelector("#prediction-board"),
  behaviorList: document.querySelector("#behavior-list"),
  loanStrategy: document.querySelector("#loan-strategy"),
  networthBoard: document.querySelector("#networth-board"),
  investmentBoard: document.querySelector("#investment-board"),
  recurringBoard: document.querySelector("#recurring-board"),
  calendarBoard: document.querySelector("#calendar-board"),
  familyBoard: document.querySelector("#family-board"),
  goalBoard: document.querySelector("#goal-board"),
  modelBoard: document.querySelector("#model-board"),
  documentsBoard: document.querySelector("#documents-board"),
  trainingBoard: document.querySelector("#training-board"),
  reconciliationBoard: document.querySelector("#reconciliation-board"),
  anomalyBoard: document.querySelector("#anomaly-board"),
  notificationBoard: document.querySelector("#notification-board"),
  notificationSettingsForm: document.querySelector("#notification-settings-form"),
  notificationSettingsStatus: document.querySelector("#notification-settings-status"),
  plannerOutput: document.querySelector("#planner-output"),
  chatFeed: document.querySelector("#chat-feed"),
  earningsTable: document.querySelector("#earnings-table"),
  expensesTable: document.querySelector("#expenses-table"),
  loansTable: document.querySelector("#loans-table"),
  transactionsTable: document.querySelector("#transactions-table"),
  familyTable: document.querySelector("#family-table"),
  assetsTable: document.querySelector("#assets-table"),
  recurringTable: document.querySelector("#recurring-table"),
  documentsTable: document.querySelector("#documents-table"),
  plansTable: document.querySelector("#plans-table"),
  documentSelect: document.querySelector("#document-select"),
  profileForm: document.querySelector("#profile-form"),
  familyForm: document.querySelector("#family-form"),
  earningsForm: document.querySelector("#earnings-form"),
  expensesForm: document.querySelector("#expenses-form"),
  loansForm: document.querySelector("#loans-form"),
  assetsForm: document.querySelector("#assets-form"),
  recurringForm: document.querySelector("#recurring-form"),
  transactionsForm: document.querySelector("#transactions-form"),
  purchaseForm: document.querySelector("#purchase-form"),
  statementImportForm: document.querySelector("#statement-import-form"),
  receiptImportForm: document.querySelector("#receipt-import-form"),
  aiForm: document.querySelector("#ai-form"),
  documentQuestionForm: document.querySelector("#document-question-form"),
  runAutomationButton: document.querySelector("#run-automation"),
  trainModelButton: document.querySelector("#train-model-button"),
  markNotificationsReadButton: document.querySelector("#mark-notifications-read"),
  sendTestNotificationButton: document.querySelector("#send-test-notification"),
  logoutButton: document.querySelector("#logout-button"),
  toast: document.querySelector("#toast"),
};

const NOTIFICATION_LIMIT = 120;

const escapeHtml = (value) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const formatMoney = (value, currency = "INR") =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(Number(value || 0));

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...options,
  });

  const text = await response.text();
  const data = text ? JSON.parse(text) : {};

  if (!response.ok) {
    throw new Error(data.error || "Request failed.");
  }

  return data;
}

async function apiFormData(path, formData) {
  const response = await fetch(path, {
    method: "POST",
    credentials: "include",
    body: formData,
  });

  const text = await response.text();
  const data = text ? JSON.parse(text) : {};

  if (!response.ok) {
    throw new Error(data.error || "Upload failed.");
  }

  return data;
}

function showToast(message, isError = false) {
  if (!refs.toast) return;
  refs.toast.textContent = message;
  refs.toast.classList.remove("hidden");
  refs.toast.style.background = isError ? "rgba(158, 42, 22, 0.96)" : "rgba(17, 36, 51, 0.96)";
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => refs.toast.classList.add("hidden"), 2800);
}

function bindIfPresent(element, eventName, handler) {
  if (element) {
    element.addEventListener(eventName, handler);
  }
}

function resetForm(form) {
  if (form && typeof form.reset === "function") {
    form.reset();
  }
}

function setValueIfPresent(element, value) {
  if (element) {
    element.value = value;
  }
}

function setCheckedIfPresent(element, checked) {
  if (element) {
    element.checked = Boolean(checked);
  }
}

function setTextIfPresent(element, value) {
  if (element) {
    element.textContent = value;
  }
}

function setHiddenState(element, hidden) {
  if (element) {
    element.classList.toggle("hidden", hidden);
  }
}

function normalizeNotification(item) {
  return {
    id: item.id || `${item.kind || "system"}-${item.key || crypto.randomUUID?.() || Date.now()}`,
    key: item.key || "",
    title: item.title || "SNS FinanceAI",
    body: item.body || "",
    kind: item.kind || "system",
    level: item.level || "stable",
    read: Boolean(item.read),
    createdAt: item.createdAt || new Date().toISOString(),
    delivery: item.delivery || {},
  };
}

function loadNotifications(userId, notifications = null) {
  if (!userId || !Array.isArray(notifications)) {
    state.notifications = [];
    return;
  }

  state.notifications = notifications.map((item) => normalizeNotification(item)).slice(0, NOTIFICATION_LIMIT);
}

function saveNotifications() {
  // Notifications are persisted server-side.
}

function updateNotificationStatus() {
  const permission = typeof Notification === "undefined" ? "unsupported" : Notification.permission;
  state.notificationPermission = permission;
  const unreadCount = state.notifications.filter((item) => !item.read).length;
  const pushEnabled = Boolean(state.user?.notificationSettings?.channels?.push);

  if (refs.notificationStatus) {
    const permissionLabel = permission === "granted"
      ? pushEnabled
        ? state.pushSubscriptionActive
          ? "Background alerts on"
          : "Push ready"
        : "Alerts permission granted"
      : permission === "denied"
        ? "Device alerts blocked"
        : permission === "unsupported"
          ? "Device alerts unavailable"
          : "Notifications off";
    refs.notificationStatus.textContent = unreadCount ? `${permissionLabel} • ${unreadCount} new` : permissionLabel;
  }

  if (refs.notificationPermissionButton) {
    refs.notificationPermissionButton.disabled = permission === "denied" || permission === "unsupported";
    refs.notificationPermissionButton.textContent = permission === "granted"
      ? "Alerts enabled"
      : permission === "denied"
        ? "Alerts blocked"
        : permission === "unsupported"
          ? "Alerts unavailable"
        : "Enable alerts";
  }
}

function sendDeviceNotification(notification) {
  if (state.pushSubscriptionActive) return;
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;

  try {
    new Notification(notification.title, {
      body: notification.body,
      tag: notification.key || notification.id,
    });
  } catch {
    // Ignore notification delivery failures in unsupported environments.
  }
}

function renderNotificationBoard() {
  if (!refs.notificationBoard) return;

  if (state.user?.notificationSettings?.channels?.inApp === false) {
    refs.notificationBoard.innerHTML = `<div class="empty-state">In-app notification center is disabled in your settings.</div>`;
    updateNotificationStatus();
    return;
  }

  if (!state.notifications.length) {
    refs.notificationBoard.innerHTML = `<div class="empty-state">No alerts or reminders yet.</div>`;
    updateNotificationStatus();
    return;
  }

  refs.notificationBoard.innerHTML = state.notifications
    .slice(0, 12)
    .map((item) => {
      const deliveryStatus = ["push", "email", "sms"]
        .map((channel) => {
          const status = item.delivery?.[channel]?.status;
          if (!status || status === "pending") return "";
          return `${channel.toUpperCase()}: ${status.replaceAll("_", " ")}`;
        })
        .filter(Boolean)
        .join(" • ");

      return `
      <div class="insight-card ${item.read ? "" : "notification-unread"}">
        <span class="risk-badge ${escapeHtml(item.level)}">${escapeHtml(item.kind)}</span>
        <strong>${escapeHtml(item.title)}</strong>
        <p>${escapeHtml(item.body)}</p>
        ${deliveryStatus ? `<small class="notification-meta">${escapeHtml(deliveryStatus)}</small>` : ""}
        <small>${escapeHtml(new Date(item.createdAt).toLocaleString())}</small>
      </div>
    `;
    })
    .join("");

  updateNotificationStatus();
}

function renderNotificationSettings(user) {
  if (!refs.notificationSettingsForm || !user?.notificationSettings) return;

  const settings = user.notificationSettings;
  const form = refs.notificationSettingsForm;

  setCheckedIfPresent(form.elements.namedItem("enabled"), settings.enabled);
  setCheckedIfPresent(form.elements.namedItem("inApp"), settings.channels?.inApp);
  setCheckedIfPresent(form.elements.namedItem("push"), settings.channels?.push);
  setCheckedIfPresent(form.elements.namedItem("email"), settings.channels?.email);
  setCheckedIfPresent(form.elements.namedItem("sms"), settings.channels?.sms);
  setCheckedIfPresent(form.elements.namedItem("reminders"), settings.eventTypes?.reminders);
  setCheckedIfPresent(form.elements.namedItem("alerts"), settings.eventTypes?.alerts);
  setCheckedIfPresent(form.elements.namedItem("messages"), settings.eventTypes?.messages);
  setCheckedIfPresent(form.elements.namedItem("system"), settings.eventTypes?.system);
  setValueIfPresent(form.elements.namedItem("contactEmail"), settings.contact?.email || user.email || "");
  setValueIfPresent(form.elements.namedItem("contactPhone"), settings.contact?.phone || "");
  setCheckedIfPresent(form.elements.namedItem("quietHoursEnabled"), settings.quietHours?.enabled);
  setValueIfPresent(form.elements.namedItem("quietHoursStart"), settings.quietHours?.start || "22:00");
  setValueIfPresent(form.elements.namedItem("quietHoursEnd"), settings.quietHours?.end || "07:00");

  if (refs.notificationSettingsStatus) {
    const pushState = state.pushSubscriptionActive
      ? "Background browser push is connected on this device."
      : settings.channels?.push
        ? "Enable alerts to finish browser push on this device."
        : "Browser push is disabled in your settings.";
    refs.notificationSettingsStatus.textContent = `${pushState} Email and SMS send live when provider credentials are configured, otherwise messages are logged locally.`;
  }
}

function pushNotification(input, options = {}) {
  if (!state.user?.id) return null;

  const incoming = normalizeNotification(input);
  const existing = incoming.key
    ? state.notifications.find((item) => item.key === incoming.key)
    : null;

  let notification = incoming;
  if (existing) {
    existing.title = incoming.title;
    existing.body = incoming.body;
    existing.level = incoming.level;
    existing.kind = incoming.kind;
    existing.read = false;
    existing.createdAt = incoming.createdAt;
    notification = existing;
  } else {
    state.notifications.unshift(notification);
    state.notifications = state.notifications.slice(0, NOTIFICATION_LIMIT);
  }

  saveNotifications();
  renderNotificationBoard();

  if (!options.silent) {
    sendDeviceNotification(notification);
  }

  return notification;
}

async function markAllNotificationsRead() {
  if (!state.user?.id) return;
  const response = await api("/api/notifications/read-all", {
    method: "POST",
    body: JSON.stringify({}),
  });
  renderDashboard(response);
}

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replaceAll("-", "+").replaceAll("_", "/");
  const raw = window.atob(base64);
  return Uint8Array.from([...raw].map((char) => char.charCodeAt(0)));
}

async function ensureServiceWorkerRegistration() {
  if (!("serviceWorker" in navigator)) return null;
  if (state.serviceWorkerRegistration) return state.serviceWorkerRegistration;
  state.serviceWorkerRegistration = await navigator.serviceWorker.register("/sw.js");
  return state.serviceWorkerRegistration;
}

async function getWebPushPublicKey() {
  if (state.webPushPublicKey) return state.webPushPublicKey;
  const response = await api("/api/notifications/public-key");
  state.webPushPublicKey = response.publicKey;
  return state.webPushPublicKey;
}

async function refreshPushSubscriptionState() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    state.pushSubscriptionActive = false;
    updateNotificationStatus();
    return null;
  }

  try {
    const registration = await ensureServiceWorkerRegistration();
    const subscription = await registration.pushManager.getSubscription();
    state.pushSubscriptionActive = Boolean(subscription);
    updateNotificationStatus();
    return subscription;
  } catch {
    state.pushSubscriptionActive = false;
    updateNotificationStatus();
    return null;
  }
}

async function syncPushSubscription() {
  if (!state.user?.id || !("serviceWorker" in navigator) || !("PushManager" in window)) {
    state.pushSubscriptionActive = false;
    updateNotificationStatus();
    return null;
  }

  const pushEnabled = Boolean(state.user.notificationSettings?.channels?.push);
  const registration = await ensureServiceWorkerRegistration();
  const existing = await registration.pushManager.getSubscription();

  if (!pushEnabled) {
    if (existing) {
      state.pushSyncInFlight = true;
      try {
        const response = await api("/api/notifications/unsubscribe", {
          method: "POST",
          body: JSON.stringify({ endpoint: existing.endpoint }),
        });
        await existing.unsubscribe().catch(() => {});
        state.pushSubscriptionActive = false;
        renderDashboard(response);
      } finally {
        state.pushSyncInFlight = false;
      }
    } else {
      state.pushSubscriptionActive = false;
      updateNotificationStatus();
    }
    return null;
  }

  if (typeof Notification === "undefined" || Notification.permission !== "granted") {
    state.pushSubscriptionActive = Boolean(existing);
    updateNotificationStatus();
    return existing;
  }

  const subscription = existing || await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(await getWebPushPublicKey()),
  });

  state.pushSyncInFlight = true;
  try {
    const response = await api("/api/notifications/subscribe", {
      method: "POST",
      body: JSON.stringify({ subscription: subscription.toJSON() }),
    });
    state.pushSubscriptionActive = true;
    renderDashboard(response);
  } finally {
    state.pushSyncInFlight = false;
  }

  return subscription;
}

async function requestDeviceNotificationPermission() {
  if (typeof Notification === "undefined") {
    showToast("Device notifications are not supported in this browser.", true);
    return;
  }

  try {
    const permission = await Notification.requestPermission();
    state.notificationPermission = permission;
    updateNotificationStatus();
    if (permission === "granted") {
      await syncPushSubscription().catch(() => {});
      showToast("Device notifications enabled.");
      return;
    }

    showToast(permission === "denied" ? "Device notifications were blocked." : "Notification permission was dismissed.", permission === "denied");
  } catch (error) {
    showToast(error.message || "Could not enable device notifications.", true);
  }
}

function ensureDashboardPolling() {
  if (state.pollTimer) {
    window.clearInterval(state.pollTimer);
  }

  if (!state.user?.id) {
    state.pollTimer = null;
    return;
  }

  state.pollTimer = window.setInterval(async () => {
    if (!state.user?.id) return;
    try {
      const payload = await api("/api/dashboard");
      renderDashboard(payload);
    } catch {
      // Ignore transient polling failures.
    }
  }, 120000);
}

function serializeForm(form) {
  const payload = {};
  const formData = new FormData(form);
  formData.forEach((value, key) => {
    payload[key] = value;
  });

  form.querySelectorAll('input[type="checkbox"]').forEach((checkbox) => {
    payload[checkbox.name] = checkbox.checked;
  });

  return payload;
}

function setAuthMode(mode) {
  state.authMode = mode;
  document.querySelectorAll(".auth-tab").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.mode === mode);
  });
  refs.loginForm?.classList.toggle("hidden", mode !== "login");
  refs.registerForm?.classList.toggle("hidden", mode !== "register");
}

function getOwners() {
  if (!state.dashboard?.analysis?.family?.members) {
    return [{ id: "primary", name: state.user?.name || "Primary account" }];
  }
  return state.dashboard.analysis.family.members;
}

function getOwnerLabel(ownerId) {
  const owners = getOwners();
  return owners.find((owner) => owner.id === (ownerId || "primary"))?.name || state.user?.name || "Primary account";
}

function populateOwnerSelects() {
  const owners = getOwners();
  document.querySelectorAll("[data-owner-select]").forEach((select) => {
    const includePrimary = select.getAttribute("include-primary") !== "false";
    const currentValue = select.value;
    const options = [];

    if (includePrimary) {
      options.push(`<option value="">${escapeHtml(state.user?.name || "Primary account")}</option>`);
    } else {
      options.push(`<option value="">Primary / household</option>`);
    }

    owners
      .filter((owner) => owner.id !== "primary")
      .forEach((owner) => {
        options.push(`<option value="${owner.id}">${escapeHtml(owner.name)}</option>`);
      });

    select.innerHTML = options.join("");
    if ([...select.options].some((option) => option.value === currentValue)) {
      select.value = currentValue;
    }
  });
}

function populateDocumentSelect() {
  if (!refs.documentSelect) return;
  const documents = state.dashboard?.records?.documents || [];
  refs.documentSelect.innerHTML = documents.length
    ? documents.map((doc) => `<option value="${doc.id}">${escapeHtml(doc.label)} (${escapeHtml(doc.documentType)})</option>`).join("")
    : `<option value="">No uploaded document yet</option>`;
}

function renderTable(container, columns, rows, bucket) {
  if (!container) return;
  if (!rows.length) {
    container.innerHTML = `<div class="empty-state">No ${escapeHtml(bucket)} recorded yet.</div>`;
    return;
  }

  const head = columns.map((column) => `<th>${column.label}</th>`).join("");
  const body = rows
    .map((row) => {
      const cells = columns
        .map((column) => {
          const value = typeof column.render === "function" ? column.render(row) : escapeHtml(row[column.key]);
          return `<td>${value ?? "-"}</td>`;
        })
        .join("");

      return `<tr>${cells}<td><button class="danger-button" type="button" data-delete="${bucket}" data-id="${row.id}">Delete</button></td></tr>`;
    })
    .join("");

  container.innerHTML = `
    <table>
      <thead>
        <tr>${head}<th>Action</th></tr>
      </thead>
      <tbody>${body}</tbody>
    </table>
  `;
}

function renderForecast(analysis) {
  if (!refs.forecastChart) return;
  const points = analysis.forecast.monthlySeries || [];
  if (!points.length) {
    refs.forecastChart.innerHTML = `<div class="empty-state">Add more records to train forecasting.</div>`;
    return;
  }

  const maxValue = Math.max(...points.map((entry) => Math.abs(entry.net)), 1);
  refs.forecastChart.innerHTML = points
    .slice(-6)
    .map((entry) => {
      const height = Math.max(18, Math.round((Math.abs(entry.net) / maxValue) * 126));
      const color = entry.net >= 0
        ? "linear-gradient(180deg, var(--teal), var(--leaf))"
        : "linear-gradient(180deg, var(--amber), var(--copper))";

      return `
        <div class="forecast-bar">
          <div class="forecast-bar-fill" style="height:${height}px;background:${color}"></div>
          <div class="forecast-bar-label">
            <strong>${escapeHtml(entry.month)}</strong><br />
            ${entry.formattedNet}
          </div>
        </div>
      `;
    })
    .join("");
}

function renderSummary(analysis) {
  if (!refs.summaryGrid) return;
  refs.summaryGrid.innerHTML = `
    <article class="summary-card">
      <strong>Monthly income</strong>
      <span>${analysis.metrics.formattedMonthlyIncome}</span>
      <p>Total tracked recurring inflow.</p>
    </article>
    <article class="summary-card">
      <strong>Monthly outflow</strong>
      <span>${analysis.metrics.formattedMonthlyExpenses}</span>
      <p>Expenses plus recurring bills.</p>
    </article>
    <article class="summary-card">
      <strong>Monthly debt</strong>
      <span>${analysis.metrics.formattedMonthlyDebt}</span>
      <p>Total current EMI pressure.</p>
    </article>
    <article class="summary-card">
      <strong>Reserve</strong>
      <span>${analysis.metrics.formattedReserve}</span>
      <p>Liquid cash available now.</p>
    </article>
    <article class="summary-card">
      <strong>Savings rate</strong>
      <span>${analysis.ratios.formattedSavingsRate}</span>
      <p>Share of monthly income left after core outflow.</p>
    </article>
    <article class="summary-card">
      <strong>Net worth</strong>
      <span>${analysis.netWorth.formattedNetWorth}</span>
      <p>Cash + investments + assets - liabilities.</p>
    </article>
    <article class="summary-card">
      <strong>Risk score</strong>
      <span>${analysis.metrics.riskScore}</span>
      <p><span class="risk-badge ${analysis.metrics.riskLevel.toLowerCase()}">${escapeHtml(analysis.metrics.riskLevel)}</span></p>
    </article>
    <article class="summary-card">
      <strong>Documents</strong>
      <span>${analysis.documents.count}</span>
      <p>Imported financial files available for Q&amp;A.</p>
    </article>
    <article class="summary-card">
      <strong>Statement cover</strong>
      <span>${analysis.reconciliation.formattedCoverageRatio}</span>
      <p>Matched expected flows against recent statements.</p>
    </article>
    <article class="summary-card">
      <strong>Anomalies</strong>
      <span>${analysis.anomalies.count}</span>
      <p>${analysis.anomalies.criticalCount} critical signal(s) currently flagged.</p>
    </article>
    <article class="summary-card">
      <strong>Prediction confidence</strong>
      <span>${analysis.prediction.confidence}%</span>
      <p>Local multi-factor forecast confidence.</p>
    </article>
  `;
}

function renderCommandBoard(analysis) {
  if (!refs.commandBoard) return;
  refs.commandBoard.innerHTML = `
    <div class="insight-card">
      <span class="capsule">${escapeHtml(analysis.management.headline)}</span>
      <p>${escapeHtml(analysis.management.explanation)}</p>
    </div>
    <div class="insight-card">
      <strong>System controls</strong>
      <div class="metric-list">
        ${analysis.management.controls.map((item) => `
          <div class="metric-row">
            <span>${escapeHtml(item.label)}</span>
            <strong>${escapeHtml(item.status)}</strong>
            <small>${escapeHtml(item.detail)}</small>
          </div>
        `).join("")}
      </div>
    </div>
    <div class="insight-card">
      <strong>Capital allocation</strong>
      <div class="metric-list">
        ${analysis.management.allocation.map((item) => `
          <div class="metric-row">
            <span>${escapeHtml(item.label)}</span>
            <strong>${item.formattedAmount}</strong>
            <small>${escapeHtml(item.note)}</small>
          </div>
        `).join("")}
      </div>
    </div>
    <div class="insight-card">
      <strong>Core ratios</strong>
      <div class="metric-list">
        <div class="metric-row">
          <span>Savings rate</span>
          <strong>${analysis.ratios.formattedSavingsRate}</strong>
          <small>Net monthly surplus as a share of income.</small>
        </div>
        <div class="metric-row">
          <span>Fixed-cost ratio</span>
          <strong>${analysis.ratios.formattedFixedCostRatio}</strong>
          <small>Essential spend plus EMI against monthly income.</small>
        </div>
        <div class="metric-row">
          <span>Automation coverage</span>
          <strong>${analysis.ratios.formattedAutomationCoverage}</strong>
          <small>Recurring bills already configured for automation.</small>
        </div>
      </div>
    </div>
    <div class="insight-card">
      <strong>Guardrails</strong>
      <ul>${analysis.management.guardrails.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
    </div>
  `;
}

function renderPredictionBoard(analysis) {
  if (!refs.predictionBoard) return;
  refs.predictionBoard.innerHTML = `
    <div class="insight-card">
      <strong>Prediction model</strong>
      <p>${escapeHtml(analysis.prediction.explanation)}</p>
      <div class="metric-list">
        <div class="metric-row">
          <span>Confidence</span>
          <strong>${analysis.prediction.confidence}%</strong>
          <small>${analysis.trainingStatus.observedMonths} observed month(s).</small>
        </div>
        <div class="metric-row">
          <span>Volatility</span>
          <strong>${analysis.prediction.formattedVolatility}</strong>
          <small>Typical monthly variation in net cash flow.</small>
        </div>
        <div class="metric-row">
          <span>Model error</span>
          <strong>${analysis.prediction.formattedMae}</strong>
          <small>Average backtested miss from the local model.</small>
        </div>
      </div>
    </div>
    <div class="insight-card">
      <strong>Next 3-month scenarios</strong>
      <ul>
        ${analysis.forecast.next.slice(0, 3).map((item) => `
          <li>${escapeHtml(item.month)}: base ${item.formattedBaseline}, downside ${item.formattedDownside}, upside ${item.formattedUpside}</li>
        `).join("")}
      </ul>
    </div>
    <div class="insight-card">
      <strong>Watchpoints</strong>
      <ul>${analysis.prediction.watchpoints.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
    </div>
  `;
}

function renderBehavior(analysis) {
  if (!refs.behaviorList) return;
  refs.behaviorList.innerHTML = `
    <div class="insight-card">
      <strong>Behavior alerts</strong>
      ${analysis.behaviors.alerts.length
        ? `<ul>${analysis.behaviors.alerts.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`
        : "<p>No active behavior alerts.</p>"}
    </div>
    <div class="insight-card">
      <strong>Top spend categories</strong>
      ${analysis.behaviors.topCategories.length
        ? `<ul>${analysis.behaviors.topCategories.map((item) => `<li>${escapeHtml(item.category)}: ${item.formattedTotal}</li>`).join("")}</ul>`
        : "<p>No spend pattern available yet.</p>"}
    </div>
  `;
}

function renderLoanStrategy(analysis) {
  if (!refs.loanStrategy) return;
  refs.loanStrategy.innerHTML = `
    <div class="insight-card">
      <strong>Debt strategy</strong>
      <p>${escapeHtml(analysis.loanInsights.strategy)}</p>
      <ul>${analysis.loanInsights.actions.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
    </div>
    <div class="insight-card">
      <strong>Loan priority</strong>
      ${analysis.loanInsights.rankedLoans.length
        ? `<ul>${analysis.loanInsights.rankedLoans.map((loan) => `<li>${escapeHtml(loan.lender)}: ${loan.formattedBalance} | ${loan.formattedMonthlyPayment}/month | ${loan.annualRate.toFixed(2)}%</li>`).join("")}</ul>`
        : "<p>No loans recorded.</p>"}
    </div>
  `;
}

function renderNetWorthBoard(analysis) {
  if (!refs.networthBoard) return;
  refs.networthBoard.innerHTML = `
    <div class="insight-card">
      <strong>Net worth</strong>
      <div class="metric-list">
        <div class="metric-row">
          <span>Current net worth</span>
          <strong>${analysis.netWorth.formattedNetWorth}</strong>
          <small>Full system balance-sheet result.</small>
        </div>
        <div class="metric-row">
          <span>Manual assets</span>
          <strong>${analysis.netWorth.formattedManualAssets}</strong>
          <small>Assets entered directly into the system.</small>
        </div>
        <div class="metric-row">
          <span>Investments</span>
          <strong>${analysis.investmentPlan.formattedCurrentValue}</strong>
          <small>Tracked investment capital and gains.</small>
        </div>
        <div class="metric-row">
          <span>Loan liabilities</span>
          <strong>${analysis.netWorth.formattedLoanLiabilities}</strong>
          <small>Outstanding balance across loans.</small>
        </div>
        <div class="metric-row">
          <span>Manual liabilities</span>
          <strong>${analysis.netWorth.formattedManualLiabilities}</strong>
          <small>Liabilities entered directly into the system.</small>
        </div>
      </div>
    </div>
  `;
}

function renderInvestmentBoard(analysis) {
  if (!refs.investmentBoard) return;
  refs.investmentBoard.innerHTML = `
    <div class="insight-card">
      <span class="capsule">${escapeHtml(analysis.investmentPlan.readiness)}</span>
      <p>${escapeHtml(analysis.investmentPlan.summary)}</p>
    </div>
    <div class="insight-card">
      <div class="metric-list">
        <div class="metric-row">
          <span>Current invested value</span>
          <strong>${analysis.investmentPlan.formattedCurrentValue}</strong>
          <small>Invested capital plus recorded gains.</small>
        </div>
        <div class="metric-row">
          <span>SIP capacity now</span>
          <strong>${analysis.investmentPlan.formattedRecommendedSip}</strong>
          <small>${escapeHtml(analysis.investmentPlan.stage)} allocation posture.</small>
        </div>
      </div>
      <ul>${analysis.investmentPlan.guidance.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
    </div>
  `;
}

function renderRecurringBoard(analysis) {
  if (!refs.recurringBoard) return;
  refs.recurringBoard.innerHTML = `
    <div class="insight-card">
      <strong>Recurring automation</strong>
      <div class="metric-list">
        <div class="metric-row">
          <span>Tracked bills</span>
          <strong>${analysis.recurring.count}</strong>
          <small>${analysis.recurring.autoCount} set to auto-record.</small>
        </div>
        <div class="metric-row">
          <span>Monthly bill load</span>
          <strong>${analysis.recurring.formattedMonthlyBillLoad}</strong>
          <small>${analysis.recurring.dueSoonCount} bill(s) due soon.</small>
        </div>
      </div>
    </div>
    <div class="insight-card">
      <strong>Due soon</strong>
      ${analysis.recurring.dueSoon.length
        ? `<ul>${analysis.recurring.dueSoon.map((bill) => `<li>${escapeHtml(bill.label)} on ${escapeHtml(bill.nextDueDate)} for ${formatMoney(bill.amount)}</li>`).join("")}</ul>`
        : "<p>No recurring bill due in the next 10 days.</p>"}
    </div>
  `;
}

function renderCalendarBoard(analysis) {
  if (!refs.calendarBoard) return;
  const items = analysis.management.upcoming || [];
  refs.calendarBoard.innerHTML = items.length
    ? items.map((item) => `
        <div class="timeline-card ${item.direction === "in" ? "inflow" : "outflow"}">
          <div>
            <strong>${escapeHtml(item.title)}</strong>
            <small>${escapeHtml(item.type)} on ${escapeHtml(item.date)}</small>
          </div>
          <span>${item.formattedAmount}</span>
        </div>
      `).join("")
    : `<div class="empty-state">No dated inflows or outflows yet.</div>`;
}

function renderFamilyBoard(analysis) {
  if (!refs.familyBoard) return;
  refs.familyBoard.innerHTML = analysis.family.members.length
    ? analysis.family.members.map((member) => `
        <div class="insight-card">
          <strong>${escapeHtml(member.name)}</strong>
          <p>${escapeHtml(member.relation)}</p>
          <div class="metric-list">
            <div class="metric-row">
              <span>Monthly income</span>
              <strong>${member.formattedMonthlyIncome}</strong>
              <small>Assigned recurring inflow.</small>
            </div>
            <div class="metric-row">
              <span>Monthly outflow</span>
              <strong>${member.formattedMonthlyExpenses}</strong>
              <small>Assigned recurring expense and bills.</small>
            </div>
            <div class="metric-row">
              <span>Debt</span>
              <strong>${member.formattedDebt}</strong>
              <small>Outstanding loan balance assigned to this member.</small>
            </div>
            <div class="metric-row">
              <span>Assets</span>
              <strong>${member.formattedAssets}</strong>
              <small>Net manually tracked asset position.</small>
            </div>
          </div>
        </div>
      `).join("")
    : `<div class="empty-state">No family account structure yet.</div>`;
}

function renderGoalBoard(analysis) {
  if (!refs.goalBoard) return;
  const goal = analysis.goalTracker;
  refs.goalBoard.innerHTML = !goal.active
    ? `
      <div class="insight-card">
        <strong>${escapeHtml(goal.title)}</strong>
        <p>${escapeHtml(goal.status)}</p>
        <ul>${goal.actions.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
      </div>
    `
    : `
      <div class="insight-card">
        <strong>${escapeHtml(goal.title)}</strong>
        <p>${escapeHtml(goal.status)}</p>
        <div class="progress-shell">
          <div class="progress-bar"><span style="width:${Math.max(4, Math.round(goal.progressRatio * 100))}%"></span></div>
          <small>${Math.round(goal.progressRatio * 100)}% funded</small>
        </div>
      </div>
      <div class="insight-card">
        <div class="metric-list">
          <div class="metric-row">
            <span>Current pool</span>
            <strong>${goal.formattedCurrentPool}</strong>
            <small>Reserve plus investment base.</small>
          </div>
          <div class="metric-row">
            <span>Target</span>
            <strong>${goal.formattedTargetAmount}</strong>
            <small>${goal.targetDate ? `Target date ${escapeHtml(goal.targetDate)}` : "No target date yet."}</small>
          </div>
        </div>
        <ul>${goal.actions.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
      </div>
    `;
}

function renderModelBoard(analysis) {
  if (!refs.modelBoard) return;
  refs.modelBoard.innerHTML = `
    <div class="insight-card">
      <strong>Local model state</strong>
      <div class="metric-list">
        <div class="metric-row">
          <span>Model</span>
          <strong>${escapeHtml(analysis.trainingStatus.modelType)}</strong>
          <small>Built into your own stack, not an external API.</small>
        </div>
        <div class="metric-row">
          <span>Trained at</span>
          <strong>${analysis.trainingStatus.trainedAt ? escapeHtml(new Date(analysis.trainingStatus.trainedAt).toLocaleString()) : "Not trained yet"}</strong>
          <small>Updated when records change.</small>
        </div>
        <div class="metric-row">
          <span>Observed months</span>
          <strong>${analysis.trainingStatus.observedMonths}</strong>
          <small>Monthly cash-flow history points.</small>
        </div>
        <div class="metric-row">
          <span>Confidence</span>
          <strong>${analysis.trainingStatus.confidence}%</strong>
          <small>Backtested local forecast confidence.</small>
        </div>
        <div class="metric-row">
          <span>Error band</span>
          <strong>${analysis.trainingStatus.formattedMae}</strong>
          <small>Average miss during local backtesting.</small>
        </div>
        <div class="metric-row">
          <span>Language pipeline</span>
          <strong>${escapeHtml(analysis.trainingStatus.languageModelType)}</strong>
          <small>${analysis.trainingStatus.languageTrainedAt ? `Last trained ${escapeHtml(new Date(analysis.trainingStatus.languageTrainedAt).toLocaleString())}` : "Not trained yet"}</small>
        </div>
      </div>
    </div>
  `;
}

function renderTrainingBoard(analysis) {
  if (!refs.trainingBoard) return;
  const status = analysis.trainingStatus.languageModelStale ? "Needs refresh" : "Trained";
  refs.trainingBoard.innerHTML = `
    <div class="insight-card">
      <span class="capsule">${escapeHtml(status)}</span>
      <p>${analysis.trainingStatus.languageModelStale
        ? "New records were added after the last saved training run. The live dashboard still computes fresh intelligence, but you can retrain to persist the updated language model."
        : "Your saved local language model is aligned with the latest financial records."}</p>
    </div>
    <div class="insight-card">
      <strong>Training corpus</strong>
      <div class="metric-list">
        <div class="metric-row">
          <span>Corpus size</span>
          <strong>${analysis.trainingStatus.languageCorpusSize}</strong>
          <small>Tracked financial samples used in local training.</small>
        </div>
        <div class="metric-row">
          <span>Vocabulary</span>
          <strong>${analysis.trainingStatus.languageVocabularySize}</strong>
          <small>Learned domain-specific tokens from your records.</small>
        </div>
        <div class="metric-row">
          <span>Quality score</span>
          <strong>${analysis.trainingStatus.languageQualityScore}</strong>
          <small>Heuristic score for training depth and domain coverage.</small>
        </div>
      </div>
    </div>
    <div class="insight-card">
      <strong>Top learned phrases</strong>
      ${(analysis.trainingStatus.languageTopPhrases || []).length
        ? `<ul>${analysis.trainingStatus.languageTopPhrases.slice(0, 5).map((item) => `<li>${escapeHtml(item.phrase)} (${item.count})</li>`).join("")}</ul>`
        : "<p>Train the model to persist local phrase learning.</p>"}
    </div>
    <div class="insight-card">
      <strong>Category lexicon</strong>
      ${(analysis.trainingStatus.languageCategoryLexicon || []).length
        ? `<ul>${analysis.trainingStatus.languageCategoryLexicon.slice(0, 5).map((item) => `<li>${escapeHtml(item.category)}: ${escapeHtml(item.keywords.join(", "))}</li>`).join("")}</ul>`
        : "<p>No category language profile saved yet.</p>"}
    </div>
  `;
}

function renderReconciliationBoard(analysis) {
  if (!refs.reconciliationBoard) return;
  refs.reconciliationBoard.innerHTML = `
    <div class="insight-card">
      <span class="capsule">${escapeHtml(analysis.reconciliation.status)}</span>
      <div class="metric-list">
        <div class="metric-row">
          <span>Statement coverage</span>
          <strong>${analysis.reconciliation.formattedCoverageRatio}</strong>
          <small>${analysis.reconciliation.statementCount} statement(s) included in recent reconciliation.</small>
        </div>
        <div class="metric-row">
          <span>Duplicate candidates</span>
          <strong>${analysis.reconciliation.duplicateCandidates.length}</strong>
          <small>Imported rows that may already exist as manual or auto records.</small>
        </div>
        <div class="metric-row">
          <span>Missing expected flows</span>
          <strong>${analysis.reconciliation.missingExpected.length}</strong>
          <small>Configured bills, EMI, or income that were not clearly matched.</small>
        </div>
      </div>
    </div>
    <div class="insight-card">
      <strong>Missing expected flows</strong>
      ${analysis.reconciliation.missingExpected.length
        ? `<ul>${analysis.reconciliation.missingExpected.slice(0, 5).map((item) => `<li>${escapeHtml(item.label)} on ${escapeHtml(item.date)} for ${item.formattedAmount}</li>`).join("")}</ul>`
        : "<p>No major missing expected flow in recent statements.</p>"}
    </div>
    <div class="insight-card">
      <strong>Possible duplicates</strong>
      ${analysis.reconciliation.duplicateCandidates.length
        ? `<ul>${analysis.reconciliation.duplicateCandidates.slice(0, 5).map((item) => `<li>${escapeHtml(item.statementDescription)} ${item.formattedAmount} on ${escapeHtml(item.statementDate)}</li>`).join("")}</ul>`
        : "<p>No strong duplicate candidate detected.</p>"}
    </div>
    <div class="insight-card">
      <strong>Unmatched statement entries</strong>
      ${analysis.reconciliation.unmatchedTransactions.length
        ? `<ul>${analysis.reconciliation.unmatchedTransactions.slice(0, 5).map((item) => `<li>${escapeHtml(item.description || item.category || "Entry")} ${item.formattedAmount} on ${escapeHtml(item.date)}</li>`).join("")}</ul>`
        : "<p>Recent imported statement rows are mostly aligned with known patterns.</p>"}
    </div>
  `;
}

function renderAnomalyBoard(analysis) {
  if (!refs.anomalyBoard) return;
  refs.anomalyBoard.innerHTML = `
    <div class="insight-card">
      <span class="capsule">${escapeHtml(analysis.anomalies.status)}</span>
      <div class="metric-list">
        <div class="metric-row">
          <span>Total signals</span>
          <strong>${analysis.anomalies.count}</strong>
          <small>${analysis.anomalies.criticalCount} critical signal(s).</small>
        </div>
      </div>
    </div>
    ${analysis.anomalies.recent.length
      ? analysis.anomalies.recent.map((item) => `
          <div class="insight-card">
            <span class="risk-badge ${item.severity === "critical" ? "critical" : item.severity === "guarded" ? "guarded" : "stable"}">${escapeHtml(item.severity)}</span>
            <strong>${escapeHtml(item.title)}</strong>
            <p>${escapeHtml(item.detail)}</p>
            <small>${escapeHtml(item.date || "System-wide")} ${item.formattedAmount ? `| ${escapeHtml(item.formattedAmount)}` : ""}</small>
          </div>
        `).join("")
      : `<div class="empty-state">No major anomaly signal right now.</div>`}
  `;
}

function renderDocumentsBoard(analysis) {
  if (!refs.documentsBoard) return;
  refs.documentsBoard.innerHTML = analysis.documents.recent.length
    ? analysis.documents.recent.map((doc) => `
        <div class="insight-card">
          <strong>${escapeHtml(doc.label)}</strong>
          <p>${escapeHtml(doc.documentType)}</p>
          <small>${escapeHtml(doc.parserSummary || "")}</small>
          <div class="metric-list">
            <div class="metric-row">
              <span>Imported rows</span>
              <strong>${doc.transactionCount}</strong>
              <small>${escapeHtml(new Date(doc.createdAt).toLocaleString())}</small>
            </div>
            <div class="metric-row">
              <span>Debits</span>
              <strong>${doc.formattedTotalDebits}</strong>
              <small>Credits ${doc.formattedTotalCredits}</small>
            </div>
            ${doc.documentType === "bank_statement" ? `
              <div class="metric-row">
                <span>Balance range</span>
                <strong>${doc.formattedOpeningBalance} -> ${doc.formattedClosingBalance}</strong>
                <small>${escapeHtml(doc.firstDate || "Unknown")} to ${escapeHtml(doc.lastDate || "Unknown")}</small>
              </div>
            ` : ""}
          </div>
          ${doc.recurringMerchants?.length
            ? `<ul>${doc.recurringMerchants.slice(0, 3).map((item) => `<li>${escapeHtml(item.merchant)} repeated ${item.count} time(s)</li>`).join("")}</ul>`
            : ""}
        </div>
      `).join("")
    : `<div class="empty-state">No document imported yet.</div>`;
}

function renderChat(feed = []) {
  if (!refs.chatFeed) return;
  refs.chatFeed.innerHTML = feed.length
    ? feed.map((entry) => `
        <div class="chat-item">
          <small>${escapeHtml(new Date(entry.createdAt).toLocaleString())}</small>
          <h4>${escapeHtml(entry.reply?.headline || "SNS AI")}</h4>
          <p><strong>You:</strong> ${escapeHtml(entry.prompt)}</p>
          <p>${escapeHtml(entry.reply?.body || "")}</p>
          ${(entry.reply?.bullets || []).length
            ? `<ul>${entry.reply.bullets.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`
            : ""}
        </div>
      `).join("")
    : `<div class="empty-state">SNS AI replies will stay brief, professional, and action-focused.</div>`;
}

function renderPlanner(plan) {
  if (!refs.plannerOutput) return;
  if (!plan) {
    refs.plannerOutput.classList.add("hidden");
    refs.plannerOutput.innerHTML = "";
    return;
  }

  const badgeClass = plan.verdict === "Proceed from reserves"
    ? "stable"
    : plan.verdict === "Delay this purchase"
      ? "critical"
      : "guarded";

  refs.plannerOutput.classList.remove("hidden");
  refs.plannerOutput.innerHTML = `
    <div class="planner-card">
      <span class="risk-badge ${badgeClass}">${escapeHtml(plan.verdict)}</span>
      <h4>${escapeHtml(plan.itemName)}</h4>
      <p>${escapeHtml(plan.summary)}</p>
      <ul>
        <li>Cash timeline: ${plan.monthsToCashBuy ?? "Not available"}</li>
        <li>Projected EMI: ${formatMoney(plan.loanRecommendation.projectedEmi)}</li>
        <li>Reserve floor: ${formatMoney(plan.reserveFloor)}</li>
      </ul>
    </div>
  `;
}

function renderDocumentsTable(documents) {
  if (!refs.documentsTable) return;
  refs.documentsTable.innerHTML = documents.length
    ? documents.map((doc) => `
        <div class="insight-card">
          <strong>${escapeHtml(doc.label)}</strong>
          <p>${escapeHtml(doc.documentType)} | ${escapeHtml(new Date(doc.createdAt).toLocaleString())}</p>
          <small>${escapeHtml(doc.parserSummary || "")}</small>
          <div class="record-actions">
            <span>${doc.statement?.transactionCount || doc.transactionsImported || 0} row(s)</span>
            <button class="danger-button" type="button" data-delete="documents" data-id="${doc.id}">Delete</button>
          </div>
        </div>
      `).join("")
    : `<div class="empty-state">No imported statement, bill, or receipt yet.</div>`;
}

function renderDashboard(payload) {
  state.dashboard = payload;
  state.user = payload.user;
  loadNotifications(payload.user.id, payload.records.notifications);

  const analysis = payload.analysis;
  const briefing = payload.briefing;

  setHiddenState(refs.marketingView, true);
  setHiddenState(refs.appView, false);
  setHiddenState(refs.userHeader, false);
  setTextIfPresent(refs.headerName, payload.user.name);
  setTextIfPresent(refs.greeting, `${payload.user.name}, SNS CFO is live.`);
  setTextIfPresent(refs.briefingIntro, briefing.intro);
  setTextIfPresent(refs.nextBestAction, briefing.nextBestAction);

  renderSummary(analysis);
  if (refs.missingList) {
    refs.missingList.innerHTML = briefing.missing.length
      ? briefing.missing.map((item) => `<li>${escapeHtml(item)}</li>`).join("")
      : "<li>Your financial base is strong enough for active planning.</li>";
  }
  if (refs.recommendations) {
    refs.recommendations.innerHTML = analysis.recommendations.length
      ? `<ul>${analysis.recommendations.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`
      : `<div class="empty-state">No urgent recommendation right now.</div>`;
  }

  renderForecast(analysis);
  renderCommandBoard(analysis);
  renderPredictionBoard(analysis);
  renderBehavior(analysis);
  renderLoanStrategy(analysis);
  renderNetWorthBoard(analysis);
  renderInvestmentBoard(analysis);
  renderRecurringBoard(analysis);
  renderCalendarBoard(analysis);
  renderFamilyBoard(analysis);
  renderGoalBoard(analysis);
  renderModelBoard(analysis);
  renderDocumentsBoard(analysis);
  renderTrainingBoard(analysis);
  renderReconciliationBoard(analysis);
  renderAnomalyBoard(analysis);
  renderChat(payload.records.aiConversations);
  renderNotificationSettings(payload.user);
  renderNotificationBoard();
  ensureDashboardPolling();
  if (!state.pushSyncInFlight) {
    refreshPushSubscriptionState()
      .then((subscription) => {
        if (payload.user.notificationSettings?.channels?.push && typeof Notification !== "undefined" && Notification.permission === "granted" && !subscription) {
          syncPushSubscription().catch(() => {});
        }
      })
      .catch(() => {});
  }

  if (refs.profileForm) {
    refs.profileForm.cashReserve.value = payload.user.profile.cashReserve || 0;
    refs.profileForm.monthlySavingsTarget.value = payload.user.profile.monthlySavingsTarget || 0;
    refs.profileForm.emergencyTargetMonths.value = payload.user.profile.emergencyTargetMonths || 6;
    refs.profileForm.primaryGoalName.value = payload.user.profile.primaryGoalName || "";
    refs.profileForm.primaryGoalAmount.value = payload.user.profile.primaryGoalAmount || 0;
    refs.profileForm.goalTargetDate.value = payload.user.profile.goalTargetDate || "";
    refs.profileForm.riskComfort.value = payload.user.profile.riskComfort || "moderate";
    refs.profileForm.investmentReadiness.value = payload.user.profile.investmentReadiness || "beginner";
  }

  populateOwnerSelects();
  populateDocumentSelect();

  renderTable(
    refs.earningsTable,
    [
      { label: "Owner", render: (row) => escapeHtml(getOwnerLabel(row.ownerId)) },
      { label: "Source", key: "source" },
      { label: "Amount", render: (row) => formatMoney(row.amount) },
      { label: "Frequency", key: "frequency" },
      { label: "Next date", key: "nextDate" },
    ],
    payload.records.earnings,
    "earnings"
  );

  renderTable(
    refs.expensesTable,
    [
      { label: "Owner", render: (row) => escapeHtml(getOwnerLabel(row.ownerId)) },
      { label: "Name", key: "label" },
      { label: "Category", key: "category" },
      { label: "Amount", render: (row) => formatMoney(row.amount) },
      { label: "Essential", render: (row) => row.essential ? "Yes" : "No" },
    ],
    payload.records.expenses,
    "expenses"
  );

  renderTable(
    refs.loansTable,
    [
      { label: "Owner", render: (row) => escapeHtml(getOwnerLabel(row.ownerId)) },
      { label: "Lender", key: "lender" },
      { label: "Balance", render: (row) => formatMoney(row.balance || row.principal) },
      { label: "Rate", render: (row) => `${Number(row.annualRate || 0).toFixed(2)}%` },
      { label: "Months left", key: "remainingMonths" },
    ],
    payload.records.loans,
    "loans"
  );

  renderTable(
    refs.transactionsTable,
    [
      { label: "Owner", render: (row) => escapeHtml(getOwnerLabel(row.ownerId)) },
      { label: "Type", key: "kind" },
      { label: "Category", key: "category" },
      { label: "Amount", render: (row) => formatMoney(row.amount) },
      { label: "Date", key: "date" },
      { label: "Imported", render: (row) => row.sourceDocumentId ? "Yes" : row.linkedRecurringBillId ? "Auto" : "Manual" },
    ],
    payload.records.transactions.slice(0, 60),
    "transactions"
  );

  renderTable(
    refs.familyTable,
    [
      { label: "Name", key: "name" },
      { label: "Relation", key: "relation" },
      { label: "Email", key: "email" },
      { label: "Phone", key: "phone" },
    ],
    payload.records.familyMembers,
    "familyMembers"
  );

  renderTable(
    refs.assetsTable,
    [
      { label: "Owner", render: (row) => escapeHtml(getOwnerLabel(row.ownerId)) },
      { label: "Kind", key: "kind" },
      { label: "Name", key: "label" },
      { label: "Category", key: "category" },
      { label: "Value", render: (row) => formatMoney(row.currentValue) },
    ],
    payload.records.assets,
    "assets"
  );

  renderTable(
    refs.recurringTable,
    [
      { label: "Owner", render: (row) => escapeHtml(getOwnerLabel(row.ownerId)) },
      { label: "Bill", key: "label" },
      { label: "Amount", render: (row) => formatMoney(row.amount) },
      { label: "Next due", key: "nextDueDate" },
      { label: "Auto", render: (row) => row.autoRecord ? "Yes" : "No" },
    ],
    payload.records.recurringBills,
    "recurringBills"
  );

  renderDocumentsTable(payload.records.documents);

  if (refs.plansTable) {
    refs.plansTable.innerHTML = payload.records.purchasePlans.length
      ? payload.records.purchasePlans.map((plan) => `
          <div class="planner-card">
            <span class="risk-badge ${plan.verdict === "Delay this purchase" ? "critical" : plan.verdict === "Proceed from reserves" ? "stable" : "guarded"}">${escapeHtml(plan.verdict)}</span>
            <h4>${escapeHtml(plan.itemName)}</h4>
            <p>${escapeHtml(plan.summary)}</p>
            <ul>
              <li>Cost: ${formatMoney(plan.cost)}</li>
              <li>Projected EMI: ${formatMoney(plan.loanRecommendation.projectedEmi)}</li>
              <li>Safe loan size: ${formatMoney(plan.loanRecommendation.recommendedPrincipal)}</li>
            </ul>
            <button class="danger-button" type="button" data-delete="purchasePlans" data-id="${plan.id}">Delete</button>
          </div>
        `).join("")
      : `<div class="empty-state">No saved purchase plan yet.</div>`;
  }
}

async function refreshDashboard() {
  const payload = await api("/api/dashboard");
  renderDashboard(payload);
}

async function handleAuth(event, mode) {
  event.preventDefault();
  const form = event.currentTarget;

  try {
    const response = await api(`/api/auth/${mode}`, {
      method: "POST",
      body: JSON.stringify(serializeForm(form)),
    });
    state.user = response.user;
    if (refs.authStatus) {
      refs.authStatus.textContent = "Authentication successful.";
    }
    resetForm(form);
    await refreshDashboard();
    showToast(mode === "login" ? "Logged in." : "Account created.");
  } catch (error) {
    if (refs.authStatus) {
      refs.authStatus.textContent = error.message;
    }
    showToast(error.message, true);
  }
}

async function handleRecordSubmit(event, path, reset = true) {
  event.preventDefault();
  try {
    const response = await api(path, {
      method: "POST",
      body: JSON.stringify(serializeForm(event.currentTarget)),
    });
    renderDashboard(response);
    if (reset) resetForm(event.currentTarget);
    showToast("Saved.");
  } catch (error) {
    showToast(error.message, true);
  }
}

async function handleUpload(event, path) {
  event.preventDefault();
  const form = event.currentTarget;
  const formData = new FormData(form);

  try {
    const response = await apiFormData(path, formData);
    renderDashboard(response);
    resetForm(form);
    showToast("File imported.");
  } catch (error) {
    showToast(error.message, true);
  }
}

async function boot() {
  updateNotificationStatus();
  try {
    await refreshDashboard();
  } catch {
    setAuthMode("login");
  }
}

document.querySelectorAll(".auth-tab").forEach((button) => {
  button.addEventListener("click", () => setAuthMode(button.dataset.mode));
});

bindIfPresent(refs.loginForm, "submit", (event) => handleAuth(event, "login"));
bindIfPresent(refs.registerForm, "submit", (event) => handleAuth(event, "register"));

bindIfPresent(refs.profileForm, "submit", (event) => handleRecordSubmit(event, "/api/profile", false));
bindIfPresent(refs.familyForm, "submit", (event) => handleRecordSubmit(event, "/api/family-members"));
bindIfPresent(refs.earningsForm, "submit", (event) => handleRecordSubmit(event, "/api/earnings"));
bindIfPresent(refs.expensesForm, "submit", (event) => handleRecordSubmit(event, "/api/expenses"));
bindIfPresent(refs.loansForm, "submit", (event) => handleRecordSubmit(event, "/api/loans"));
bindIfPresent(refs.assetsForm, "submit", (event) => handleRecordSubmit(event, "/api/assets"));
bindIfPresent(refs.recurringForm, "submit", (event) => handleRecordSubmit(event, "/api/recurring-bills"));
bindIfPresent(refs.transactionsForm, "submit", (event) => handleRecordSubmit(event, "/api/transactions"));
bindIfPresent(refs.statementImportForm, "submit", (event) => handleUpload(event, "/api/import/bank-statement"));
bindIfPresent(refs.receiptImportForm, "submit", (event) => handleUpload(event, "/api/import/receipt"));

bindIfPresent(refs.purchaseForm, "submit", async (event) => {
  event.preventDefault();
  try {
    const response = await api("/api/ai/purchase-plan", {
      method: "POST",
      body: JSON.stringify(serializeForm(refs.purchaseForm)),
    });
    renderDashboard(response);
    renderPlanner(response.plan);
    showToast("Purchase analysis ready.");
  } catch (error) {
    showToast(error.message, true);
  }
});

bindIfPresent(refs.aiForm, "submit", async (event) => {
  event.preventDefault();
  try {
    const response = await api("/api/ai/chat", {
      method: "POST",
      body: JSON.stringify(serializeForm(refs.aiForm)),
    });
    renderDashboard(response);
    resetForm(refs.aiForm);
    showToast("SNS AI answered.");
  } catch (error) {
    showToast(error.message, true);
  }
});

bindIfPresent(refs.documentQuestionForm, "submit", async (event) => {
  event.preventDefault();
  try {
    const response = await api("/api/ai/document-question", {
      method: "POST",
      body: JSON.stringify(serializeForm(refs.documentQuestionForm)),
    });
    renderDashboard(response);
    setValueIfPresent(refs.documentQuestionForm?.querySelector('textarea[name="question"]'), "");
    showToast("Document answer ready.");
  } catch (error) {
    showToast(error.message, true);
  }
});

bindIfPresent(refs.runAutomationButton, "click", async () => {
  try {
    const response = await api("/api/automation/recurring-run", {
      method: "POST",
      body: JSON.stringify({}),
    });
    renderDashboard(response);
    showToast(response.automation?.createdCount ? `Generated ${response.automation.createdCount} automated transaction(s).` : "No due bill needed automation.");
  } catch (error) {
    showToast(error.message, true);
  }
});

bindIfPresent(refs.trainModelButton, "click", async () => {
  try {
    const response = await api("/api/model/train", {
      method: "POST",
      body: JSON.stringify({}),
    });
    renderDashboard(response);
    showToast(`Local model trained on ${response.training?.corpusSize || 0} sample(s).`);
  } catch (error) {
    showToast(error.message, true);
  }
});

bindIfPresent(refs.notificationPermissionButton, "click", requestDeviceNotificationPermission);
bindIfPresent(refs.notificationSettingsForm, "submit", async (event) => {
  event.preventDefault();
  try {
    const response = await api("/api/notification-settings", {
      method: "POST",
      body: JSON.stringify(serializeForm(refs.notificationSettingsForm)),
    });
    renderDashboard(response);
    await syncPushSubscription().catch(() => {});
    showToast("Notification settings saved.");
  } catch (error) {
    showToast(error.message, true);
  }
});
bindIfPresent(refs.sendTestNotificationButton, "click", async () => {
  try {
    const response = await api("/api/notifications/test", {
      method: "POST",
      body: JSON.stringify({}),
    });
    renderDashboard(response);
    showToast("Test notification queued.");
  } catch (error) {
    showToast(error.message, true);
  }
});
bindIfPresent(refs.markNotificationsReadButton, "click", async () => {
  await markAllNotificationsRead();
  showToast("Notifications marked as read.");
});

bindIfPresent(refs.logoutButton, "click", async () => {
  await api("/api/auth/logout", { method: "POST" });
  state.user = null;
  state.dashboard = null;
  state.notifications = [];
  state.pushSubscriptionActive = false;
  state.pushSyncInFlight = false;
  setHiddenState(refs.marketingView, false);
  setHiddenState(refs.appView, true);
  setHiddenState(refs.userHeader, true);
  setHiddenState(refs.plannerOutput, true);
  if (state.pollTimer) {
    window.clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
  renderNotificationBoard();
  updateNotificationStatus();
  setAuthMode("login");
  showToast("Logged out.");
});

document.body.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-delete]");
  if (!button) return;

  try {
    const response = await api(`/api/${button.dataset.delete}/${button.dataset.id}`, {
      method: "DELETE",
    });
    renderDashboard(response);
    showToast("Deleted.");
  } catch (error) {
    showToast(error.message, true);
  }
});

boot();
