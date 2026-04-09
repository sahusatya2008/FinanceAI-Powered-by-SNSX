const { answerDocumentQuestion } = require("./document-engine");
const { buildAnomalyReport, buildStatementReconciliation, trainUserLanguageModel } = require("./local-intelligence");
const { ensureNotificationState, sanitizeNotificationSettings, sanitizeNotifications } = require("./notification-engine");
const { clone, generateId, mutateDatabase } = require("./db");

const frequencyMap = {
  daily: 30,
  weekly: 4.33,
  biweekly: 2.17,
  monthly: 1,
  quarterly: 1 / 3,
  yearly: 1 / 12,
  one_time: 0,
};

const defaultProfile = {
  currency: "INR",
  cashReserve: 0,
  monthlySavingsTarget: 0,
  investmentReadiness: "beginner",
  riskComfort: "moderate",
  primaryGoalName: "",
  primaryGoalAmount: 0,
  goalTargetDate: "",
  emergencyTargetMonths: 6,
};

const localeByCurrency = {
  EUR: "en-IE",
  GBP: "en-GB",
  INR: "en-IN",
  USD: "en-US",
};

const numberOrZero = (value) => {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
};

const normalizeFrequency = (value) => {
  const key = String(value || "monthly").trim().toLowerCase().replace(/\s+/g, "_");
  return frequencyMap[key] ? key : "monthly";
};

const isoToday = () => new Date().toISOString().slice(0, 10);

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
    const shifted = new Date(base.getTime() + 7 * 24 * 60 * 60 * 1000);
    return shifted.toISOString().slice(0, 10);
  }

  if (key === "biweekly") {
    const shifted = new Date(base.getTime() + 14 * 24 * 60 * 60 * 1000);
    return shifted.toISOString().slice(0, 10);
  }

  if (key === "daily") {
    const shifted = new Date(base.getTime() + 24 * 60 * 60 * 1000);
    return shifted.toISOString().slice(0, 10);
  }

  if (key === "quarterly") return addMonths(base.toISOString(), 3);
  if (key === "yearly") return addMonths(base.toISOString(), 12);
  return addMonths(base.toISOString(), 1);
};

const toMonthlyAmount = (amount, frequency) => numberOrZero(amount) * (frequencyMap[normalizeFrequency(frequency)] || 1);

const formatCurrency = (value, currency = "INR") => {
  const amount = numberOrZero(value);

  try {
    return new Intl.NumberFormat(localeByCurrency[currency] || "en-IN", {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `Rs ${Math.round(amount).toLocaleString("en-IN")}`;
  }
};

const formatPercent = (value) => `${(numberOrZero(value) * 100).toFixed(0)}%`;

const monthlyPayment = (principal, annualRate, months) => {
  const safePrincipal = Math.max(0, numberOrZero(principal));
  const safeMonths = Math.max(1, Math.round(numberOrZero(months) || 1));
  const monthlyRate = Math.max(0, numberOrZero(annualRate)) / 1200;

  if (monthlyRate === 0) {
    return safePrincipal / safeMonths;
  }

  return (safePrincipal * monthlyRate) / (1 - Math.pow(1 + monthlyRate, -safeMonths));
};

const principalFromPayment = (payment, annualRate, months) => {
  const safePayment = Math.max(0, numberOrZero(payment));
  const safeMonths = Math.max(1, Math.round(numberOrZero(months) || 1));
  const monthlyRate = Math.max(0, numberOrZero(annualRate)) / 1200;

  if (monthlyRate === 0) {
    return safePayment * safeMonths;
  }

  return safePayment * ((1 - Math.pow(1 + monthlyRate, -safeMonths)) / monthlyRate);
};

const getLoanPayment = (loan) => {
  const balance = numberOrZero(loan.balance || loan.principal);
  const months = numberOrZero(loan.remainingMonths || loan.termMonths || 1);
  return monthlyPayment(balance, loan.annualRate, months);
};

const getMonthKey = (input) => {
  const date = new Date(input || Date.now());
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
};

const createEmptySeries = (months = 12) => {
  const series = [];
  const now = new Date();

  for (let index = months - 1; index >= 0; index -= 1) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - index, 1));
    series.push({
      month: `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`,
      income: 0,
      expenses: 0,
      loanPayments: 0,
      net: 0,
    });
  }

  return series;
};

const linearRegression = (values) => {
  if (!values.length) return { slope: 0, intercept: 0 };
  if (values.length === 1) return { slope: 0, intercept: values[0] };

  const xs = values.map((_value, index) => index);
  const meanX = xs.reduce((sum, value) => sum + value, 0) / xs.length;
  const meanY = values.reduce((sum, value) => sum + value, 0) / values.length;

  let numerator = 0;
  let denominator = 0;

  xs.forEach((x, index) => {
    numerator += (x - meanX) * (values[index] - meanY);
    denominator += (x - meanX) ** 2;
  });

  const slope = denominator === 0 ? 0 : numerator / denominator;
  const intercept = meanY - slope * meanX;
  return { slope, intercept };
};

const stdDev = (values) => {
  if (!values.length) return 0;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
};

const average = (values) => {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
};

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const addDays = (dateString, count) => {
  const base = new Date(parseDate(dateString) || Date.now());
  const shifted = new Date(base.getTime() + count * 24 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
};

const computeEwma = (values, alpha = 0.42) => {
  if (!values.length) return 0;

  return values.reduce((ema, value, index) => (
    index === 0 ? value : alpha * value + (1 - alpha) * ema
  ), 0);
};

const weightedAverage = (values) => {
  if (!values.length) return 0;

  const weighted = values.reduce((acc, value, index) => {
    const weight = index + 1;
    acc.total += value * weight;
    acc.weight += weight;
    return acc;
  }, { total: 0, weight: 0 });

  return weighted.weight ? weighted.total / weighted.weight : 0;
};

const getMonthNumber = (monthKey) => Number(String(monthKey || "").split("-")[1] || 0);

const buildSeasonalOffsets = (series) => {
  const values = series.map((entry) => entry.net);
  const baseline = average(values);
  const groups = new Map();

  series.forEach((entry) => {
    const monthNumber = getMonthNumber(entry.month);
    const bucket = groups.get(monthNumber) || [];
    bucket.push(entry.net);
    groups.set(monthNumber, bucket);
  });

  return [...groups.entries()].reduce((acc, [monthNumber, bucket]) => {
    acc[monthNumber] = average(bucket) - baseline;
    return acc;
  }, {});
};

const trainLocalPredictionModel = (monthlySeries, metrics) => {
  const values = monthlySeries.map((entry) => entry.net);
  const regression = linearRegression(values);
  const volatility = stdDev(values);
  const ewma = computeEwma(values);
  const trailingAverage = weightedAverage(values.slice(-3));
  const structuralNet = metrics.monthlyIncome - metrics.monthlyExpenses - metrics.monthlyDebt;
  const seasonalOffsets = buildSeasonalOffsets(monthlySeries);
  const dataFactor = clamp(values.length / 12, 0.2, 1);
  const recurringFactor = metrics.monthlyIncome > 0 || metrics.monthlyExpenses > 0 ? 1 : 0.6;

  const weights = {
    trend: 0.26 + dataFactor * 0.08,
    momentum: 0.22,
    trailing: 0.16,
    structural: 0.24 * recurringFactor,
    seasonal: values.length >= 6 ? 0.12 : 0.06,
  };

  const totalWeight = Object.values(weights).reduce((sum, value) => sum + value, 0) || 1;
  Object.keys(weights).forEach((key) => {
    weights[key] /= totalWeight;
  });

  const predictAt = (step) => {
    const regressionPoint = regression.intercept + regression.slope * (values.length - 1 + step);
    const futureDate = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + step, 1));
    const seasonal = seasonalOffsets[futureDate.getUTCMonth() + 1] || 0;
    const momentumProjection = ewma + regression.slope * step * 0.7;
    const trailingProjection = trailingAverage + regression.slope * step * 0.4;

    return (
      regressionPoint * weights.trend
      + momentumProjection * weights.momentum
      + trailingProjection * weights.trailing
      + structuralNet * weights.structural
      + seasonal * weights.seasonal
    );
  };

  const backtestErrors = [];
  for (let index = 3; index < values.length; index += 1) {
    const history = values.slice(0, index);
    const historyRegression = linearRegression(history);
    const historyEwma = computeEwma(history);
    const historyTrailing = weightedAverage(history.slice(-3));
    const projected = (
      (historyRegression.intercept + historyRegression.slope * index) * weights.trend
      + historyEwma * weights.momentum
      + historyTrailing * weights.trailing
      + average(history) * weights.structural
    );
    backtestErrors.push(Math.abs(projected - values[index]));
  }

  const mae = average(backtestErrors);
  const scale = Math.max(1000, average(values.map((value) => Math.abs(value))), Math.abs(structuralNet));
  const confidence = clamp(
    Math.round(88 - (mae / scale) * 36 - (volatility / scale) * 18 + dataFactor * 10),
    32,
    95
  );

  return {
    modelType: "Local ensemble forecasting layer",
    regression,
    ewma,
    trailingAverage,
    structuralNet,
    seasonalOffsets,
    weights,
    volatility,
    observedMonths: monthlySeries.length,
    mae,
    confidence,
    predictAt,
  };
};

