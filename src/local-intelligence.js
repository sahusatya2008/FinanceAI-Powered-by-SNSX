const stopWords = new Set([
  "a",
  "about",
  "after",
  "all",
  "an",
  "and",
  "any",
  "are",
  "as",
  "at",
  "be",
  "been",
  "before",
  "by",
  "for",
  "from",
  "have",
  "how",
  "i",
  "if",
  "in",
  "into",
  "is",
  "it",
  "my",
  "of",
  "on",
  "or",
  "our",
  "that",
  "the",
  "their",
  "this",
  "to",
  "was",
  "we",
  "with",
  "you",
  "your",
]);

const frequencyMap = {
  daily: 30,
  weekly: 4.33,
  biweekly: 2.17,
  monthly: 1,
  quarterly: 1 / 3,
  yearly: 1 / 12,
  one_time: 0,
};

const numberOrZero = (value) => {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
};

const average = (values = []) => {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
};

const stdDev = (values = []) => {
  if (!values.length) return 0;
  const mean = average(values);
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
};

const normalizeFrequency = (value) => {
  const key = String(value || "monthly").trim().toLowerCase().replace(/\s+/g, "_");
  return frequencyMap[key] ? key : "monthly";
};

const toMonthlyAmount = (amount, frequency) => numberOrZero(amount) * (frequencyMap[normalizeFrequency(frequency)] || 1);

const parseDate = (value) => {
  const raw = String(value || "").trim();
  if (!raw) return "";

  const slash = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (slash) {
    const day = Number(slash[1]);
    const month = Number(slash[2]);
    const year = Number(slash[3].length === 2 ? `20${slash[3]}` : slash[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (!Number.isNaN(date.getTime())) return date.toISOString().slice(0, 10);
  }

  const direct = new Date(raw);
  if (!Number.isNaN(direct.getTime())) return direct.toISOString().slice(0, 10);

  return "";
};

const addMonths = (dateString, count) => {
  const base = new Date(parseDate(dateString) || Date.now());
  const shifted = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + count, base.getUTCDate()));
  return shifted.toISOString().slice(0, 10);
};

