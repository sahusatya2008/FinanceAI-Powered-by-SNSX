const fs = require("fs/promises");
const path = require("path");
const webpush = require("web-push");
const nodemailer = require("nodemailer");

const { clone, generateId, mutateDatabase } = require("./db");

const dataDir = path.join(__dirname, "..", "data");
const outboxDir = path.join(dataDir, "outbox");
const secretsFile = path.join(dataDir, "notification-secrets.json");
const maxNotifications = 160;

const defaultChannelState = () => ({
  status: "pending",
  deliveredAt: "",
  lastAttemptAt: "",
  lastError: "",
  detail: "",
});

const defaultNotificationSettings = (email = "") => ({
  enabled: true,
  channels: {
    inApp: true,
    push: true,
    email: false,
    sms: false,
  },
  eventTypes: {
    reminders: true,
    alerts: true,
    messages: true,
    system: true,
  },
  contact: {
    email: String(email || "").trim().toLowerCase(),
    phone: "",
  },
  quietHours: {
    enabled: false,
    start: "22:00",
    end: "07:00",
  },
});

const channelEventMap = {
  reminder: "reminders",
  alert: "alerts",
  message: "messages",
  system: "system",
};

const booleanLike = (value) => (
  value === true
  || value === 1
  || value === "1"
  || value === "true"
  || value === "on"
  || value === "yes"
);

const nowIso = () => new Date().toISOString();

const ensureNotificationState = (user) => {
  if (!user) return user;

  const defaults = defaultNotificationSettings(user.email);
  user.notificationSettings = {
    ...defaults,
    ...(user.notificationSettings || {}),
    channels: {
      ...defaults.channels,
      ...(user.notificationSettings?.channels || {}),
    },
    eventTypes: {
      ...defaults.eventTypes,
      ...(user.notificationSettings?.eventTypes || {}),
    },
    contact: {
      ...defaults.contact,
      ...(user.notificationSettings?.contact || {}),
      email: String(user.notificationSettings?.contact?.email || defaults.contact.email || "").trim().toLowerCase(),
      phone: String(user.notificationSettings?.contact?.phone || "").trim(),
    },
    quietHours: {
      ...defaults.quietHours,
      ...(user.notificationSettings?.quietHours || {}),
      start: String(user.notificationSettings?.quietHours?.start || defaults.quietHours.start),
      end: String(user.notificationSettings?.quietHours?.end || defaults.quietHours.end),
    },
  };

  if (!Array.isArray(user.notifications)) user.notifications = [];
  if (!Array.isArray(user.pushSubscriptions)) user.pushSubscriptions = [];

  return user;
};

const sanitizeNotificationSettings = (settings) => clone(settings || defaultNotificationSettings(""));

const sanitizeNotifications = (notifications) => clone((notifications || []).slice(0, 40));

const normalizeNotificationInput = (input) => {
  const createdAt = String(input.createdAt || nowIso());
  return {
    id: String(input.id || generateId("notification")),
    key: String(input.key || ""),
    title: String(input.title || "SNS FinanceAI").trim(),
    body: String(input.body || "").trim(),
    kind: String(input.kind || "system").trim().toLowerCase(),
    level: String(input.level || "stable").trim().toLowerCase(),
    createdAt,
    updatedAt: createdAt,
    read: booleanLike(input.read),
    metadata: clone(input.metadata || {}),
    delivery: {
      push: { ...defaultChannelState(), ...(input.delivery?.push || {}) },
      email: { ...defaultChannelState(), ...(input.delivery?.email || {}) },
      sms: { ...defaultChannelState(), ...(input.delivery?.sms || {}) },
    },
  };
};

const resetDeliveryForExternalChannels = (notification) => {
  ["push", "email", "sms"].forEach((channel) => {
    notification.delivery[channel] = defaultChannelState();
  });
};

const queueNotificationOnUser = (user, input) => {
  ensureNotificationState(user);
  const incoming = normalizeNotificationInput(input);
  const existing = incoming.key
    ? user.notifications.find((item) => item.key === incoming.key)
    : null;

  if (existing) {
    const changed = existing.title !== incoming.title
      || existing.body !== incoming.body
      || existing.level !== incoming.level
      || existing.kind !== incoming.kind;

    existing.updatedAt = nowIso();
    existing.read = false;
    existing.metadata = clone(incoming.metadata || {});

    if (changed) {
      existing.title = incoming.title;
      existing.body = incoming.body;
      existing.level = incoming.level;
      existing.kind = incoming.kind;
      resetDeliveryForExternalChannels(existing);
    }

    return {
      notification: existing,
      created: changed,
      changed,
    };
  }

  user.notifications.unshift(incoming);
  user.notifications = user.notifications.slice(0, maxNotifications);

  return {
    notification: incoming,
    created: true,
    changed: true,
  };
};