const ensureUserShape = (user) => {
  if (!user) return user;

  user.profile = {
    ...defaultProfile,
    ...(user.profile || {}),
    currency: "INR",
  };

  [
    "earnings",
    "expenses",
    "loans",
    "transactions",
    "purchasePlans",
    "aiConversations",
    "familyMembers",
    "assets",
    "recurringBills",
    "documents",
  ].forEach((bucket) => {
    if (!Array.isArray(user[bucket])) user[bucket] = [];
  });

  ensureNotificationState(user);

  user.modelState = {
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
    ...(user.modelState || {}),
  };

  return user;
};

const getPrimaryOwnerId = () => "primary";

const resolveOwnerId = (record) => String(record.ownerId || getPrimaryOwnerId());

const getFamilyMembers = (user) => [
  { id: getPrimaryOwnerId(), name: user.name, relation: "Primary account" },
  ...user.familyMembers.map((member) => ({
    id: member.id,
    name: member.name,
    relation: member.relation || "Family",
  })),
];

const getInvestmentSnapshot = (user, currency) => {
  const investedCapital = user.transactions
    .filter((tx) => tx.kind === "investment")
    .reduce((sum, tx) => sum + numberOrZero(tx.amount), 0);

  const gains = user.transactions
    .filter((tx) => tx.kind === "investment_gain")
    .reduce((sum, tx) => sum + numberOrZero(tx.amount), 0);

  const currentValue = investedCapital + gains;
  const returnRatio = investedCapital > 0 ? gains / investedCapital : 0;

  return {
    investedCapital,
    gains,
    currentValue,
    returnRatio,
    formattedInvestedCapital: formatCurrency(investedCapital, currency),
    formattedGains: formatCurrency(gains, currency),
    formattedCurrentValue: formatCurrency(currentValue, currency),
    formattedReturnRatio: formatPercent(returnRatio),
  };
};

const buildMonthlySeries = (user) => {
  ensureUserShape(user);
  const series = createEmptySeries(12);
  const seriesMap = new Map(series.map((entry) => [entry.month, entry]));

  const recurringIncome = user.earnings.reduce((sum, record) => sum + toMonthlyAmount(record.amount, record.frequency), 0);
  const recurringExpenses = user.expenses.reduce((sum, record) => sum + toMonthlyAmount(record.amount, record.frequency), 0);
  const recurringLoans = user.loans.reduce((sum, loan) => sum + getLoanPayment(loan), 0);
  const recurringBills = user.recurringBills.reduce((sum, bill) => sum + toMonthlyAmount(bill.amount, bill.frequency), 0);

  series.forEach((entry) => {
    entry.income += recurringIncome;
    entry.expenses += recurringExpenses + recurringBills;
    entry.loanPayments += recurringLoans;
  });

  user.transactions.forEach((tx) => {
    const bucket = seriesMap.get(getMonthKey(tx.date));
    if (!bucket) return;

    const amount = numberOrZero(tx.amount);
    if (["income", "loan_inflow", "refund", "investment_gain"].includes(tx.kind)) {
      bucket.income += amount;
      return;
    }

    if (tx.kind === "loan_payment") {
      bucket.loanPayments += amount;
      return;
    }

    bucket.expenses += amount;
  });

  return series.map((entry) => ({
    ...entry,
    totalOutflow: entry.expenses + entry.loanPayments,
    net: entry.income - entry.expenses - entry.loanPayments,
  }));
};

const buildBehaviorSignals = (user, metrics, currency) => {
  const spendByCategory = {};

  [
    ...user.expenses,
    ...user.recurringBills,
    ...user.transactions.filter((tx) => !["income", "refund", "loan_inflow", "investment_gain"].includes(tx.kind)),
  ].forEach((item) => {
    const category = String(item.category || item.label || "general").toLowerCase();
    spendByCategory[category] = (spendByCategory[category] || 0) + numberOrZero(item.amount);
  });

  const topCategories = Object.entries(spendByCategory)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([category, total]) => ({
      category,
      total,
      formattedTotal: formatCurrency(total, currency),
    }));

  const alerts = [];
  if (metrics.expenseRatio > 0.72) alerts.push("Core outflow is consuming most monthly inflow.");
  if (metrics.debtRatio > 0.35) alerts.push("Debt pressure is too high for comfortable flexibility.");
  if (metrics.runwayMonths < 2) alerts.push("Cash runway is below two months.");
  if (metrics.investmentReadiness === "Reserve first") alerts.push("Liquidity should improve before heavier investing.");
  if (!topCategories.length) alerts.push("Add more records to sharpen behavior learning.");

  return { alerts, topCategories };
};

const buildLoanInsights = (user, metrics, currency) => {
  if (!user.loans.length) {
    return {
      totalBalance: 0,
      monthlyDebtLoad: 0,
      strategy: "No loans recorded.",
      actions: [
        "Keep future EMI under the system limit.",
        "Use purchase planning before adding debt.",
      ],
      rankedLoans: [],
    };
  }

  const rankedLoans = user.loans
    .map((loan) => ({
      id: loan.id,
      ownerId: resolveOwnerId(loan),
      lender: loan.lender,
      balance: numberOrZero(loan.balance || loan.principal),
      annualRate: numberOrZero(loan.annualRate),
      monthlyPayment: getLoanPayment(loan),
      remainingMonths: numberOrZero(loan.remainingMonths || loan.termMonths || 1),
    }))
    .sort((a, b) => b.annualRate - a.annualRate || a.balance - b.balance);

  const first = rankedLoans[0];
  const totalBalance = rankedLoans.reduce((sum, loan) => sum + loan.balance, 0);
  const monthlyDebtLoad = rankedLoans.reduce((sum, loan) => sum + loan.monthlyPayment, 0);

  let strategy = `Close ${first.lender} first. It is the costliest drag.`;
  if (metrics.netMonthly <= 0) strategy = "Repair monthly surplus before aggressive prepayment.";
  if (metrics.debtRatio > 0.35) strategy = `Freeze fresh borrowing and attack ${first.lender} first.`;

  return {
    totalBalance,
    monthlyDebtLoad,
    strategy,
    actions: [
      `Target the ${first.annualRate.toFixed(2)}% loan first.`,
      `Keep EMI under ${formatCurrency(metrics.safeEmiCap, currency)}.`,
      metrics.debtAttackCapacity > 0
        ? `Extra debt attack budget: ${formatCurrency(metrics.debtAttackCapacity, currency)}.`
        : "Create surplus before adding prepayment.",
    ],
    rankedLoans: rankedLoans.map((loan) => ({
      ...loan,
      formattedBalance: formatCurrency(loan.balance, currency),
      formattedMonthlyPayment: formatCurrency(loan.monthlyPayment, currency),
    })),
  };
};

const buildForecast = (user, currency, metrics) => {
  const monthlySeries = buildMonthlySeries(user);
  const model = trainLocalPredictionModel(monthlySeries, metrics);
  const next = [];
  const now = new Date();

  for (let step = 1; step <= 6; step += 1) {
    const futureDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + step, 1));
    const baseline = model.predictAt(step);
    next.push({
      month: `${futureDate.getUTCFullYear()}-${String(futureDate.getUTCMonth() + 1).padStart(2, "0")}`,
      baseline,
      upside: baseline + model.volatility * 0.65,
      downside: baseline - model.volatility,
      formattedBaseline: formatCurrency(baseline, currency),
      formattedUpside: formatCurrency(baseline + model.volatility * 0.65, currency),
      formattedDownside: formatCurrency(baseline - model.volatility, currency),
    });
  }

  return {
    monthlySeries: monthlySeries.map((entry) => ({
      ...entry,
      formattedNet: formatCurrency(entry.net, currency),
    })),
    model,
    volatility: model.volatility,
    next,
  };
};

const buildRecurringOverview = (user, currency) => {
  const today = isoToday();
  const soonThreshold = addDays(today, 10);
  const dueSoon = user.recurringBills.filter((bill) => bill.nextDueDate && bill.nextDueDate <= soonThreshold && bill.nextDueDate >= today);
  const monthlyBillLoad = user.recurringBills.reduce((sum, bill) => sum + toMonthlyAmount(bill.amount, bill.frequency), 0);

  return {
    count: user.recurringBills.length,
    autoCount: user.recurringBills.filter((bill) => bill.autoRecord).length,
    dueSoonCount: dueSoon.length,
    automationCoverage: user.recurringBills.length ? user.recurringBills.filter((bill) => bill.autoRecord).length / user.recurringBills.length : 0,
    monthlyBillLoad,
    formattedMonthlyBillLoad: formatCurrency(monthlyBillLoad, currency),
    dueSoon: dueSoon
      .sort((a, b) => String(a.nextDueDate).localeCompare(String(b.nextDueDate)))
      .slice(0, 6),
  };
};

