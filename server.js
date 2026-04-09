const path = require("path");
const express = require("express");
const multer = require("multer");

const { attachUser, clearSessionCookie, createSession, hashPassword, requireUser, setSessionCookie, verifyPassword } = require("./src/auth");
const {
  buildDashboard,
  buildUserBriefing,
  createRecordFromInput,
  deleteRecordById,
  ensureUserShape,
  findDocumentById,
  getRecordBuckets,
  runLocalTrainingPipeline,
  runRecurringAutomation,
  runRecurringAutomationForAllUsers,
  sanitizeUser,
  saveImportedDocument,
  savePurchasePlan,
  saveUserProfile,
  storeAiConversation,
  analyzePurchasePlan,
  answerChatQuery,
} = require("./src/finance-engine");
const { answerDocumentQuestion, ensureUploadsDir, importBankStatement, importReceiptOrBill } = require("./src/document-engine");
const {
  defaultNotificationSettings,
  getWebPushPublicKey,
  markAllNotificationsReadForUser,
  processUserNotificationFlow,
  removePushSubscriptionForUser,
  runNotificationMaintenance,
  savePushSubscriptionForUser,
  sendTestNotification,
  updateUserNotificationSettings,
} = require("./src/notification-engine");
const { ensureDatabase, findUserByEmail, getUserById, mutateDatabase } = require("./src/db");

const app = express();
const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 4173);
const publicDir = path.join(__dirname, "public");

const uploadStorage = multer.diskStorage({
  destination: async (_req, _file, callback) => {
    try {
      const dir = await ensureUploadsDir();
      callback(null, dir);
    } catch (error) {
      callback(error);
    }
  },
  filename: (_req, file, callback) => {
    const safeName = `${Date.now()}_${String(file.originalname || "upload").replace(/[^a-z0-9._-]+/gi, "_")}`;
    callback(null, safeName);
  },
});

const upload = multer({
  storage: uploadStorage,
  limits: {
    fileSize: 15 * 1024 * 1024,
  },
});

app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(attachUser);
app.use(express.static(publicDir));

const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const dashboardPayload = (user) => {
  const safeUser = ensureUserShape(user);
  return {
    user: sanitizeUser(safeUser),
    records: getRecordBuckets(safeUser),
    analysis: buildDashboard(safeUser),
    briefing: buildUserBriefing(safeUser),
  };
};

const buildActionEvent = (input = {}) => ({
  key: String(input.key || `event:${Date.now()}`),
  title: String(input.title || "SNS FinanceAI").trim(),
  body: String(input.body || "").trim(),
  kind: String(input.kind || "system").trim().toLowerCase(),
  level: String(input.level || "stable").trim().toLowerCase(),
  metadata: input.metadata || {},
});

const finalizeDashboard = async (userId, options = {}) => {
  const user = await processUserNotificationFlow(userId, {
    computeAnalysis: buildDashboard,
    actionEvent: options.actionEvent || null,
    includeSystem: options.includeSystem !== false,
  });

  return {
    ...dashboardPayload(user),
    ...(options.extra || {}),
  };
};

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "sns-financeai-system", date: new Date().toISOString() });
});