const normalizeTime = (value, fallback) => {
  const match = String(value || "").match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return fallback;
  const hours = Math.min(23, Math.max(0, Number(match[1])));
  const minutes = Math.min(59, Math.max(0, Number(match[2])));
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
};

const clockMinutes = (timeValue) => {
  const [hours, minutes] = String(timeValue || "00:00").split(":").map((part) => Number(part) || 0);
  return hours * 60 + minutes;
};

const isWithinQuietHours = (settings) => {
  if (!settings?.quietHours?.enabled) return false;

  const now = new Date();
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const startMinutes = clockMinutes(normalizeTime(settings.quietHours.start, "22:00"));
  const endMinutes = clockMinutes(normalizeTime(settings.quietHours.end, "07:00"));

  if (startMinutes === endMinutes) return false;
  if (startMinutes < endMinutes) {
    return currentMinutes >= startMinutes && currentMinutes < endMinutes;
  }

  return currentMinutes >= startMinutes || currentMinutes < endMinutes;
};

const shouldSendForChannel = (user, notification, channel) => {
  const settings = user.notificationSettings;
  if (!settings.enabled) return { allowed: false, status: "disabled", detail: "Notifications are disabled." };
  if (!settings.channels?.[channel]) return { allowed: false, status: "disabled", detail: `${channel} channel is disabled.` };

  const eventType = channelEventMap[notification.kind] || "system";
  if (!settings.eventTypes?.[eventType]) {
    return { allowed: false, status: "disabled", detail: `${eventType} notifications are disabled.` };
  }

  if (channel === "email" && !String(settings.contact?.email || user.email || "").trim()) {
    return { allowed: false, status: "missing_contact", detail: "No email address is saved." };
  }

  if (channel === "sms" && !String(settings.contact?.phone || "").trim()) {
    return { allowed: false, status: "missing_contact", detail: "No phone number is saved." };
  }

  if (channel === "push" && !user.pushSubscriptions.length) {
    return { allowed: false, status: "no_subscription", detail: "No active browser push subscription." };
  }

  if (isWithinQuietHours(settings) && notification.level !== "critical") {
    return { allowed: false, status: "deferred", detail: "Quiet hours are active." };
  }

  return { allowed: true };
};

let vapidCache = null;

const ensureVapidKeys = async () => {
  if (vapidCache) return vapidCache;

  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    vapidCache = {
      publicKey: process.env.VAPID_PUBLIC_KEY,
      privateKey: process.env.VAPID_PRIVATE_KEY,
      subject: process.env.VAPID_SUBJECT || "mailto:sns-financeai@local.dev",
    };
    return vapidCache;
  }

  await fs.mkdir(dataDir, { recursive: true });

  try {
    const raw = await fs.readFile(secretsFile, "utf8");
    vapidCache = JSON.parse(raw);
    return vapidCache;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const generated = webpush.generateVAPIDKeys();
  vapidCache = {
    publicKey: generated.publicKey,
    privateKey: generated.privateKey,
    subject: process.env.VAPID_SUBJECT || "mailto:sns-financeai@local.dev",
  };

  await fs.writeFile(secretsFile, JSON.stringify(vapidCache, null, 2), "utf8");
  return vapidCache;
};

const appendOutboxLog = async (channel, payload) => {
  await fs.mkdir(outboxDir, { recursive: true });
  const filename = channel === "email" ? "email-outbox.jsonl" : "sms-outbox.jsonl";
  await fs.appendFile(path.join(outboxDir, filename), `${JSON.stringify(payload)}\n`, "utf8");
};

let mailTransporterPromise = null;

const getMailTransporter = async () => {
  if (mailTransporterPromise) return mailTransporterPromise;

  mailTransporterPromise = (async () => {
    if (process.env.SMTP_URL) {
      return nodemailer.createTransport(process.env.SMTP_URL);
    }

    if (process.env.SMTP_HOST) {
      return nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: booleanLike(process.env.SMTP_SECURE),
        auth: process.env.SMTP_USER
          ? {
              user: process.env.SMTP_USER,
              pass: process.env.SMTP_PASS || "",
            }
          : undefined,
      });
    }

    return null;
  })();

  return mailTransporterPromise;
};