const buildNetWorth = (user, currency, investmentSnapshot) => {
  const manualAssets = user.assets
    .filter((item) => item.kind === "asset")
    .reduce((sum, item) => sum + numberOrZero(item.currentValue), 0);
  const manualLiabilities = user.assets
    .filter((item) => item.kind === "liability")
    .reduce((sum, item) => sum + numberOrZero(item.currentValue), 0);
  const loanLiabilities = user.loans.reduce((sum, loan) => sum + numberOrZero(loan.balance || loan.principal), 0);
  const netWorth = numberOrZero(user.profile.cashReserve) + investmentSnapshot.currentValue + manualAssets - manualLiabilities - loanLiabilities;

  return {
    manualAssets,
    manualLiabilities,
    loanLiabilities,
    cashReserve: numberOrZero(user.profile.cashReserve),
    investments: investmentSnapshot.currentValue,
    netWorth,
    formattedManualAssets: formatCurrency(manualAssets, currency),
    formattedManualLiabilities: formatCurrency(manualLiabilities, currency),
    formattedLoanLiabilities: formatCurrency(loanLiabilities, currency),
    formattedNetWorth: formatCurrency(netWorth, currency),
  };
};

const buildFamilySummary = (user, currency) => {
  const members = getFamilyMembers(user).map((member) => ({
    ...member,
    monthlyIncome: 0,
    monthlyExpenses: 0,
    debt: 0,
    assets: 0,
  }));

  const memberMap = new Map(members.map((member) => [member.id, member]));

  user.earnings.forEach((record) => {
    const member = memberMap.get(resolveOwnerId(record)) || memberMap.get(getPrimaryOwnerId());
    member.monthlyIncome += toMonthlyAmount(record.amount, record.frequency);
  });

  [...user.expenses, ...user.recurringBills].forEach((record) => {
    const member = memberMap.get(resolveOwnerId(record)) || memberMap.get(getPrimaryOwnerId());
    member.monthlyExpenses += toMonthlyAmount(record.amount, record.frequency);
  });

  user.loans.forEach((loan) => {
    const member = memberMap.get(resolveOwnerId(loan)) || memberMap.get(getPrimaryOwnerId());
    member.debt += numberOrZero(loan.balance || loan.principal);
  });

  user.assets.forEach((asset) => {
    const member = memberMap.get(resolveOwnerId(asset)) || memberMap.get(getPrimaryOwnerId());
    member.assets += asset.kind === "asset" ? numberOrZero(asset.currentValue) : -numberOrZero(asset.currentValue);
  });

  return {
    members: members.map((member) => ({
      ...member,
      formattedMonthlyIncome: formatCurrency(member.monthlyIncome, currency),
      formattedMonthlyExpenses: formatCurrency(member.monthlyExpenses, currency),
      formattedDebt: formatCurrency(member.debt, currency),
      formattedAssets: formatCurrency(member.assets, currency),
    })),
    count: user.familyMembers.length + 1,
  };
};

const buildDocumentsOverview = (user, currency) => {
  const documents = [...user.documents].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const latestStatement = documents.find((doc) => doc.documentType === "bank_statement") || null;

  return {
    count: documents.length,
    statementCount: documents.filter((doc) => doc.documentType === "bank_statement").length,
    receiptCount: documents.filter((doc) => doc.documentType !== "bank_statement").length,
    latestStatement,
    recent: documents.slice(0, 8).map((doc) => ({
      id: doc.id,
      label: doc.label,
      documentType: doc.documentType,
      parserSummary: doc.parserSummary,
      createdAt: doc.createdAt,
      transactionCount: numberOrZero(doc.statement?.transactionCount || doc.transactionsImported || 0),
      totalDebits: doc.statement?.totalDebits || 0,
      totalCredits: doc.statement?.totalCredits || 0,
      openingBalance: doc.statement?.openingBalance || 0,
      closingBalance: doc.statement?.closingBalance || 0,
      recurringMerchants: doc.statement?.recurringMerchants || [],
      firstDate: doc.statement?.firstDate || "",
      lastDate: doc.statement?.lastDate || "",
      formattedTotalDebits: formatCurrency(doc.statement?.totalDebits || 0, currency),
      formattedTotalCredits: formatCurrency(doc.statement?.totalCredits || 0, currency),
      formattedOpeningBalance: formatCurrency(doc.statement?.openingBalance || 0, currency),
      formattedClosingBalance: formatCurrency(doc.statement?.closingBalance || 0, currency),
    })),
  };
};

const buildInvestmentPlan = (user, metrics, currency, investmentSnapshot) => {
  let readiness = "Reserve first";
  let summary = "Protect liquidity before scaling investments.";
  let recommendedSip = 0;
  let stage = "Defensive";

  if (metrics.runwayMonths >= 3 && metrics.debtRatio <= 0.3 && metrics.netMonthly > 0) {
    readiness = "Controlled investing";
    summary = "You can start disciplined investing while protecting liquidity.";
    recommendedSip = metrics.netMonthly * (metrics.runwayMonths >= 6 ? 0.35 : 0.2);
    stage = metrics.riskComfort === "aggressive" ? "Growth" : metrics.riskComfort === "conservative" ? "Balanced" : "Core growth";
  }

  if (metrics.runwayMonths >= 6 && metrics.debtRatio <= 0.18 && metrics.netMonthly > 0) {
    readiness = "Scale SIP";
    summary = "Liquidity and debt posture support stronger long-term investing.";
    recommendedSip = metrics.netMonthly * 0.35;
    stage = metrics.riskComfort === "aggressive" ? "Growth plus" : metrics.riskComfort === "conservative" ? "Balanced plus" : "Core plus";
  }

  return {
    ...investmentSnapshot,
    readiness,
    summary,
    stage,
    recommendedSip,
    formattedRecommendedSip: formatCurrency(recommendedSip, currency),
    guidance: [
      metrics.runwayMonths < 3 ? "Keep fresh money in liquid reserve until runway improves." : "Maintain reserve discipline before every new investment step.",
      metrics.debtRatio > 0.25 ? "Debt cleanup should not be weakened by investing." : "Automated SIP-style investing will improve discipline.",
      metrics.riskComfort === "aggressive" ? "Keep the growth sleeve controlled and diversified." : "Prefer broad, low-cost, diversified long-term exposure.",
    ],
  };
};

const buildGoalTracker = (user, investmentPlan, currency) => {
  const goalName = String(user.profile.primaryGoalName || "").trim();
  const goalAmount = numberOrZero(user.profile.primaryGoalAmount);

  if (!goalName || goalAmount <= 0) {
    return {
      active: false,
      title: "Primary goal not set",
      status: "Set one main goal to turn capital allocation into a plan.",
      actions: [
        "Name the goal.",
        "Set the target amount.",
        "Set a target date.",
      ],
    };
  }

  const currentPool = numberOrZero(user.profile.cashReserve) + Math.max(0, investmentPlan.currentValue);
  const remaining = Math.max(0, goalAmount - currentPool);
  const progressRatio = Math.min(1, currentPool / goalAmount);
  const monthlyGoalFunding = Math.max(numberOrZero(user.profile.monthlySavingsTarget), investmentPlan.recommendedSip);
  const monthsToGoal = monthlyGoalFunding > 0 ? Math.ceil(remaining / monthlyGoalFunding) : null;

  return {
    active: true,
    title: goalName,
    targetAmount: goalAmount,
    currentPool,
    remaining,
    progressRatio,
    monthsToGoal,
    targetDate: user.profile.goalTargetDate || "",
    status: remaining === 0 ? "Goal funded." : `Need ${formatCurrency(remaining, currency)} more.`,
    actions: [
      `Fund ${formatCurrency(monthlyGoalFunding, currency)} monthly.`,
      monthsToGoal ? `Estimated completion: ${monthsToGoal} month(s).` : "Set a monthly funding pace.",
      user.profile.goalTargetDate ? `Target date: ${user.profile.goalTargetDate}` : "Add a target date for tighter planning.",
    ],
    formattedTargetAmount: formatCurrency(goalAmount, currency),
    formattedCurrentPool: formatCurrency(currentPool, currency),
  };
};