app.post("/api/auth/register", asyncHandler(async (req, res) => {
  const name = String(req.body.name || "").trim();
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");

  if (name.length < 2 || !email.includes("@") || password.length < 8) {
    res.status(400).json({ error: "Enter a valid name, email, and password with at least 8 characters." });
    return;
  }

  const existing = await findUserByEmail(email);
  if (existing) {
    res.status(409).json({ error: "An account with this email already exists." });
    return;
  }

  const passwordHash = await hashPassword(password);

  const user = await mutateDatabase((db, helpers) => {
    const newUser = {
      id: helpers.generateId("user"),
      name,
      email,
      passwordHash,
      createdAt: new Date().toISOString(),
      profile: {
        currency: "INR",
        cashReserve: 0,
        monthlySavingsTarget: 0,
        investmentReadiness: "beginner",
        riskComfort: "moderate",
        primaryGoalName: "",
        primaryGoalAmount: 0,
        goalTargetDate: "",
        emergencyTargetMonths: 6,
      },
      earnings: [],
      expenses: [],
      loans: [],
      transactions: [],
      purchasePlans: [],
      aiConversations: [],
      familyMembers: [],
      assets: [],
      recurringBills: [],
      documents: [],
      notifications: [],
      pushSubscriptions: [],
      notificationSettings: defaultNotificationSettings(email),
      modelState: {
        trainedAt: null,
        slope: 0,
        intercept: 0,
        observedMonths: 0,
        volatility: 0,
        confidence: 0,
        mae: 0,
        weights: {},
        languageModel: null,
        languageModelStale: true,
      },
    };

    db.users.push(newUser);
    return newUser;
  });

  const token = await createSession(user.id);
  setSessionCookie(res, token);
  res.status(201).json({ user: sanitizeUser(user) });
}));

app.post("/api/auth/login", asyncHandler(async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const user = await findUserByEmail(email);

  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    res.status(401).json({ error: "Incorrect email or password." });
    return;
  }

  const token = await createSession(user.id);
  setSessionCookie(res, token);
  res.json({ user: sanitizeUser(user) });
}));

app.post("/api/auth/logout", asyncHandler(async (req, res) => {
  if (req.authToken) {
    await mutateDatabase((db) => {
      db.sessions = db.sessions.filter((session) => session.tokenHash !== req.authToken.hash);
    });
  }

  clearSessionCookie(res);
  res.json({ ok: true });
}));

app.get("/api/me", asyncHandler(async (req, res) => {
  if (!req.user) {
    res.status(401).json({ error: "Not authenticated." });
    return;
  }

  const user = await getUserById(req.user.id);
  res.json({ user: sanitizeUser(user) });
}));

app.get("/api/dashboard", requireUser, asyncHandler(async (req, res) => {
  const result = await runRecurringAutomation(req.user.id);
  const payload = await finalizeDashboard(req.user.id, {
    actionEvent: result.created.length
      ? buildActionEvent({
          key: `automation:dashboard:${req.user.id}:${result.created.length}:${result.created[0]?.id || Date.now()}`,
          title: "Recurring automation executed",
          body: `${result.created.length} recurring bill transaction(s) were added automatically.`,
          kind: "system",
          level: "stable",
        })
      : null,
    extra: {
      automation: {
        createdCount: result.created.length,
      },
    },
  });
  res.json(payload);
}));

app.post("/api/profile", requireUser, asyncHandler(async (req, res) => {
  await saveUserProfile(req.user.id, req.body || {});
  const payload = await finalizeDashboard(req.user.id, {
    actionEvent: buildActionEvent({
      key: `profile:${req.user.id}:${Date.now()}`,
      title: "Profile updated",
      body: "Your reserve, risk, goal, and savings controls were updated.",
      kind: "message",
      level: "stable",
    }),
  });
  res.json(payload);
}));

app.post("/api/earnings", requireUser, asyncHandler(async (req, res) => {
  await createRecordFromInput(req.user.id, "earnings", req.body || {});
  const payload = await finalizeDashboard(req.user.id, {
    actionEvent: buildActionEvent({
      key: `earnings:${req.user.id}:${Date.now()}`,
      title: "Income source added",
      body: "SNS CFO updated your cash-flow model with the new earning source.",
      kind: "message",
      level: "stable",
    }),
  });
  res.status(201).json(payload);
}));

app.post("/api/expenses", requireUser, asyncHandler(async (req, res) => {
  await createRecordFromInput(req.user.id, "expenses", req.body || {});
  const payload = await finalizeDashboard(req.user.id, {
    actionEvent: buildActionEvent({
      key: `expenses:${req.user.id}:${Date.now()}`,
      title: "Expense added",
      body: "SNS CFO refreshed your spending controls with the new expense.",
      kind: "message",
      level: "stable",
    }),
  });
  res.status(201).json(payload);
}));