const deliverPushChannel = async (user, notification) => {
  const keys = await ensureVapidKeys();
  webpush.setVapidDetails(keys.subject, keys.publicKey, keys.privateKey);

  const payload = JSON.stringify({
    title: notification.title,
    body: notification.body,
    tag: notification.key || notification.id,
    kind: notification.kind,
    level: notification.level,
    url: "/",
  });

  let delivered = 0;
  let removed = 0;
  let lastError = "";

  for (const subscription of [...user.pushSubscriptions]) {
    try {
      await webpush.sendNotification({
        endpoint: subscription.endpoint,
        keys: subscription.keys,
        expirationTime: subscription.expirationTime || null,
      }, payload);
      delivered += 1;
      subscription.lastSentAt = nowIso();
    } catch (error) {
      const statusCode = Number(error?.statusCode || 0);
      lastError = error?.body || error?.message || "Push delivery failed.";
      if (statusCode === 404 || statusCode === 410) {
        user.pushSubscriptions = user.pushSubscriptions.filter((item) => item.endpoint !== subscription.endpoint);
        removed += 1;
      }
    }
  }

  if (delivered > 0) {
    return {
      status: "delivered",
      deliveredAt: nowIso(),
      detail: removed ? `Delivered to ${delivered} subscription(s); removed ${removed} expired subscription(s).` : `Delivered to ${delivered} subscription(s).`,
      lastError,
    };
  }

  if (!user.pushSubscriptions.length) {
    return {
      status: "no_subscription",
      deliveredAt: "",
      detail: "No active browser subscription remains.",
      lastError,
    };
  }

  return {
    status: "error",
    deliveredAt: "",
    detail: "Push delivery failed.",
    lastError,
  };
};

const deliverEmailChannel = async (user, notification) => {
  const recipient = String(user.notificationSettings?.contact?.email || user.email || "").trim().toLowerCase();
  const transporter = await getMailTransporter();
  const message = {
    to: recipient,
    from: process.env.NOTIFICATION_FROM_EMAIL || process.env.SMTP_FROM || "sns-financeai@local.dev",
    subject: `SNS FinanceAI: ${notification.title}`,
    text: `${notification.title}\n\n${notification.body}\n\nKind: ${notification.kind}\nLevel: ${notification.level}\nTime: ${notification.createdAt}`,
  };

  if (!transporter) {
    await appendOutboxLog("email", {
      createdAt: nowIso(),
      userId: user.id,
      notificationId: notification.id,
      ...message,
      deliveryMode: "local-log",
    });
    return {
      status: "logged",
      deliveredAt: nowIso(),
      detail: "Email credentials not configured; message saved to local outbox.",
      lastError: "",
    };
  }

  await transporter.sendMail(message);
  return {
    status: "delivered",
    deliveredAt: nowIso(),
    detail: `Email sent to ${recipient}.`,
    lastError: "",
  };
};