const buildUpcomingTimeline = (user, currency) => {
  const items = [];

  user.earnings.forEach((earning) => {
    if (!earning.nextDate) return;
    items.push({
      id: earning.id,
      type: "Income",
      title: earning.source,
      date: earning.nextDate,
      amount: numberOrZero(earning.amount),
      direction: "in",
      formattedAmount: formatCurrency(earning.amount, currency),
    });
  });

  [...user.expenses, ...user.recurringBills].forEach((expense) => {
    const dueDate = expense.dueDate || expense.nextDueDate;
    if (!dueDate) return;
    items.push({
      id: expense.id,
      type: expense.autoRecord ? "Automated bill" : "Expense",
      title: expense.label,
      date: dueDate,
      amount: numberOrZero(expense.amount),
      direction: "out",
      formattedAmount: formatCurrency(expense.amount, currency),
    });
  });

  user.loans.forEach((loan) => {
    const baseDate = new Date(parseDate(loan.startDate) || Date.now());
    const now = new Date();
    let nextDue = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), Math.min(baseDate.getUTCDate(), 28)));

    if (nextDue < now) {
      nextDue = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, Math.min(baseDate.getUTCDate(), 28)));
    }

    items.push({
      id: loan.id,
      type: "Loan EMI",
      title: loan.lender,
      date: nextDue.toISOString().slice(0, 10),
      amount: getLoanPayment(loan),
      direction: "out",
      formattedAmount: formatCurrency(getLoanPayment(loan), currency),
    });
  });

  return items
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .slice(0, 10);
};

const scaleAllocation = (allocations, maxAmount) => {
  const total = allocations.reduce((sum, item) => sum + item.amount, 0);
  if (total <= maxAmount || total === 0) return allocations;

  return allocations.map((item) => ({
    ...item,
    amount: item.amount * (maxAmount / total),
  }));
};

const buildPredictionLayer = (user, metrics, forecast, currency, recurringOverview) => {
  const values = forecast.monthlySeries.map((entry) => entry.net);
  const volatility = stdDev(values);
  const mean = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
  const positiveMonths = values.filter((value) => value >= 0).length;
  const confidence = forecast.model.confidence;
  const downside = forecast.next.slice(0, 3).map((point) => point.formattedDownside);
  const upside = forecast.next.slice(0, 3).map((point) => point.formattedUpside);

  const watchpoints = [];
  if (metrics.reserveGap > 0) watchpoints.push(`Reserve gap remains ${metrics.formattedReserveGap}.`);
  if (recurringOverview.dueSoonCount > 0) watchpoints.push(`${recurringOverview.dueSoonCount} recurring bill(s) are due soon.`);
  if (metrics.debtRatio > 0.3) watchpoints.push("Debt ratio is limiting resilience.");
  if (!watchpoints.length) watchpoints.push("No immediate structural warning detected.");

  return {
    confidence,
    positiveMonths,
    volatility,
    mae: forecast.model.mae,
    formattedMae: formatCurrency(forecast.model.mae, currency),
    formattedVolatility: formatCurrency(volatility, currency),
    baseline: forecast.next.slice(0, 3).map((point) => point.formattedBaseline),
    downside,
    upside,
    watchpoints,
    explanation: "Local prediction blends trend, momentum, seasonality, recurring commitments, and current balance-sheet pressure.",
  };
};

const buildRatios = (metrics, recurringOverview) => {
  const savingsRate = metrics.monthlyIncome > 0 ? Math.max(0, metrics.netMonthly) / metrics.monthlyIncome : 0;
  const fixedCostRatio = metrics.monthlyIncome > 0
    ? (metrics.essentialMonthly + metrics.monthlyDebt) / metrics.monthlyIncome
    : 0;
  const investableRatio = metrics.monthlyIncome > 0 ? metrics.investableMonthly / metrics.monthlyIncome : 0;

  return {
    savingsRate,
    fixedCostRatio,
    debtRatio: metrics.debtRatio,
    automationCoverage: recurringOverview.automationCoverage,
    investableRatio,
    formattedSavingsRate: formatPercent(savingsRate),
    formattedFixedCostRatio: formatPercent(fixedCostRatio),
    formattedDebtRatio: formatPercent(metrics.debtRatio),
    formattedAutomationCoverage: formatPercent(recurringOverview.automationCoverage),
    formattedInvestableRatio: formatPercent(investableRatio),
  };
};

const buildManagementSystem = (user, metrics, currency, loanInsights, investmentPlan, goalTracker, recurringOverview, documentsOverview, predictionLayer) => {
  const reserveAllocation = metrics.netMonthly > 0 && metrics.reserveGap > 0
    ? Math.min(metrics.netMonthly * 0.4, metrics.reserveGap)
    : 0;
  const debtAllocation = metrics.netMonthly > 0 && user.loans.length
    ? metrics.netMonthly * (metrics.debtRatio > 0.25 ? 0.35 : 0.2)
    : 0;
  const investmentAllocation = metrics.netMonthly > 0 ? investmentPlan.recommendedSip : 0;
  const flexibleAllocation = Math.max(0, metrics.netMonthly - reserveAllocation - debtAllocation - investmentAllocation);

  const allocation = scaleAllocation([
    { label: "Safety reserve", amount: reserveAllocation, note: "Build buffer before adding more risk." },
    { label: "Debt attack", amount: debtAllocation, note: "Accelerate costly debt." },
    { label: "Investing", amount: investmentAllocation, note: "Long-term wealth bucket." },
    { label: "Flexible spending", amount: flexibleAllocation, note: "Optional monthly spending cap." },
  ], Math.max(0, metrics.netMonthly)).map((item) => ({
    ...item,
    formattedAmount: formatCurrency(item.amount, currency),
  }));

  let headline = "Stabilize and grow.";
  let explanation = "SNS CFO is balancing liquidity, debt, bills, and growth together.";

  if (metrics.netMonthly < 0) {
    headline = "Repair cash flow first.";
    explanation = "Monthly surplus is negative, so the system should prioritize income support and spending control.";
  } else if (metrics.reserveGap > 0) {
    headline = "Strengthen liquidity.";
    explanation = "The next smart move is to close the reserve gap before expanding lifestyle or risk.";
  } else if (metrics.debtRatio > 0.25) {
    headline = "Crush expensive debt.";
    explanation = "Surplus exists, so debt cleanup is the strongest return on capital right now.";
  } else {
    headline = "Scale disciplined growth.";
    explanation = "The system is healthy enough to combine reserves, goals, and steady investing.";
  }

  return {
    headline,
    explanation,
    controls: [
      {
        label: "Cash runway",
        status: metrics.runwayMonths >= 6 ? "Strong" : metrics.runwayMonths >= 3 ? "Building" : "Weak",
        detail: `${metrics.runwayMonths.toFixed(1)} months covered.`,
      },
      {
        label: "Debt pressure",
        status: metrics.debtRatio <= 0.2 ? "Healthy" : metrics.debtRatio <= 0.35 ? "Watch" : "High",
        detail: `${formatPercent(metrics.debtRatio)} of monthly income.`,
      },
      {
        label: "Recurring automation",
        status: recurringOverview.autoCount ? "Running" : "Manual",
        detail: `${recurringOverview.autoCount} auto-record bills configured.`,
      },
      {
        label: "Prediction confidence",
        status: `${predictionLayer.confidence}%`,
        detail: predictionLayer.explanation,
      },
      {
        label: "Document intelligence",
        status: documentsOverview.count ? "Available" : "Empty",
        detail: documentsOverview.count ? `${documentsOverview.count} imported financial documents stored.` : "Upload statements, bills, or receipts.",
      },
    ],
    allocation,
    strategicMoves: [
      metrics.netMonthly < 0
        ? "Cut optional outflow and protect essential payments first."
        : `Protect at least ${formatCurrency(metrics.reserveTarget * 0.5, currency)} as untouchable liquidity.`,
      user.loans.length ? loanInsights.actions[0] : "Keep future EMI below the system ceiling.",
      goalTracker.active ? `Route monthly funding toward ${goalTracker.title}.` : "Set a primary goal to focus capital allocation.",
    ],
    guardrails: [
      `Reserve target: ${formatCurrency(metrics.reserveTarget, currency)}`,
      `EMI ceiling: ${formatCurrency(metrics.safeEmiCap, currency)}`,
      `Max monthly SIP now: ${investmentPlan.formattedRecommendedSip}`,
    ],
    upcoming: buildUpcomingTimeline(user, currency),
  };
};

const refreshModelState = (user) => {
  const monthlySeries = buildMonthlySeries(user);
  const monthlyIncome = user.earnings.reduce((sum, record) => sum + toMonthlyAmount(record.amount, record.frequency), 0);
  const monthlyExpenses = user.expenses.reduce((sum, record) => sum + toMonthlyAmount(record.amount, record.frequency), 0)
    + user.recurringBills.reduce((sum, bill) => sum + toMonthlyAmount(bill.amount, bill.frequency), 0);
  const monthlyDebt = user.loans.reduce((sum, loan) => sum + getLoanPayment(loan), 0);
  const model = trainLocalPredictionModel(monthlySeries, {
    monthlyIncome,
    monthlyExpenses,
    monthlyDebt,
  });

  user.modelState = {
    modelType: model.modelType,
    trainedAt: new Date().toISOString(),
    slope: model.regression.slope,
    intercept: model.regression.intercept,
    volatility: model.volatility,
    observedMonths: model.observedMonths,
    confidence: model.confidence,
    mae: model.mae,
    weights: model.weights,
    languageModel: user.modelState?.languageModel || null,
    languageModelStale: true,
  };

  return user.modelState;
};