app.post("/api/loans", requireUser, asyncHandler(async (req, res) => {
  await createRecordFromInput(req.user.id, "loans", req.body || {});
  const payload = await finalizeDashboard(req.user.id, {
    actionEvent: buildActionEvent({
      key: `loans:${req.user.id}:${Date.now()}`,
      title: "Loan recorded",
      body: "Debt strategy and EMI pressure were recalculated.",
      kind: "message",
      level: "guarded",
    }),
  });
  res.status(201).json(payload);
}));

app.post("/api/transactions", requireUser, asyncHandler(async (req, res) => {
  await createRecordFromInput(req.user.id, "transactions", req.body || {});
  const payload = await finalizeDashboard(req.user.id, {
    actionEvent: buildActionEvent({
      key: `transactions:${req.user.id}:${Date.now()}`,
      title: "Transaction added",
      body: "The ledger, projections, and controls were refreshed.",
      kind: "message",
      level: "stable",
    }),
  });
  res.status(201).json(payload);
}));

app.post("/api/family-members", requireUser, asyncHandler(async (req, res) => {
  await createRecordFromInput(req.user.id, "familyMembers", req.body || {});
  const payload = await finalizeDashboard(req.user.id, {
    actionEvent: buildActionEvent({
      key: `family:${req.user.id}:${Date.now()}`,
      title: "Family member added",
      body: "Household ownership and rollups were refreshed.",
      kind: "message",
      level: "stable",
    }),
  });
  res.status(201).json(payload);
}));

app.post("/api/assets", requireUser, asyncHandler(async (req, res) => {
  await createRecordFromInput(req.user.id, "assets", req.body || {});
  const payload = await finalizeDashboard(req.user.id, {
    actionEvent: buildActionEvent({
      key: `assets:${req.user.id}:${Date.now()}`,
      title: "Net-worth item added",
      body: "Balance-sheet tracking was refreshed with the new asset or liability.",
      kind: "message",
      level: "stable",
    }),
  });
  res.status(201).json(payload);
}));

app.post("/api/recurring-bills", requireUser, asyncHandler(async (req, res) => {
  await createRecordFromInput(req.user.id, "recurringBills", req.body || {});
  const payload = await finalizeDashboard(req.user.id, {
    actionEvent: buildActionEvent({
      key: `recurring:${req.user.id}:${Date.now()}`,
      title: "Recurring bill added",
      body: "Recurring automation and future reminders were updated.",
      kind: "message",
      level: "stable",
    }),
  });
  res.status(201).json(payload);
}));

app.post("/api/automation/recurring-run", requireUser, asyncHandler(async (req, res) => {
  const result = await runRecurringAutomation(req.user.id);
  const payload = await finalizeDashboard(req.user.id, {
    actionEvent: buildActionEvent({
      key: `automation:manual:${req.user.id}:${result.created.length}:${Date.now()}`,
      title: "Recurring automation executed",
      body: result.created.length
        ? `${result.created.length} due bill transaction(s) were auto-recorded.`
        : "No due recurring bill needed automation right now.",
      kind: "system",
      level: result.created.length ? "stable" : "guarded",
    }),
    extra: {
      automation: {
        createdCount: result.created.length,
      },
    },
  });
  res.json(payload);
}));

app.post("/api/model/train", requireUser, asyncHandler(async (req, res) => {
  const result = await runLocalTrainingPipeline(req.user.id);
  const payload = await finalizeDashboard(req.user.id, {
    actionEvent: buildActionEvent({
      key: `train:${req.user.id}:${result.languageModel.trainedAt}`,
      title: "Local model training complete",
      body: `Training finished on ${result.languageModel.corpusSize} sample(s) with vocabulary ${result.languageModel.vocabularySize}.`,
      kind: "system",
      level: "stable",
    }),
    extra: {
      training: {
        trainedAt: result.languageModel.trainedAt,
        corpusSize: result.languageModel.corpusSize,
        vocabularySize: result.languageModel.vocabularySize,
        qualityScore: result.languageModel.qualityScore,
      },
    },
  });
  res.json(payload);
}));