const addFrequencyStep = (dateString, frequency) => {
  const base = new Date(parseDate(dateString) || Date.now());
  const key = normalizeFrequency(frequency);

  if (key === "weekly") {
    return new Date(base.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  }

  if (key === "biweekly") {
    return new Date(base.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  }

  if (key === "daily") {
    return new Date(base.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  }

  if (key === "quarterly") return addMonths(base.toISOString(), 3);
  if (key === "yearly") return addMonths(base.toISOString(), 12);
  return addMonths(base.toISOString(), 1);
};

const formatCurrency = (value, currency = "INR") =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(numberOrZero(value));

const tokenize = (text) =>
  String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 2 && !stopWords.has(token));

const normalizeMerchant = (text) =>
  String(text || "")
    .toLowerCase()
    .replace(/\b(upi|imps|neft|rtgs|pos|ecom|txn|ref|utr|via|transfer|payment|debit|credit|auto|generated|from|bill)\b/g, " ")
    .replace(/[0-9]/g, " ")
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const unique = (values) => [...new Set(values)];

const textOverlapScore = (left, right) => {
  const leftTokens = new Set(tokenize(left));
  const rightTokens = new Set(tokenize(right));
  if (!leftTokens.size || !rightTokens.size) return 0;

  let score = 0;
  leftTokens.forEach((token) => {
    if (rightTokens.has(token)) score += 1;
  });
  return score;
};

const collectTrainingSamples = (user) => {
  const samples = [];
  const rawTexts = [];

  const pushSample = (text, category, source, amount = 0, metadata = {}) => {
    const cleanText = String(text || "").trim();
    if (!cleanText) return;

    samples.push({
      text: cleanText,
      category: String(category || "general").trim().toLowerCase(),
      source,
      amount: numberOrZero(amount),
      merchant: normalizeMerchant(metadata.merchant || cleanText),
      kind: String(metadata.kind || "").trim().toLowerCase(),
      date: parseDate(metadata.date),
    });
    rawTexts.push(cleanText);
  };

  user.earnings.forEach((record) => {
    pushSample(`${record.source} ${record.type || ""}`, "income", "earnings", record.amount, {
      date: record.nextDate,
      kind: "income",
      merchant: record.source,
    });
  });

  user.expenses.forEach((record) => {
    pushSample(`${record.label} ${record.category || ""} ${record.notes || ""}`, record.category, "expenses", record.amount, {
      date: record.dueDate,
      kind: "expense",
      merchant: record.label,
    });
  });

  user.recurringBills.forEach((record) => {
    pushSample(`${record.label} ${record.category || ""} recurring bill`, record.category, "recurring", record.amount, {
      date: record.nextDueDate,
      kind: "expense",
      merchant: record.label,
    });
  });

  user.loans.forEach((loan) => {
    pushSample(`${loan.lender} loan emi repayment`, "debt", "loans", loan.balance || loan.principal, {
      date: loan.startDate,
      kind: "expense",
      merchant: loan.lender,
    });
  });

  user.assets.forEach((asset) => {
    pushSample(`${asset.label} ${asset.category || ""} ${asset.kind}`, asset.category || asset.kind, "assets", asset.currentValue, {
      merchant: asset.label,
    });
  });

  user.transactions.forEach((tx) => {
    pushSample(`${tx.notes || ""} ${tx.category || ""}`, tx.category, "transactions", tx.amount, {
      date: tx.date,
      kind: tx.kind,
      merchant: tx.notes,
    });
  });

  user.documents.forEach((doc) => {
    if (doc.extractedText) {
      rawTexts.push(doc.extractedText.slice(0, 5000));
    }
  });

  user.aiConversations.forEach((item) => {
    pushSample(`${item.prompt} ${item.reply?.headline || ""} ${item.reply?.body || ""}`, "advisor", "ai_conversations");
  });

  return { samples, rawTexts };
};

const buildTermModel = (texts) => {
  const tokenCounts = new Map();
  const phraseCounts = new Map();

  texts.forEach((text) => {
    const tokens = tokenize(text);
    tokens.forEach((token) => {
      tokenCounts.set(token, (tokenCounts.get(token) || 0) + 1);
    });

    for (let index = 0; index < tokens.length - 1; index += 1) {
      const phrase = `${tokens[index]} ${tokens[index + 1]}`;
      phraseCounts.set(phrase, (phraseCounts.get(phrase) || 0) + 1);
    }
  });

  return {
    topTokens: [...tokenCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([token, count]) => ({ token, count })),
    topPhrases: [...phraseCounts.entries()]
      .filter(([, count]) => count > 1)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([phrase, count]) => ({ phrase, count })),
    vocabularySize: tokenCounts.size,
  };
};

const buildCategoryLexicon = (samples) => {
  const byCategory = new Map();

  samples.forEach((sample) => {
    const category = sample.category || "general";
    const categoryMap = byCategory.get(category) || new Map();
    tokenize(sample.text).forEach((token) => {
      categoryMap.set(token, (categoryMap.get(token) || 0) + 1);
    });
    byCategory.set(category, categoryMap);
  });

  return [...byCategory.entries()]
    .map(([category, counts]) => ({
      category,
      keywords: [...counts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([token]) => token),
    }))
    .sort((a, b) => a.category.localeCompare(b.category));
};

const buildMerchantProfiles = (samples) => {
  const merchants = new Map();

  samples.forEach((sample) => {
    const merchant = normalizeMerchant(sample.merchant || sample.text);
    if (!merchant) return;
    const profile = merchants.get(merchant) || {
      merchant,
      count: 0,
      amounts: [],
      categories: new Map(),
    };
    profile.count += 1;
    if (sample.amount > 0) profile.amounts.push(sample.amount);
    profile.categories.set(sample.category, (profile.categories.get(sample.category) || 0) + 1);
    merchants.set(merchant, profile);
  });

  return [...merchants.values()]
    .map((profile) => ({
      merchant: profile.merchant,
      count: profile.count,
      averageAmount: average(profile.amounts),
      amountStdDev: stdDev(profile.amounts),
      topCategory: [...profile.categories.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "general",
    }))
    .sort((a, b) => b.count - a.count || b.averageAmount - a.averageAmount)
    .slice(0, 20);
};

const buildCategoryProfiles = (samples) => {
  const categories = new Map();

  samples.forEach((sample) => {
    const key = String(sample.category || "general");
    const profile = categories.get(key) || { category: key, amounts: [], count: 0 };
    profile.count += 1;
    if (sample.amount > 0) profile.amounts.push(sample.amount);
    categories.set(key, profile);
  });

  return [...categories.values()]
    .map((profile) => ({
      category: profile.category,
      count: profile.count,
      averageAmount: average(profile.amounts),
      amountStdDev: stdDev(profile.amounts),
    }))
    .sort((a, b) => b.count - a.count);
};

function trainUserLanguageModel(user) {
  const { samples, rawTexts } = collectTrainingSamples(user);
  const termModel = buildTermModel(rawTexts);
  const categoryLexicon = buildCategoryLexicon(samples);
  const merchantProfiles = buildMerchantProfiles(samples);
  const categoryProfiles = buildCategoryProfiles(samples);
  const qualityScore = Math.min(96, Math.max(18, Math.round(
    20
    + Math.min(samples.length, 120) * 0.35
    + Math.min(termModel.vocabularySize, 350) * 0.08
    + Math.min(merchantProfiles.length, 20) * 1.3
  )));

  return {
    modelType: "Local financial language model",
    trainedAt: new Date().toISOString(),
    corpusSize: samples.length,
    rawTextCount: rawTexts.length,
    vocabularySize: termModel.vocabularySize,
    qualityScore,
    topTokens: termModel.topTokens,
    topPhrases: termModel.topPhrases,
    categoryLexicon,
    merchantProfiles,
    categoryProfiles,
  };
}

const dateWithinRange = (date, start, end) => {
  const normalized = parseDate(date);
  return Boolean(normalized && normalized >= start && normalized <= end);
};

const datesDiffDays = (left, right) => {
  const leftDate = new Date(parseDate(left) || Date.now());
  const rightDate = new Date(parseDate(right) || Date.now());
  return Math.round(Math.abs(leftDate.getTime() - rightDate.getTime()) / (24 * 60 * 60 * 1000));
};

const amountClose = (left, right, tolerance = 0.1) => {
  const a = numberOrZero(left);
  const b = numberOrZero(right);
  const max = Math.max(a, b, 1);
  return Math.abs(a - b) <= Math.max(25, max * tolerance);
};

const generateExpectedRecords = (user, startDate, endDate) => {
  const expected = [];

  user.recurringBills.forEach((bill) => {
    let cursor = parseDate(bill.nextDueDate);
    let guard = 0;
    while (cursor && cursor <= endDate && guard < 36) {
      if (cursor >= startDate) {
        expected.push({
          type: "recurring bill",
          label: bill.label,
          category: bill.category || "utilities",
          amount: numberOrZero(bill.amount),
          date: cursor,
        });
      }
      cursor = addFrequencyStep(cursor, bill.frequency);
      guard += 1;
    }
  });

  user.earnings.forEach((earning) => {
    let cursor = parseDate(earning.nextDate);
    let guard = 0;
    while (cursor && cursor <= endDate && guard < 24) {
      if (cursor >= startDate) {
        expected.push({
          type: "income",
          label: earning.source,
          category: "income",
          amount: numberOrZero(earning.amount),
          date: cursor,
        });
      }
      cursor = addFrequencyStep(cursor, earning.frequency);
      guard += 1;
    }
  });

  user.loans.forEach((loan) => {
    const base = parseDate(loan.startDate);
    if (!base) return;

    let cursor = base;
    let guard = 0;
    while (cursor <= endDate && guard < 120) {
      if (cursor >= startDate) {
        const monthlyRate = Math.max(0, numberOrZero(loan.annualRate)) / 1200;
        const months = Math.max(1, Math.round(numberOrZero(loan.remainingMonths || loan.termMonths || 1)));
        const principal = numberOrZero(loan.balance || loan.principal);
        const amount = monthlyRate === 0
          ? principal / months
          : (principal * monthlyRate) / (1 - Math.pow(1 + monthlyRate, -months));

        expected.push({
          type: "loan emi",
          label: loan.lender,
          category: "debt",
          amount,
          date: cursor,
        });
      }
      cursor = addMonths(cursor, 1);
      guard += 1;
    }
  });

  return expected
    .filter((item) => item.date >= startDate && item.date <= endDate)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
};

const matchExpectedToTransaction = (expected, transactions) =>
  transactions.find((tx) =>
    amountClose(expected.amount, tx.amount, expected.type === "income" ? 0.18 : 0.12)
    && datesDiffDays(expected.date, tx.date) <= (expected.type === "income" ? 4 : 3)
    && (
      textOverlapScore(expected.label, tx.description || tx.notes || tx.merchant || "")
      || String(tx.category || "").toLowerCase() === String(expected.category || "").toLowerCase()
      || (expected.type === "income" && tx.kind === "income")
      || (expected.type !== "income" && tx.kind !== "income")
    )
  );

function buildStatementReconciliation(user, currency = "INR", trainedModel = null) {
  const statements = user.documents
    .filter((doc) => doc.documentType === "bank_statement" && Array.isArray(doc.transactions) && doc.transactions.length)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

  if (!statements.length) {
    return {
      status: "No bank statement imported yet.",
      statementCount: 0,
      coverageRatio: 0,
      duplicateCandidates: [],
      missingExpected: [],
      unmatchedTransactions: [],
      reports: [],
      formattedCoverageRatio: "0%",
    };
  }

  const reports = statements.slice(0, 4).map((doc) => {
    const ordered = [...doc.transactions].sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const startDate = ordered[0]?.date || "";
    const endDate = ordered[ordered.length - 1]?.date || "";
    const expected = generateExpectedRecords(user, startDate, endDate);
    const ledgerNonStatement = user.transactions.filter((tx) => tx.sourceDocumentId !== doc.id);

    const duplicateCandidates = ordered
      .map((tx) => {
        const match = ledgerNonStatement.find((ledgerTx) =>
          amountClose(tx.amount, ledgerTx.amount, 0.02)
          && datesDiffDays(tx.date, ledgerTx.date) <= 1
          && tx.kind === ledgerTx.kind
        );

        if (!match) return null;
        return {
          statementDate: tx.date,
          statementDescription: tx.description || "Statement transaction",
          amount: tx.amount,
          formattedAmount: formatCurrency(tx.amount, currency),
          ledgerDate: match.date,
          ledgerNotes: match.notes || match.category || "Ledger record",
        };
      })
      .filter(Boolean)
      .slice(0, 6);

    const missingExpected = expected
      .filter((item) => !matchExpectedToTransaction(item, ordered))
      .slice(0, 6)
      .map((item) => ({
        ...item,
        formattedAmount: formatCurrency(item.amount, currency),
      }));

    const unmatchedTransactions = ordered
      .filter((tx) => {
        if (tx.kind === "income") return false;
        if (matchExpectedToTransaction({
          type: "expense",
          label: tx.description || tx.merchant || "",
          category: tx.category,
          amount: tx.amount,
          date: tx.date,
        }, expected.map((item) => ({
          date: item.date,
          amount: item.amount,
          category: item.category,
          kind: item.type === "income" ? "income" : "expense",
          description: item.label,
        })))) {
          return false;
        }

        if (trainedModel?.merchantProfiles?.some((merchant) => merchant.merchant === normalizeMerchant(tx.description || tx.merchant) && merchant.count >= 2)) {
          return false;
        }

        return true;
      })
      .slice(0, 6)
      .map((tx) => ({
        ...tx,
        formattedAmount: formatCurrency(tx.amount, currency),
      }));

    const matchedCount = Math.max(0, expected.length - missingExpected.length);
    const coverageRatio = expected.length ? matchedCount / expected.length : 1;

    return {
      documentId: doc.id,
      label: doc.label,
      startDate,
      endDate,
      expectedCount: expected.length,
      matchedCount,
      coverageRatio,
      formattedCoverageRatio: `${Math.round(coverageRatio * 100)}%`,
      duplicateCandidates,
      missingExpected,
      unmatchedTransactions,
      transactionCount: ordered.length,
    };
  });

  const duplicateCandidates = reports.flatMap((report) => report.duplicateCandidates).slice(0, 8);
  const missingExpected = reports.flatMap((report) => report.missingExpected).slice(0, 8);
  const unmatchedTransactions = reports.flatMap((report) => report.unmatchedTransactions).slice(0, 8);
  const coverageRatio = average(reports.map((report) => report.coverageRatio));

  return {
    status: missingExpected.length || unmatchedTransactions.length
      ? "Reconciliation found items that need review."
      : "Statements are largely aligned with configured flows.",
    statementCount: reports.length,
    coverageRatio,
    formattedCoverageRatio: `${Math.round(coverageRatio * 100)}%`,
    duplicateCandidates,
    missingExpected,
    unmatchedTransactions,
    reports,
  };
}

function buildAnomalyReport(user, currency = "INR", trainedModel = null, reconciliation = null, metrics = {}) {
  const recentTransactions = [...user.transactions]
    .sort((a, b) => String(b.date || b.createdAt).localeCompare(String(a.date || a.createdAt)))
    .slice(0, 60);

  const merchantBaseline = new Map((trainedModel?.merchantProfiles || []).map((item) => [item.merchant, item]));
  const categoryBaseline = new Map((trainedModel?.categoryProfiles || []).map((item) => [item.category, item]));
  const anomalies = [];

  recentTransactions.forEach((tx) => {
    const merchant = normalizeMerchant(tx.notes || tx.category || "");
    const merchantProfile = merchantBaseline.get(merchant);
    const categoryProfile = categoryBaseline.get(String(tx.category || "general"));
    const amount = numberOrZero(tx.amount);

    if (tx.kind !== "income" && merchantProfile && merchantProfile.count >= 3) {
      const threshold = merchantProfile.averageAmount + Math.max(merchantProfile.amountStdDev * 2.4, merchantProfile.averageAmount * 0.55, 1500);
      if (amount > threshold) {
        anomalies.push({
          severity: amount > threshold * 1.35 ? "critical" : "guarded",
          title: "Merchant amount spike",
          detail: `${tx.notes || tx.category || "Transaction"} is much higher than the normal pattern for this merchant.`,
          amount,
          formattedAmount: formatCurrency(amount, currency),
          date: tx.date,
        });
      }
    }

    if (tx.kind !== "income" && (!merchantProfile || merchantProfile.count < 2) && amount > Math.max(5000, numberOrZero(metrics.monthlyIncome) * 0.12)) {
      anomalies.push({
        severity: amount > Math.max(15000, numberOrZero(metrics.monthlyIncome) * 0.22) ? "critical" : "guarded",
        title: "New large merchant",
        detail: `${tx.notes || tx.category || "This expense"} is large and does not match a trained merchant pattern yet.`,
        amount,
        formattedAmount: formatCurrency(amount, currency),
        date: tx.date,
      });
    }

    if (tx.kind !== "income" && categoryProfile && categoryProfile.count >= 4) {
      const threshold = categoryProfile.averageAmount + Math.max(categoryProfile.amountStdDev * 2.8, categoryProfile.averageAmount * 0.75, 2000);
      if (amount > threshold) {
        anomalies.push({
          severity: "guarded",
          title: "Category outlier",
          detail: `${tx.notes || tx.category || "This expense"} is well above the normal range for ${tx.category || "this category"}.`,
          amount,
          formattedAmount: formatCurrency(amount, currency),
          date: tx.date,
        });
      }
    }
  });

  (reconciliation?.duplicateCandidates || []).slice(0, 4).forEach((item) => {
    anomalies.push({
      severity: "guarded",
      title: "Possible duplicate record",
      detail: `${item.statementDescription} may already exist in the ledger as a manual or auto record.`,
      amount: item.amount,
      formattedAmount: item.formattedAmount,
      date: item.statementDate,
    });
  });

  (reconciliation?.missingExpected || []).slice(0, 4).forEach((item) => {
    anomalies.push({
      severity: "guarded",
      title: "Missing expected flow",
      detail: `${item.label} was expected in the statement period but was not clearly matched.`,
      amount: item.amount,
      formattedAmount: item.formattedAmount,
      date: item.date,
    });
  });

  if (numberOrZero(metrics.netMonthly) < 0) {
    anomalies.push({
      severity: "critical",
      title: "Negative monthly cash flow",
      detail: "The household is currently running a negative monthly surplus.",
      amount: Math.abs(numberOrZero(metrics.netMonthly)),
      formattedAmount: formatCurrency(Math.abs(numberOrZero(metrics.netMonthly)), currency),
      date: "",
    });
  }

  if (numberOrZero(metrics.reserveGap) > 0) {
    anomalies.push({
      severity: numberOrZero(metrics.reserveGap) > numberOrZero(metrics.reserveTarget) * 0.4 ? "guarded" : "stable",
      title: "Reserve shortfall",
      detail: "Emergency reserve is still below the target buffer.",
      amount: numberOrZero(metrics.reserveGap),
      formattedAmount: formatCurrency(numberOrZero(metrics.reserveGap), currency),
      date: "",
    });
  }

  const deduped = [];
  const seen = new Set();
  anomalies
    .sort((a, b) => {
      const severityRank = { critical: 3, guarded: 2, stable: 1 };
      return (severityRank[b.severity] || 0) - (severityRank[a.severity] || 0) || numberOrZero(b.amount) - numberOrZero(a.amount);
    })
    .forEach((item) => {
      const key = `${item.title}:${item.detail}:${item.date}:${Math.round(numberOrZero(item.amount))}`;
      if (seen.has(key)) return;
      seen.add(key);
      deduped.push(item);
    });

  return {
    count: deduped.length,
    criticalCount: deduped.filter((item) => item.severity === "critical").length,
    status: deduped.length ? "Review the flagged transactions and system gaps." : "No strong anomaly signal right now.",
    recent: deduped.slice(0, 8),
  };
}

module.exports = {
  buildAnomalyReport,
  buildStatementReconciliation,
  trainUserLanguageModel,
};