const buildDashboard = (rawUser) => {
  const user = ensureUserShape(rawUser);
  const currency = "INR";
  const monthlyIncome = user.earnings.reduce((sum, record) => sum + toMonthlyAmount(record.amount, record.frequency), 0);
  const recurringBillLoad = user.recurringBills.reduce((sum, bill) => sum + toMonthlyAmount(bill.amount, bill.frequency), 0);
  const monthlyExpenses = user.expenses.reduce((sum, record) => sum + toMonthlyAmount(record.amount, record.frequency), 0) + recurringBillLoad;
  const essentialMonthly = [...user.expenses, ...user.recurringBills]
    .filter((record) => record.essential || record.autoRecord)
    .reduce((sum, record) => sum + toMonthlyAmount(record.amount, record.frequency), 0);
  const discretionaryMonthly = Math.max(0, monthlyExpenses - essentialMonthly);
  const monthlyDebt = user.loans.reduce((sum, loan) => sum + getLoanPayment(loan), 0);
  const reserve = numberOrZero(user.profile.cashReserve);
  const totalCoreOutflow = monthlyExpenses + monthlyDebt;
  const netMonthly = monthlyIncome - totalCoreOutflow;
  const expenseRatio = monthlyIncome > 0 ? totalCoreOutflow / monthlyIncome : totalCoreOutflow > 0 ? 1 : 0;
  const debtRatio = monthlyIncome > 0 ? monthlyDebt / monthlyIncome : monthlyDebt > 0 ? 1 : 0;
  const runwayMonths = totalCoreOutflow > 0 ? reserve / totalCoreOutflow : reserve > 0 ? 12 : 0;
  const reserveTarget = Math.max(0, (essentialMonthly + monthlyDebt) * Math.max(3, numberOrZero(user.profile.emergencyTargetMonths || 6)));
  const reserveGap = Math.max(0, reserveTarget - reserve);
  const safeEmiCap = Math.max(0, monthlyIncome * 0.2);
  const debtAttackCapacity = Math.max(0, netMonthly * 0.45);

  const investmentSnapshot = getInvestmentSnapshot(user, currency);
  const netWorth = buildNetWorth(user, currency, investmentSnapshot);
  const riskComfort = user.profile.riskComfort || "moderate";

  let riskScore = 18;
  riskScore += Math.max(0, (expenseRatio - 0.58) * 95);
  riskScore += Math.max(0, (debtRatio - 0.2) * 120);
  riskScore += totalCoreOutflow > 0 ? Math.max(0, (3 - runwayMonths) * 9) : 0;
  riskScore += netMonthly < 0 ? Math.min(26, Math.abs(netMonthly) / 1200 * 10) : 0;
  riskScore = Math.max(5, Math.min(96, Math.round(riskScore)));

  const riskLevel = riskScore >= 75 ? "Critical" : riskScore >= 45 ? "Guarded" : "Stable";
  const metrics = {
    monthlyIncome,
    monthlyExpenses,
    recurringBillLoad,
    essentialMonthly,
    discretionaryMonthly,
    monthlyDebt,
    netMonthly,
    reserve,
    expenseRatio,
    debtRatio,
    runwayMonths,
    reserveTarget,
    reserveGap,
    safeEmiCap,
    debtAttackCapacity,
    riskComfort,
    investmentReadiness: "Reserve first",
    riskScore,
    riskLevel,
    formattedMonthlyIncome: formatCurrency(monthlyIncome, currency),
    formattedMonthlyExpenses: formatCurrency(monthlyExpenses, currency),
    formattedRecurringBillLoad: formatCurrency(recurringBillLoad, currency),
    formattedEssentialMonthly: formatCurrency(essentialMonthly, currency),
    formattedDiscretionaryMonthly: formatCurrency(discretionaryMonthly, currency),
    formattedMonthlyDebt: formatCurrency(monthlyDebt, currency),
    formattedNetMonthly: formatCurrency(netMonthly, currency),
    formattedReserve: formatCurrency(reserve, currency),
    formattedReserveTarget: formatCurrency(reserveTarget, currency),
    formattedReserveGap: formatCurrency(reserveGap, currency),
    formattedSafeEmiCap: formatCurrency(safeEmiCap, currency),
    formattedDebtAttackCapacity: formatCurrency(debtAttackCapacity, currency),
  };

  const forecast = buildForecast(user, currency, metrics);
  const recurring = buildRecurringOverview(user, currency);
  const investmentPlan = buildInvestmentPlan(user, metrics, currency, investmentSnapshot);
  metrics.investmentReadiness = investmentPlan.readiness;
  metrics.investableMonthly = investmentPlan.recommendedSip;
  metrics.formattedInvestableMonthly = formatCurrency(investmentPlan.recommendedSip, currency);

  const loanInsights = buildLoanInsights(user, metrics, currency);
  const behaviors = buildBehaviorSignals(user, metrics, currency);
  const family = buildFamilySummary(user, currency);
  const documents = buildDocumentsOverview(user, currency);
  const languageModel = user.modelState?.languageModel?.trainedAt && !user.modelState?.languageModelStale
    ? user.modelState.languageModel
    : trainUserLanguageModel(user);
  const reconciliation = buildStatementReconciliation(user, currency, languageModel);
  const anomalies = buildAnomalyReport(user, currency, languageModel, reconciliation, metrics);
  const goalTracker = buildGoalTracker(user, investmentPlan, currency);
  const prediction = buildPredictionLayer(user, metrics, forecast, currency, recurring);
  const ratios = buildRatios(metrics, recurring);
  const management = buildManagementSystem(user, metrics, currency, loanInsights, investmentPlan, goalTracker, recurring, documents, prediction);

  const recommendations = [];
  if (!user.earnings.length) recommendations.push("Add all income sources.");
  if (!user.expenses.length) recommendations.push("Add recurring expenses.");
  if (!user.loans.length) recommendations.push("Record active loans before new borrowing.");
  if (!user.recurringBills.length) recommendations.push("Set recurring bill automation for predictable payments.");
  if (!user.assets.length) recommendations.push("Add assets and liabilities for net-worth tracking.");
  if (!user.familyMembers.length) recommendations.push("Add family members if the system manages household money.");
  if (!user.documents.length) recommendations.push("Import bank statements or bills for document intelligence.");
  if (!user.modelState?.languageModel?.trainedAt) recommendations.push("Run the local training pipeline to sharpen statement reasoning and category learning.");
  if (netMonthly < 0) recommendations.push("Repair the system back to positive monthly surplus.");
  if (reserveGap > 0) recommendations.push(`Close the reserve gap of ${metrics.formattedReserveGap}.`);
  if (debtRatio > 0.3) recommendations.push("Pause fresh debt and target the costliest balance.");
  if (investmentPlan.recommendedSip > 0) recommendations.push(`Disciplined SIP capacity is ${investmentPlan.formattedRecommendedSip}.`);
  if (reconciliation.missingExpected.length) recommendations.push(`Review ${reconciliation.missingExpected.length} expected flow(s) not matched in recent statements.`);
  if (anomalies.criticalCount) recommendations.push(`Investigate ${anomalies.criticalCount} critical anomaly signal(s).`);

  return {
    metrics,
    forecast,
    behaviors,
    loanInsights,
    investmentPlan,
    goalTracker,
    recurring,
    documents,
    languageModel,
    reconciliation,
    anomalies,
    family,
    netWorth,
    prediction,
    ratios,
    management,
    recommendations,
    trainingStatus: {
      modelType: user.modelState?.modelType || "Local ensemble forecasting layer",
      trainedAt: user.modelState?.trainedAt || null,
      observedMonths: user.modelState?.observedMonths || forecast.monthlySeries.length,
      slope: user.modelState?.slope || 0,
      intercept: user.modelState?.intercept || 0,
      volatility: user.modelState?.volatility || 0,
      confidence: user.modelState?.confidence || forecast.model.confidence,
      mae: user.modelState?.mae || forecast.model.mae,
      weights: user.modelState?.weights || forecast.model.weights,
      formattedVolatility: formatCurrency(user.modelState?.volatility || forecast.model.volatility || 0, currency),
      formattedMae: formatCurrency(user.modelState?.mae || forecast.model.mae || 0, currency),
      languageModelType: languageModel.modelType,
      languageTrainedAt: user.modelState?.languageModel?.trainedAt || null,
      languageModelStale: Boolean(user.modelState?.languageModelStale || !user.modelState?.languageModel?.trainedAt),
      languageCorpusSize: languageModel.corpusSize || 0,
      languageVocabularySize: languageModel.vocabularySize || 0,
      languageQualityScore: languageModel.qualityScore || 0,
      languageTopTokens: languageModel.topTokens || [],
      languageTopPhrases: languageModel.topPhrases || [],
      languageCategoryLexicon: languageModel.categoryLexicon || [],
      languageMerchantProfiles: languageModel.merchantProfiles || [],
    },
  };
};