app.get("/api/notifications/public-key", requireUser, asyncHandler(async (_req, res) => {
  const publicKey = await getWebPushPublicKey();
  res.json({ publicKey });
}));

app.post("/api/notifications/subscribe", requireUser, asyncHandler(async (req, res) => {
  await savePushSubscriptionForUser(req.user.id, req.body.subscription || req.body, {
    userAgent: req.get("user-agent") || "",
  });
  const payload = await finalizeDashboard(req.user.id, {
    actionEvent: buildActionEvent({
      key: `push:subscribed:${req.user.id}:${Date.now()}`,
      title: "Background alerts connected",
      body: "This device is now subscribed for browser push notifications.",
      kind: "system",
      level: "stable",
    }),
  });
  res.status(201).json(payload);
}));

app.post("/api/notifications/unsubscribe", requireUser, asyncHandler(async (req, res) => {
  await removePushSubscriptionForUser(req.user.id, String(req.body.endpoint || "").trim());
  const payload = await finalizeDashboard(req.user.id, {
    actionEvent: buildActionEvent({
      key: `push:unsubscribed:${req.user.id}:${Date.now()}`,
      title: "Background alerts removed",
      body: "This device was unsubscribed from browser push notifications.",
      kind: "system",
      level: "guarded",
    }),
  });
  res.json(payload);
}));

app.post("/api/notifications/read-all", requireUser, asyncHandler(async (req, res) => {
  const user = await markAllNotificationsReadForUser(req.user.id);
  res.json(dashboardPayload(user));
}));

app.post("/api/notification-settings", requireUser, asyncHandler(async (req, res) => {
  await updateUserNotificationSettings(req.user.id, req.body || {});
  const payload = await finalizeDashboard(req.user.id, {
    actionEvent: buildActionEvent({
      key: `notification-settings:${req.user.id}:${Date.now()}`,
      title: "Notification settings updated",
      body: "Push, email, SMS, and reminder preferences were saved.",
      kind: "system",
      level: "stable",
    }),
  });
  res.json(payload);
}));

app.post("/api/notifications/test", requireUser, asyncHandler(async (req, res) => {
  const user = await sendTestNotification(req.user.id, buildDashboard);
  res.json(dashboardPayload(user));
}));

app.post("/api/import/bank-statement", requireUser, upload.single("file"), asyncHandler(async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: "Upload a bank statement file." });
    return;
  }

  const imported = await importBankStatement(req.file, req.body || {});
  await saveImportedDocument(req.user.id, imported);
  const payload = await finalizeDashboard(req.user.id, {
    actionEvent: buildActionEvent({
      key: `import:statement:${req.user.id}:${Date.now()}`,
      title: "Statement imported",
      body: "The bank statement was parsed and added to your financial vault.",
      kind: "message",
      level: "stable",
    }),
  });
  res.status(201).json(payload);
}));

app.post("/api/import/receipt", requireUser, upload.single("file"), asyncHandler(async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: "Upload a receipt or bill file." });
    return;
  }

  const imported = await importReceiptOrBill(req.file, req.body || {});
  await saveImportedDocument(req.user.id, imported);
  const payload = await finalizeDashboard(req.user.id, {
    actionEvent: buildActionEvent({
      key: `import:receipt:${req.user.id}:${Date.now()}`,
      title: "Receipt or bill imported",
      body: "OCR and document parsing updated your records.",
      kind: "message",
      level: "stable",
    }),
  });
  res.status(201).json(payload);
}));

app.post("/api/ai/purchase-plan", requireUser, asyncHandler(async (req, res) => {
  const user = await getUserById(req.user.id);
  const plan = analyzePurchasePlan(user, req.body || {});
  await savePurchasePlan(req.user.id, plan);
  const payload = await finalizeDashboard(req.user.id, {
    actionEvent: buildActionEvent({
      key: `purchase-plan:${req.user.id}:${plan.id}`,
      title: "Purchase analysis ready",
      body: `${plan.itemName}: ${plan.summary}`,
      kind: "message",
      level: plan.verdict === "Delay this purchase" ? "guarded" : "stable",
    }),
    extra: { plan },
  });
  res.status(201).json(payload);
}));