const deliverSmsChannel = async (user, notification) => {
  const phone = String(user.notificationSettings?.contact?.phone || "").trim();
  const messageBody = `SNS FinanceAI: ${notification.title} - ${notification.body}`;

  if (!process.env.TWILIO_ACCOUNT_SID || !process.env.TWILIO_AUTH_TOKEN || !process.env.TWILIO_FROM_NUMBER) {
    await appendOutboxLog("sms", {
      createdAt: nowIso(),
      userId: user.id,
      notificationId: notification.id,
      to: phone,
      body: messageBody,
      deliveryMode: "local-log",
    });
    return {
      status: "logged",
      deliveredAt: nowIso(),
      detail: "SMS provider not configured; message saved to local outbox.",
      lastError: "",
    };
  }

  const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${process.env.TWILIO_ACCOUNT_SID}/Messages.json`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${process.env.TWILIO_ACCOUNT_SID}:${process.env.TWILIO_AUTH_TOKEN}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      To: phone,
      From: process.env.TWILIO_FROM_NUMBER,
      Body: messageBody.slice(0, 1500),
    }).toString(),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`SMS delivery failed: ${errorBody || response.statusText}`);
  }

  return {
    status: "delivered",
    deliveredAt: nowIso(),
    detail: `SMS sent to ${phone}.`,
    lastError: "",
  };
};

const deliverPendingNotificationsOnUser = async (user) => {
  ensureNotificationState(user);

  for (const notification of user.notifications) {
    for (const channel of ["push", "email", "sms"]) {
      const current = notification.delivery?.[channel] || defaultChannelState();
      if (!["pending", "retry", "deferred", "error", "missing_contact", "no_subscription", "disabled"].includes(current.status)) {
        continue;
      }

      const decision = shouldSendForChannel(user, notification, channel);
      if (!decision.allowed) {
        notification.delivery[channel] = {
          ...current,
          status: decision.status,
          lastAttemptAt: nowIso(),
          detail: decision.detail || "",
          lastError: decision.status === "error" ? decision.detail || "" : current.lastError || "",
        };
        continue;
      }

      try {
        const result = channel === "push"
          ? await deliverPushChannel(user, notification)
          : channel === "email"
            ? await deliverEmailChannel(user, notification)
            : await deliverSmsChannel(user, notification);

        notification.delivery[channel] = {
          ...current,
          status: result.status,
          deliveredAt: result.deliveredAt || "",
          lastAttemptAt: nowIso(),
          detail: result.detail || "",
          lastError: result.lastError || "",
        };
      } catch (error) {
        notification.delivery[channel] = {
          ...current,
          status: "error",
          deliveredAt: "",
          lastAttemptAt: nowIso(),
          detail: "Delivery attempt failed.",
          lastError: error?.message || "Delivery attempt failed.",
        };
      }
    }
  }
};

const queueSystemNotificationsOnUser = (user, analysis) => {
  ensureNotificationState(user);
  if (!analysis) return;

  (analysis.recurring?.dueSoon || []).slice(0, 4).forEach((bill) => {
    queueNotificationOnUser(user, {
      key: `reminder:bill:${bill.id}:${bill.nextDueDate}`,
      title: "Bill reminder",
      body: `${bill.label} is due on ${bill.nextDueDate} for ${bill.formattedAmount || bill.amount}.`,
      kind: "reminder",
      level: "guarded",
      metadata: { category: "recurring" },
    });
  });

  (analysis.management?.upcoming || [])
    .filter((item) => item.direction === "in")
    .slice(0, 3)
    .forEach((item) => {
      queueNotificationOnUser(user, {
        key: `reminder:income:${item.id}:${item.date}`,
        title: "Income reminder",
        body: `${item.title} is expected on ${item.date} for ${item.formattedAmount}.`,
        kind: "reminder",
        level: "stable",
        metadata: { category: "income" },
      });
    });

  (analysis.anomalies?.recent || []).slice(0, 5).forEach((item) => {
    queueNotificationOnUser(user, {
      key: `alert:anomaly:${item.title}:${item.date || "system"}:${Math.round(Number(item.amount || 0))}`,
      title: item.title,
      body: item.detail,
      kind: "alert",
      level: item.severity || "guarded",
      metadata: { category: "anomaly" },
    });
  });

  (analysis.reconciliation?.missingExpected || []).slice(0, 4).forEach((item) => {
    queueNotificationOnUser(user, {
      key: `alert:reconcile:${item.label}:${item.date}:${Math.round(Number(item.amount || 0))}`,
      title: "Statement mismatch",
      body: `${item.label} expected on ${item.date} for ${item.formattedAmount} was not clearly matched.`,
      kind: "alert",
      level: "guarded",
      metadata: { category: "reconciliation" },
    });
  });

  if (analysis.trainingStatus?.languageModelStale) {
    queueNotificationOnUser(user, {
      key: `reminder:training:${user.documents.length}:${user.transactions.length}:${user.aiConversations.length}`,
      title: "Training reminder",
      body: "New financial records were added. Retrain the local model to refresh statement intelligence.",
      kind: "reminder",
      level: "guarded",
      metadata: { category: "training" },
    });
  }
};

const updateUserNotificationSettings = async (userId, input) => (
  mutateDatabase(async (db) => {
    const user = db.users.find((entry) => entry.id === userId);
    if (!user) throw new Error("User not found.");
    ensureNotificationState(user);

    const current = user.notificationSettings;
    user.notificationSettings = {
      ...current,
      enabled: booleanLike(input.enabled ?? current.enabled),
      channels: {
        ...current.channels,
        inApp: booleanLike(input.inApp ?? current.channels.inApp),
        push: booleanLike(input.push ?? current.channels.push),
        email: booleanLike(input.email ?? current.channels.email),
        sms: booleanLike(input.sms ?? current.channels.sms),
      },
      eventTypes: {
        ...current.eventTypes,
        reminders: booleanLike(input.reminders ?? current.eventTypes.reminders),
        alerts: booleanLike(input.alerts ?? current.eventTypes.alerts),
        messages: booleanLike(input.messages ?? current.eventTypes.messages),
        system: booleanLike(input.system ?? current.eventTypes.system),
      },
      contact: {
        email: String(input.contactEmail ?? current.contact.email ?? user.email ?? "").trim().toLowerCase(),
        phone: String(input.contactPhone ?? current.contact.phone ?? "").trim(),
      },
      quietHours: {
        enabled: booleanLike(input.quietHoursEnabled ?? current.quietHours.enabled),
        start: normalizeTime(input.quietHoursStart ?? current.quietHours.start, "22:00"),
        end: normalizeTime(input.quietHoursEnd ?? current.quietHours.end, "07:00"),
      },
    };

    await deliverPendingNotificationsOnUser(user);
    return user;
  })
);

const savePushSubscriptionForUser = async (userId, subscription, metadata = {}) => (
  mutateDatabase(async (db) => {
    const endpoint = String(subscription?.endpoint || "").trim();
    if (!endpoint) throw new Error("Push subscription endpoint is required.");

    db.users.forEach((entry) => {
      ensureNotificationState(entry);
      entry.pushSubscriptions = entry.pushSubscriptions.filter((item) => item.endpoint !== endpoint);
    });

    const user = db.users.find((entry) => entry.id === userId);
    if (!user) throw new Error("User not found.");
    ensureNotificationState(user);

    const existing = user.pushSubscriptions.find((item) => item.endpoint === endpoint);
    const nextSubscription = {
      id: existing?.id || generateId("pushsub"),
      endpoint,
      expirationTime: subscription.expirationTime || null,
      keys: clone(subscription.keys || {}),
      userAgent: String(metadata.userAgent || existing?.userAgent || "").trim(),
      createdAt: existing?.createdAt || nowIso(),
      updatedAt: nowIso(),
      lastSentAt: existing?.lastSentAt || "",
    };

    if (existing) {
      Object.assign(existing, nextSubscription);
    } else {
      user.pushSubscriptions.push(nextSubscription);
    }

    await deliverPendingNotificationsOnUser(user);
    return user;
  })
);

const removePushSubscriptionForUser = async (userId, endpoint) => (
  mutateDatabase((db) => {
    const user = db.users.find((entry) => entry.id === userId);
    if (!user) throw new Error("User not found.");
    ensureNotificationState(user);
    user.pushSubscriptions = user.pushSubscriptions.filter((item) => item.endpoint !== String(endpoint || "").trim());
    return user;
  })
);

const markAllNotificationsReadForUser = async (userId) => (
  mutateDatabase((db) => {
    const user = db.users.find((entry) => entry.id === userId);
    if (!user) throw new Error("User not found.");
    ensureNotificationState(user);
    user.notifications = user.notifications.map((item) => ({
      ...item,
      read: true,
      updatedAt: nowIso(),
    }));
    return user;
  })
);

const processUserNotificationFlow = async (userId, options = {}) => {
  const { computeAnalysis, actionEvent, includeSystem = true } = options;

  return mutateDatabase(async (db) => {
    const user = db.users.find((entry) => entry.id === userId);
    if (!user) throw new Error("User not found.");
    ensureNotificationState(user);

    if (actionEvent) {
      queueNotificationOnUser(user, actionEvent);
    }

    if (includeSystem && typeof computeAnalysis === "function") {
      const analysis = computeAnalysis(user);
      queueSystemNotificationsOnUser(user, analysis);
    }

    await deliverPendingNotificationsOnUser(user);
    return user;
  });
};

const runNotificationMaintenance = async (computeAnalysis) => (
  mutateDatabase(async (db) => {
    for (const user of db.users) {
      ensureNotificationState(user);
      if (typeof computeAnalysis === "function") {
        queueSystemNotificationsOnUser(user, computeAnalysis(user));
      }
      await deliverPendingNotificationsOnUser(user);
    }

    return { userCount: db.users.length };
  })
);

const sendTestNotification = async (userId, computeAnalysis) => processUserNotificationFlow(userId, {
  computeAnalysis,
  includeSystem: true,
  actionEvent: {
    key: `test:${userId}:${Date.now()}`,
    title: "Test notification",
    body: "SNS FinanceAI sent this test across your enabled channels.",
    kind: "system",
    level: "stable",
    metadata: { category: "test" },
  },
});

const getWebPushPublicKey = async () => {
  const keys = await ensureVapidKeys();
  return keys.publicKey;
};

module.exports = {
  defaultNotificationSettings,
  ensureNotificationState,
  getWebPushPublicKey,
  markAllNotificationsReadForUser,
  processUserNotificationFlow,
  queueNotificationOnUser,
  queueSystemNotificationsOnUser,
  removePushSubscriptionForUser,
  runNotificationMaintenance,
  sanitizeNotificationSettings,
  sanitizeNotifications,
  savePushSubscriptionForUser,
  sendTestNotification,
  updateUserNotificationSettings,
};