const buildUserBriefing = (rawUser) => {
  const user = ensureUserShape(rawUser);
  const missing = [];

  if (!user.earnings.length) missing.push("Add income sources.");
  if (!user.expenses.length) missing.push("Add recurring expenses.");
  if (!user.loans.length) missing.push("Add active loans if any.");
  if (!numberOrZero(user.profile.cashReserve)) missing.push("Set current cash reserve.");
  if (!numberOrZero(user.profile.monthlySavingsTarget)) missing.push("Set a monthly savings target.");
  if (!String(user.profile.primaryGoalName || "").trim()) missing.push("Set one primary financial goal.");
  if (!user.recurringBills.length) missing.push("Set recurring bill automation.");
  if (!user.assets.length) missing.push("Add net-worth assets or liabilities.");
  if (!user.modelState?.languageModel?.trainedAt) missing.push("Run the local training pipeline for sharper statement intelligence.");

  return {
    intro: `SNS CFO is managing ${user.name}'s rupee-based financial operating system.`,
    missing,
    nextBestAction: missing[0] || "Use the planner, imports, automation, and AI tools for daily decisions.",
  };
};

const sanitizeUser = (rawUser) => {
  const user = ensureUserShape(rawUser);
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    createdAt: user.createdAt,
    profile: clone(user.profile),
    notificationSettings: sanitizeNotificationSettings(user.notificationSettings),
    notificationSummary: {
      unreadCount: user.notifications.filter((item) => !item.read).length,
      pushSubscriptionCount: user.pushSubscriptions.length,
    },
  };
};

const getRecordBuckets = (rawUser) => {
  const user = ensureUserShape(rawUser);
  return {
    earnings: clone(user.earnings),
    expenses: clone(user.expenses),
    loans: clone(user.loans),
    transactions: clone(user.transactions),
    purchasePlans: clone(user.purchasePlans).slice(-8).reverse(),
    aiConversations: clone(user.aiConversations).slice(-12).reverse(),
    familyMembers: clone(user.familyMembers),
    assets: clone(user.assets),
    recurringBills: clone(user.recurringBills),
    documents: clone(user.documents).slice(-12).reverse(),
    notifications: sanitizeNotifications(user.notifications),
  };
};

const validateRecordInput = (bucket, input) => {
  if (bucket === "earnings") {
    if (!String(input.source || "").trim()) throw new Error("Income source is required.");
    if (numberOrZero(input.amount) <= 0) throw new Error("Income amount must be greater than zero.");
  }

  if (bucket === "expenses") {
    if (!String(input.label || "").trim()) throw new Error("Expense name is required.");
    if (numberOrZero(input.amount) <= 0) throw new Error("Expense amount must be greater than zero.");
  }

  if (bucket === "loans") {
    if (!String(input.lender || "").trim()) throw new Error("Lender name is required.");
    if (numberOrZero(input.principal) <= 0) throw new Error("Loan principal must be greater than zero.");
  }

  if (bucket === "transactions") {
    if (!String(input.kind || "").trim()) throw new Error("Transaction type is required.");
    if (numberOrZero(input.amount) <= 0) throw new Error("Transaction amount must be greater than zero.");
  }

  if (bucket === "familyMembers") {
    if (!String(input.name || "").trim()) throw new Error("Family member name is required.");
  }

  if (bucket === "assets") {
    if (!String(input.label || "").trim()) throw new Error("Asset or liability name is required.");
    if (numberOrZero(input.currentValue) <= 0) throw new Error("Current value must be greater than zero.");
  }

  if (bucket === "recurringBills") {
    if (!String(input.label || "").trim()) throw new Error("Recurring bill name is required.");
    if (numberOrZero(input.amount) <= 0) throw new Error("Recurring bill amount must be greater than zero.");
  }
};

const normalizeRecord = (bucket, input) => {
  const base = {
    id: generateId(bucket.slice(0, -1)),
    createdAt: new Date().toISOString(),
  };

  if (bucket === "earnings") {
    return {
      ...base,
      ownerId: String(input.ownerId || "").trim(),
      source: String(input.source || "").trim(),
      amount: numberOrZero(input.amount),
      frequency: normalizeFrequency(input.frequency),
      nextDate: parseDate(input.nextDate) || isoToday(),
      type: String(input.type || "salary").trim(),
      notes: String(input.notes || "").trim(),
    };
  }

  if (bucket === "expenses") {
    return {
      ...base,
      ownerId: String(input.ownerId || "").trim(),
      label: String(input.label || "").trim(),
      category: String(input.category || "general").trim(),
      amount: numberOrZero(input.amount),
      frequency: normalizeFrequency(input.frequency),
      dueDate: parseDate(input.dueDate) || isoToday(),
      essential: Boolean(input.essential),
      notes: String(input.notes || "").trim(),
    };
  }

  if (bucket === "loans") {
    const principal = numberOrZero(input.principal);
    return {
      ...base,
      ownerId: String(input.ownerId || "").trim(),
      lender: String(input.lender || "").trim(),
      principal,
      balance: numberOrZero(input.balance || principal),
      annualRate: numberOrZero(input.annualRate),
      termMonths: Math.max(1, Math.round(numberOrZero(input.termMonths) || 1)),
      remainingMonths: Math.max(1, Math.round(numberOrZero(input.remainingMonths || input.termMonths) || 1)),
      startDate: parseDate(input.startDate) || isoToday(),
      notes: String(input.notes || "").trim(),
    };
  }

  if (bucket === "transactions") {
    return {
      ...base,
      ownerId: String(input.ownerId || "").trim(),
      linkedRecurringBillId: String(input.linkedRecurringBillId || "").trim(),
      sourceDocumentId: String(input.sourceDocumentId || "").trim(),
      kind: String(input.kind || "expense").trim().toLowerCase().replace(/\s+/g, "_"),
      category: String(input.category || "general").trim(),
      amount: numberOrZero(input.amount),
      date: parseDate(input.date) || isoToday(),
      notes: String(input.notes || "").trim(),
    };
  }

  if (bucket === "familyMembers") {
    return {
      ...base,
      name: String(input.name || "").trim(),
      relation: String(input.relation || "Family").trim(),
      email: String(input.email || "").trim().toLowerCase(),
      phone: String(input.phone || "").trim(),
      notes: String(input.notes || "").trim(),
    };
  }

  if (bucket === "assets") {
    return {
      ...base,
      ownerId: String(input.ownerId || "").trim(),
      kind: String(input.kind || "asset").trim().toLowerCase(),
      label: String(input.label || "").trim(),
      category: String(input.category || "general").trim(),
      currentValue: numberOrZero(input.currentValue),
      notes: String(input.notes || "").trim(),
    };
  }

  return {
    ...base,
    ownerId: String(input.ownerId || "").trim(),
    label: String(input.label || "").trim(),
    category: String(input.category || "utilities").trim(),
    amount: numberOrZero(input.amount),
    frequency: normalizeFrequency(input.frequency),
    nextDueDate: parseDate(input.nextDueDate) || isoToday(),
    autoRecord: Boolean(input.autoRecord),
    essential: Boolean(input.essential),
    notes: String(input.notes || "").trim(),
    lastProcessedOn: "",
  };
};

async function createRecordFromInput(userId, bucket, input) {
  validateRecordInput(bucket, input);
  const record = normalizeRecord(bucket, input);

  return mutateDatabase((db) => {
    const user = db.users.find((entry) => entry.id === userId);
    if (!user) throw new Error("User not found.");
    ensureUserShape(user);
    user[bucket].push(record);
    refreshModelState(user);
    return user;
  });
}

async function deleteRecordById(userId, bucket, recordId) {
  return mutateDatabase((db) => {
    const user = db.users.find((entry) => entry.id === userId);
    if (!user) throw new Error("User not found.");
    ensureUserShape(user);
    user[bucket] = user[bucket].filter((record) => record.id !== recordId);
    refreshModelState(user);
    return user;
  });
}