app.post("/api/ai/chat", requireUser, asyncHandler(async (req, res) => {
  const message = String(req.body.message || req.body.prompt || "").trim();
  if (!message) {
    res.status(400).json({ error: "Enter a question for SNS AI." });
    return;
  }

  const user = await getUserById(req.user.id);
  const reply = answerChatQuery(user, message);
  await storeAiConversation(req.user.id, message, reply);
  const payload = await finalizeDashboard(req.user.id, {
    actionEvent: buildActionEvent({
      key: `ai-chat:${req.user.id}:${Date.now()}`,
      title: reply.headline || "SNS AI replied",
      body: reply.body || "A new CFO answer is ready.",
      kind: "message",
      level: "stable",
    }),
    extra: { reply },
  });
  res.json(payload);
}));

app.post("/api/ai/document-question", requireUser, asyncHandler(async (req, res) => {
  const documentId = String(req.body.documentId || "").trim();
  const question = String(req.body.question || "").trim();

  if (!documentId || !question) {
    res.status(400).json({ error: "Choose a document and enter your question." });
    return;
  }

  const user = await getUserById(req.user.id);
  const document = findDocumentById(user, documentId);
  if (!document) {
    res.status(404).json({ error: "Document not found." });
    return;
  }

  const reply = answerDocumentQuestion(document, question, "INR");
  await storeAiConversation(req.user.id, question, reply, {
    sourceDocumentId: documentId,
  });

  const payload = await finalizeDashboard(req.user.id, {
    actionEvent: buildActionEvent({
      key: `document-ai:${req.user.id}:${documentId}:${Date.now()}`,
      title: reply.headline || "Document answer ready",
      body: reply.body || "SNS AI analyzed the uploaded document.",
      kind: "message",
      level: "stable",
    }),
    extra: { reply },
  });
  res.json(payload);
}));

app.delete("/api/:bucket/:id", requireUser, asyncHandler(async (req, res) => {
  const bucket = String(req.params.bucket || "");

  if (![
    "earnings",
    "expenses",
    "loans",
    "transactions",
    "purchasePlans",
    "familyMembers",
    "assets",
    "recurringBills",
    "documents",
  ].includes(bucket)) {
    res.status(400).json({ error: "Unsupported record type." });
    return;
  }

  await deleteRecordById(req.user.id, bucket, req.params.id);
  const payload = await finalizeDashboard(req.user.id, {
    actionEvent: buildActionEvent({
      key: `delete:${req.user.id}:${bucket}:${req.params.id}:${Date.now()}`,
      title: "Record deleted",
      body: `${bucket} was removed and the dashboard was refreshed.`,
      kind: "message",
      level: "guarded",
    }),
  });
  res.json(payload);
}));

app.get(/.*/, (_req, res) => {
  res.sendFile(path.join(publicDir, "index.html"));
});

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({
    error: error && error.message ? error.message : "Unexpected server error.",
  });
});

let maintenanceRunning = false;

const runMaintenanceCycle = async () => {
  if (maintenanceRunning) return;
  maintenanceRunning = true;

  try {
    await runRecurringAutomationForAllUsers();
    await runNotificationMaintenance(buildDashboard);
  } finally {
    maintenanceRunning = false;
  }
};

ensureDatabase()
  .then(async () => {
    await ensureUploadsDir();
    await runMaintenanceCycle().catch((error) => {
      console.error("Maintenance bootstrap failed", error);
    });
    setInterval(() => {
      runMaintenanceCycle().catch((error) => {
        console.error("Maintenance interval failed", error);
      });
    }, 10 * 60 * 1000);
    app.listen(port, host, () => {
      console.log(`SNS FinanceAI system running at http://${host}:${port}`);
    });
  })
  .catch((error) => {
    console.error("Failed to initialize database", error);
    process.exit(1);
  });