async function saveUserProfile(userId, input) {
  return mutateDatabase((db) => {
    const user = db.users.find((entry) => entry.id === userId);
    if (!user) throw new Error("User not found.");
    ensureUserShape(user);

    user.profile = {
      ...user.profile,
      currency: "INR",
      cashReserve: numberOrZero(input.cashReserve),
      monthlySavingsTarget: numberOrZero(input.monthlySavingsTarget),
      investmentReadiness: String(input.investmentReadiness || user.profile.investmentReadiness || "beginner").trim(),
      riskComfort: String(input.riskComfort || user.profile.riskComfort || "moderate").trim(),
      primaryGoalName: String(input.primaryGoalName || user.profile.primaryGoalName || "").trim(),
      primaryGoalAmount: numberOrZero(input.primaryGoalAmount),
      goalTargetDate: String(input.goalTargetDate || user.profile.goalTargetDate || "").trim(),
      emergencyTargetMonths: Math.max(3, Math.round(numberOrZero(input.emergencyTargetMonths || user.profile.emergencyTargetMonths || 6))),
    };

    refreshModelState(user);
    return user;
  });
}

const suggestPurchaseMessage = (plan, currency) => {
  if (plan.canCashBuyNow) {
    return `Buy from cash. Keep at least ${formatCurrency(plan.reserveFloor, currency)} protected after purchase.`;
  }
  if (plan.canSaveForIt) {
    return `Save first. You can reach it in about ${plan.monthsToCashBuy} month(s).`;
  }
  if (plan.loanRecommendation.safeToBorrow) {
    return `Borrow only with control. Keep EMI near ${formatCurrency(plan.loanRecommendation.projectedEmi, currency)}.`;
  }
  return "Delay it for now. The purchase pressures the system too much.";
};

const analyzePurchasePlan = (rawUser, input) => {
  const user = ensureUserShape(rawUser);
  const analysis = buildDashboard(user);
  const currency = "INR";
  const itemName = String(input.itemName || "Planned purchase").trim();
  const cost = Math.max(0, numberOrZero(input.cost));
  const upfront = Math.max(0, numberOrZero(input.upfront));
  const annualRate = Math.max(0, numberOrZero(input.annualRate));
  const termMonths = Math.max(1, Math.round(numberOrZero(input.termMonths) || 12));
  const targetMonths = Math.max(1, Math.round(numberOrZero(input.targetMonths) || 6));
  const remainingCost = Math.max(0, cost - upfront);
  const monthsToCashBuy = analysis.metrics.netMonthly > 0 ? Math.ceil(remainingCost / Math.max(analysis.metrics.netMonthly, 1)) : null;
  const safeEmi = Math.max(0, analysis.metrics.safeEmiCap);
  const recommendedPrincipal = principalFromPayment(safeEmi, annualRate, termMonths);
  const financedAmount = remainingCost;
  const plannedEmi = monthlyPayment(financedAmount, annualRate, termMonths);
  const reserveAfterUpfront = analysis.metrics.reserve - upfront;
  const reserveFloor = Math.max((analysis.metrics.essentialMonthly + analysis.metrics.monthlyDebt) * 2, analysis.metrics.monthlyExpenses);
  const canCashBuyNow = cost > 0 && reserveAfterUpfront >= reserveFloor;
  const canSaveForIt = Boolean(monthsToCashBuy && monthsToCashBuy <= targetMonths && analysis.metrics.netMonthly > 0);
  const safeToBorrow = financedAmount > 0 && plannedEmi <= safeEmi && analysis.metrics.riskScore < 75;

  const verdict = canCashBuyNow
    ? "Proceed from reserves"
    : canSaveForIt
      ? "Save first"
      : safeToBorrow
        ? "Borrow with control"
        : "Delay this purchase";

  return {
    id: generateId("plan"),
    createdAt: new Date().toISOString(),
    itemName,
    cost,
    upfront,
    targetMonths,
    annualRate,
    termMonths,
    currentSurplus: analysis.metrics.netMonthly,
    riskLevel: analysis.metrics.riskLevel,
    verdict,
    canCashBuyNow,
    canSaveForIt,
    monthsToCashBuy,
    reserveFloor,
    loanRecommendation: {
      safeToBorrow,
      recommendedPrincipal: Math.min(financedAmount, recommendedPrincipal),
      financedAmount,
      projectedEmi: plannedEmi,
      termMonths,
    },
    reserveAfterUpfront,
    summary: suggestPurchaseMessage({
      canCashBuyNow,
      canSaveForIt,
      monthsToCashBuy,
      reserveFloor,
      loanRecommendation: {
        safeToBorrow,
        projectedEmi: plannedEmi,
      },
    }, currency),
  };
};

async function savePurchasePlan(userId, plan) {
  return mutateDatabase((db) => {
    const user = db.users.find((entry) => entry.id === userId);
    if (!user) throw new Error("User not found.");
    ensureUserShape(user);
    user.purchasePlans.push(plan);
    return user;
  });
}

async function saveImportedDocument(userId, importedDocument) {
  return mutateDatabase((db, helpers) => {
    const user = db.users.find((entry) => entry.id === userId);
    if (!user) throw new Error("User not found.");
    ensureUserShape(user);

    const documentId = helpers.generateId("doc");
    const documentTransactions = (importedDocument.transactions || []).map((tx) => ({
      date: parseDate(tx.date) || isoToday(),
      description: String(tx.description || tx.notes || importedDocument.label || "Imported statement entry").trim(),
      amount: numberOrZero(tx.amount),
      kind: String(tx.kind || "expense").trim().toLowerCase(),
      balance: numberOrZero(tx.balance),
      category: String(tx.category || importedDocument.documentType || "imported").trim(),
      merchant: String(tx.merchant || "").trim(),
    }));

    const ledgerTransactions = documentTransactions.map((tx) => ({
      id: helpers.generateId("transaction"),
      createdAt: new Date().toISOString(),
      ownerId: String(importedDocument.familyMemberId || "").trim(),
      linkedRecurringBillId: "",
      sourceDocumentId: documentId,
      kind: tx.kind,
      category: tx.category,
      amount: numberOrZero(tx.amount),
      date: tx.date,
      notes: tx.description,
    }));

    user.documents.push({
      id: documentId,
      createdAt: new Date().toISOString(),
      documentType: importedDocument.documentType,
      label: importedDocument.label,
      familyMemberId: String(importedDocument.familyMemberId || "").trim(),
      accountName: importedDocument.accountName || "",
      bankName: importedDocument.bankName || "",
      filename: importedDocument.filename,
      mimetype: importedDocument.mimetype,
      path: importedDocument.path,
      extractedMode: importedDocument.extractedMode,
      extractedText: importedDocument.extractedText,
      parserSummary: importedDocument.parserSummary,
      statement: importedDocument.statement,
      receipt: importedDocument.receipt,
      transactionsImported: documentTransactions.length,
      transactions: documentTransactions,
    });

    user.transactions.push(...ledgerTransactions);
    refreshModelState(user);
    return user;
  });
}

async function runRecurringAutomation(userId) {
  return mutateDatabase((db, helpers) => {
    const user = db.users.find((entry) => entry.id === userId);
    if (!user) throw new Error("User not found.");
    ensureUserShape(user);

    const today = isoToday();
    const created = [];
    let changed = false;

    user.recurringBills.forEach((bill) => {
      if (!bill.autoRecord) return;

      let nextDueDate = parseDate(bill.nextDueDate) || today;
      while (nextDueDate && nextDueDate <= today) {
        const exists = user.transactions.some(
          (tx) => tx.linkedRecurringBillId === bill.id && tx.date === nextDueDate
        );

        if (!exists) {
          const transaction = {
            id: helpers.generateId("transaction"),
            createdAt: new Date().toISOString(),
            ownerId: String(bill.ownerId || "").trim(),
            linkedRecurringBillId: bill.id,
            sourceDocumentId: "",
            kind: "expense",
            category: String(bill.category || "bill").trim(),
            amount: numberOrZero(bill.amount),
            date: nextDueDate,
            notes: `Auto-generated from recurring bill: ${bill.label}`,
          };
          user.transactions.push(transaction);
          created.push(transaction);
          changed = true;
        }

        bill.lastProcessedOn = nextDueDate;
        nextDueDate = addFrequencyStep(nextDueDate, bill.frequency);
        if (bill.nextDueDate !== nextDueDate) changed = true;
        bill.nextDueDate = nextDueDate;
      }
    });

    if (changed) refreshModelState(user);
    return {
      user,
      created,
    };
  });
}

async function runRecurringAutomationForAllUsers() {
  return mutateDatabase((db, helpers) => {
    let createdCount = 0;

    db.users.forEach((user) => {
      ensureUserShape(user);
      let changed = false;

      const today = isoToday();
      user.recurringBills.forEach((bill) => {
        if (!bill.autoRecord) return;

        let nextDueDate = parseDate(bill.nextDueDate) || today;
        while (nextDueDate && nextDueDate <= today) {
          const exists = user.transactions.some(
            (tx) => tx.linkedRecurringBillId === bill.id && tx.date === nextDueDate
          );

          if (!exists) {
            user.transactions.push({
              id: helpers.generateId("transaction"),
              createdAt: new Date().toISOString(),
              ownerId: String(bill.ownerId || "").trim(),
              linkedRecurringBillId: bill.id,
              sourceDocumentId: "",
              kind: "expense",
              category: String(bill.category || "bill").trim(),
              amount: numberOrZero(bill.amount),
              date: nextDueDate,
              notes: `Auto-generated from recurring bill: ${bill.label}`,
            });
            createdCount += 1;
            changed = true;
          }

          bill.lastProcessedOn = nextDueDate;
          nextDueDate = addFrequencyStep(nextDueDate, bill.frequency);
          if (bill.nextDueDate !== nextDueDate) changed = true;
          bill.nextDueDate = nextDueDate;
        }
      });

      if (changed) refreshModelState(user);
    });

    return { createdCount };
  });
}

async function runLocalTrainingPipeline(userId) {
  return mutateDatabase((db) => {
    const user = db.users.find((entry) => entry.id === userId);
    if (!user) throw new Error("User not found.");
    ensureUserShape(user);

    const languageModel = trainUserLanguageModel(user);
    user.modelState = {
      ...user.modelState,
      languageModel,
      languageModelStale: false,
      languageModelTrainedAt: languageModel.trainedAt,
    };

    return {
      user,
      languageModel,
    };
  });
}

const findDocumentById = (rawUser, documentId) => {
  const user = ensureUserShape(rawUser);
  return user.documents.find((doc) => doc.id === documentId) || null;
};

const extractAmount = (message) => {
  const match = String(message || "").match(/(\d[\d,]*\.?\d*)/);
  return match ? Number(match[1].replace(/,/g, "")) : 0;
};

const answerChatQuery = (rawUser, message) => {
  const user = ensureUserShape(rawUser);
  const dashboard = buildDashboard(user);
  const lower = String(message || "").toLowerCase();
  const currency = "INR";

  if (/(statement|bank statement|receipt|bill)/.test(lower) && user.documents.length) {
    const latest = dashboard.documents.latestStatement || user.documents[user.documents.length - 1];
    const reply = answerDocumentQuestion(latest, message, currency);
    return {
      headline: reply.headline,
      body: reply.body,
      bullets: reply.bullets.slice(0, 3),
    };
  }

  if (/(buy|purchase|loan for|can i afford|should i borrow)/.test(lower)) {
    const plan = analyzePurchasePlan(user, {
      itemName: "Requested purchase",
      cost: extractAmount(message),
      upfront: 0,
      annualRate: 12,
      termMonths: 12,
      targetMonths: 6,
    });

    return {
      headline: plan.verdict,
      body: plan.summary,
      bullets: [
        `EMI cap: ${dashboard.metrics.formattedSafeEmiCap}`,
        `Safe loan size: ${formatCurrency(plan.loanRecommendation.recommendedPrincipal, currency)}`,
        `Reserve floor: ${formatCurrency(plan.reserveFloor, currency)}`,
      ],
    };
  }

  if (/(loan|debt|emi|interest)/.test(lower)) {
    return {
      headline: "Debt strategy",
      body: dashboard.loanInsights.strategy,
      bullets: dashboard.loanInsights.actions.slice(0, 3),
    };
  }

  if (/(invest|sip|portfolio|wealth|mutual|stock)/.test(lower)) {
    return {
      headline: dashboard.investmentPlan.readiness,
      body: dashboard.investmentPlan.summary,
      bullets: [
        `SIP now: ${dashboard.investmentPlan.formattedRecommendedSip}`,
        `Investable ratio: ${dashboard.ratios.formattedInvestableRatio}`,
        ...dashboard.investmentPlan.guidance.slice(0, 2),
      ],
    };
  }

  if (/(net worth|asset|liability|wealth position)/.test(lower)) {
    return {
      headline: "Net worth",
      body: `Current net worth is ${dashboard.netWorth.formattedNetWorth}.`,
      bullets: [
        `Cash reserve: ${dashboard.metrics.formattedReserve}`,
        `Manual assets: ${dashboard.netWorth.formattedManualAssets}`,
        `Loan liabilities: ${dashboard.netWorth.formattedLoanLiabilities}`,
      ],
    };
  }

  if (/(family|household|member)/.test(lower)) {
    return {
      headline: "Family finance",
      body: `${dashboard.family.count} account holder(s) are in the household system.`,
      bullets: dashboard.family.members.slice(0, 3).map((member) => `${member.name}: income ${member.formattedMonthlyIncome}, outflow ${member.formattedMonthlyExpenses}`),
    };
  }

  if (/(bill|recurring|automation|due)/.test(lower)) {
    return {
      headline: "Recurring control",
      body: `${dashboard.recurring.count} recurring bill(s) are tracked and ${dashboard.recurring.autoCount} are automated.`,
      bullets: [
        `Monthly bill load: ${dashboard.recurring.formattedMonthlyBillLoad}`,
        `${dashboard.recurring.dueSoonCount} due soon`,
        "Run automation to generate due bill transactions.",
      ],
    };
  }

  if (/(reconcile|reconciliation|duplicate|match statement|missing statement)/.test(lower)) {
    return {
      headline: "Statement reconciliation",
      body: dashboard.reconciliation.status,
      bullets: [
        `Coverage: ${dashboard.reconciliation.formattedCoverageRatio}`,
        `${dashboard.reconciliation.duplicateCandidates.length} duplicate candidate(s)`,
        `${dashboard.reconciliation.missingExpected.length} expected flow(s) still unmatched`,
      ],
    };
  }

  if (/(anomaly|anomalies|suspicious|fraud|unusual|outlier)/.test(lower)) {
    return {
      headline: "Anomaly review",
      body: dashboard.anomalies.status,
      bullets: dashboard.anomalies.recent.length
        ? dashboard.anomalies.recent.slice(0, 3).map((item) => `${item.title}: ${item.formattedAmount}${item.date ? ` on ${item.date}` : ""}`)
        : ["No strong anomaly signal right now.", `Coverage: ${dashboard.reconciliation.formattedCoverageRatio}`, `Reserve gap: ${dashboard.metrics.formattedReserveGap}`],
    };
  }

  if (/(train model|training pipeline|language model|local model)/.test(lower)) {
    return {
      headline: "Local training pipeline",
      body: dashboard.trainingStatus.languageModelStale
        ? "The language model needs a refresh to lock in the newest financial data."
        : "The local financial language model is trained and ready.",
      bullets: [
        `Corpus size: ${dashboard.trainingStatus.languageCorpusSize}`,
        `Vocabulary: ${dashboard.trainingStatus.languageVocabularySize}`,
        `Quality score: ${dashboard.trainingStatus.languageQualityScore}`,
      ],
    };
  }

  if (/(goal|target|down payment|fund)/.test(lower)) {
    return {
      headline: dashboard.goalTracker.title,
      body: dashboard.goalTracker.status,
      bullets: dashboard.goalTracker.actions.slice(0, 3),
    };
  }

  if (/(forecast|predict|future|next month|cash flow)/.test(lower)) {
    return {
      headline: "Cash-flow forecast",
      body: `Next-month base projection is ${dashboard.forecast.next[0]?.formattedBaseline || dashboard.metrics.formattedNetMonthly}.`,
      bullets: [
        `Confidence: ${dashboard.prediction.confidence}%`,
        `Forecast error band: ${dashboard.prediction.formattedVolatility}`,
        dashboard.prediction.watchpoints[0],
      ],
    };
  }

  if (/(budget|save|saving|reserve|emergency)/.test(lower)) {
    return {
      headline: "Budget control",
      body: `Surplus: ${dashboard.metrics.formattedNetMonthly}. Reserve gap: ${dashboard.metrics.formattedReserveGap}.`,
      bullets: [
        `Savings rate: ${dashboard.ratios.formattedSavingsRate}`,
        `Fixed-cost ratio: ${dashboard.ratios.formattedFixedCostRatio}`,
        ...dashboard.management.strategicMoves.slice(0, 1),
      ],
    };
  }

  return {
    headline: dashboard.management.headline,
    body: dashboard.management.explanation,
    bullets: [
      dashboard.management.strategicMoves[0],
      `Savings rate: ${dashboard.ratios.formattedSavingsRate}`,
      `Debt ratio: ${dashboard.ratios.formattedDebtRatio}`,
    ],
  };
};

async function storeAiConversation(userId, prompt, reply, metadata = {}) {
  return mutateDatabase((db) => {
    const user = db.users.find((entry) => entry.id === userId);
    if (!user) throw new Error("User not found.");
    ensureUserShape(user);
    user.aiConversations.push({
      id: generateId("chat"),
      prompt,
      reply,
      sourceDocumentId: metadata.sourceDocumentId || "",
      createdAt: new Date().toISOString(),
    });
    return user;
  });
}

module.exports = {
  analyzePurchasePlan,
  answerChatQuery,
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
  saveImportedDocument,
  savePurchasePlan,
  sanitizeUser,
  saveUserProfile,
  storeAiConversation,
};
