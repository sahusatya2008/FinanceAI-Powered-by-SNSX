const fs = require("fs/promises");
const path = require("path");
const pdfParse = require("pdf-parse");
const { parse } = require("csv-parse/sync");

const uploadsDir = path.join(__dirname, "..", "data", "uploads");

const questionStopWords = new Set([
  "a",
  "about",
  "all",
  "an",
  "and",
  "any",
  "are",
  "at",
  "be",
  "did",
  "do",
  "for",
  "from",
  "how",
  "i",
  "in",
  "is",
  "it",
  "many",
  "much",
  "my",
  "of",
  "on",
  "show",
  "spent",
  "statement",
  "that",
  "the",
  "this",
  "to",
  "total",
  "transaction",
  "transactions",
  "uploaded",
  "was",
  "what",
  "when",
  "where",
  "which",
  "with",
]);

const numberOrZero = (value) => {
  const cleaned = String(value ?? "")
    .replace(/[₹,]/g, "")
    .replace(/\((.*?)\)/, "-$1")
    .trim();
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : 0;
};

const formatMoney = (amount, currency = "INR") =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(numberOrZero(amount));

const normalizeDate = (value) => {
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

const ensureUploadsDir = async () => {
  await fs.mkdir(uploadsDir, { recursive: true });
  return uploadsDir;
};

const sanitizeName = (value) => String(value || "upload").replace(/[^a-z0-9._-]+/gi, "_");

const inferCategory = (description) => {
  const text = String(description || "").toLowerCase();
  if (/salary|payroll|bonus|freelance|consulting/.test(text)) return "income";
  if (/rent|lease|housing/.test(text)) return "housing";
  if (/swiggy|zomato|restaurant|cafe|food|grocery|mart|supermarket/.test(text)) return "food";
  if (/fuel|petrol|diesel|transport|ola|uber|metro|rail|bus/.test(text)) return "transport";
  if (/emi|loan|finance|bank emi|repayment/.test(text)) return "debt";
  if (/electricity|water|gas|broadband|internet|mobile|recharge|utility/.test(text)) return "utilities";
  if (/amazon|flipkart|myntra|shopping|retail/.test(text)) return "shopping";
  if (/hospital|medical|pharmacy|doctor|health/.test(text)) return "health";
  if (/school|college|education|tuition|course/.test(text)) return "education";
  if (/investment|mf|mutual|broker|nse|bse|sip/.test(text)) return "investment";
  return "general";
};

const normalizeMerchant = (description) =>
  String(description || "")
    .toLowerCase()
    .replace(/\b(upi|imps|neft|rtgs|pos|ecom|txn|ref|utr|via|transfer|payment|debit|credit)\b/g, " ")
    .replace(/[0-9]/g, " ")
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const unique = (values) => [...new Set(values)];

const average = (values = []) => {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
};

const statementColumnMap = {
  amount: ["amount", "amt", "value", "transaction amount"],
  balance: ["balance", "running balance", "closing balance"],
  credit: ["credit", "deposit", "cr", "withdrawal credit"],
  date: ["date", "transaction date", "value date", "txn date"],
  debit: ["debit", "withdrawal", "dr"],
  description: ["description", "narration", "details", "remarks", "particulars", "transaction details"],
};

const matchColumn = (headers, aliases) =>
  headers.find((header) => aliases.includes(String(header).trim().toLowerCase()));

const normalizeHeaders = (headers) =>
  headers.map((header) => String(header || "").trim().toLowerCase());

const getStatementColumns = (headers) => {
  const normalized = normalizeHeaders(headers);
  return {
    date: matchColumn(normalized, statementColumnMap.date),
    description: matchColumn(normalized, statementColumnMap.description),
    debit: matchColumn(normalized, statementColumnMap.debit),
    credit: matchColumn(normalized, statementColumnMap.credit),
    amount: matchColumn(normalized, statementColumnMap.amount),
    balance: matchColumn(normalized, statementColumnMap.balance),
  };
};

const guessTransactionFromRow = (row, columns) => {
  const getField = (name) => {
    const column = columns[name];
    if (!column) return "";
    const key = Object.keys(row).find((candidate) => String(candidate).trim().toLowerCase() === column);
    return key ? row[key] : "";
  };

  const date = normalizeDate(getField("date"));
  const description = String(getField("description") || "").trim() || "Imported statement entry";
  const debit = numberOrZero(getField("debit"));
  const credit = numberOrZero(getField("credit"));
  const rawAmount = numberOrZero(getField("amount"));
  const balance = numberOrZero(getField("balance"));

  let amount = 0;
  let kind = "expense";

  if (credit > 0) {
    amount = credit;
    kind = "income";
  } else if (debit > 0) {
    amount = debit;
    kind = "expense";
  } else if (rawAmount > 0) {
    amount = rawAmount;
    kind = /salary|refund|interest|credit|deposit/i.test(description) ? "income" : "expense";
  }

  if (!date || amount <= 0) return null;

  return {
    date,
    description,
    amount,
    kind,
    balance,
    category: inferCategory(description),
    merchant: normalizeMerchant(description),
  };
};

const parseCsvStatement = (text) => {
  const rows = parse(text, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    relax_column_count: true,
  });

  if (!rows.length) {
    return { transactions: [], summary: "No rows found in the statement file." };
  }

  const columns = getStatementColumns(Object.keys(rows[0]));
  const transactions = rows
    .map((row) => guessTransactionFromRow(row, columns))
    .filter(Boolean);

  return {
    transactions,
    summary: `${transactions.length} bank transactions imported from structured statement data.`,
  };
};

const parseStatementLine = (line) => {
  const cleanLine = String(line || "").replace(/\s+/g, " ").trim();
  const dateMatch = cleanLine.match(/^((?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4})|(?:\d{4}-\d{2}-\d{2}))\s+(.+)$/);
  if (!dateMatch) return null;

  const date = normalizeDate(dateMatch[1]);
  const remainder = dateMatch[2];
  const numberMatches = [...remainder.matchAll(/-?[\d,]+(?:\.\d{1,2})?/g)].map((match) => ({
    raw: match[0],
    value: numberOrZero(match[0]),
  }));

  if (!date || !numberMatches.length) return null;

  let amount = numberMatches[numberMatches.length - 1].value;
  let balance = 0;
  if (numberMatches.length >= 2) {
    amount = numberMatches[numberMatches.length - 2].value;
    balance = numberMatches[numberMatches.length - 1].value;
  }

  if (amount <= 0) return null;

  const description = remainder
    .replace(/-?[\d,]+(?:\.\d{1,2})?/g, " ")
    .replace(/\b(cr|dr|credit|debit)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  const kind = /\b(cr|credit)\b/i.test(remainder) || /salary|interest|refund|credit|deposit|cashback/i.test(description)
    ? "income"
    : "expense";

  return {
    date,
    description: description || "Imported statement entry",
    amount,
    kind,
    balance,
    category: inferCategory(description),
    merchant: normalizeMerchant(description),
  };
};

const parseStatementTextLines = (text) => {
  const lines = String(text || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const transactions = lines
    .map((line) => parseStatementLine(line))
    .filter(Boolean);

  return {
    transactions,
    summary: transactions.length
      ? `${transactions.length} statement rows were parsed from extracted text.`
      : "The file text was extracted, but no bank rows were confidently recognized.",
  };
};

const detectReceiptTotals = (text) => {
  const lines = String(text || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  let merchant = lines[0] || "Imported receipt";
  let total = 0;
  let tax = 0;
  let date = "";

  lines.forEach((line) => {
    if (!date) {
      const maybeDate = normalizeDate(line.match(/(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}-\d{2}-\d{2})/)?.[1]);
      if (maybeDate) date = maybeDate;
    }

    if (/merchant|store|mart|supermarket|retail|ltd|pvt/i.test(line) && merchant === lines[0]) {
      merchant = line;
    }

    const totalMatch = line.match(/(?:grand total|total amount|amount due|net amount|invoice total|bill amount|total)\D*([\d,]+(?:\.\d{1,2})?)/i);
    if (totalMatch) {
      total = Math.max(total, numberOrZero(totalMatch[1]));
    }

    const taxMatch = line.match(/(?:tax|gst|vat|cgst|sgst|igst)\D*([\d,]+(?:\.\d{1,2})?)/i);
    if (taxMatch) {
      tax += numberOrZero(taxMatch[1]);
    }
  });

  if (!total) {
    total = Math.max(
      0,
      ...lines
        .map((line) => line.match(/([\d,]+(?:\.\d{1,2})?)/g) || [])
        .flat()
        .map((value) => numberOrZero(value))
    );
  }

  return {
    merchant,
    total,
    tax,
    date: date || new Date().toISOString().slice(0, 10),
    summary: total
      ? `Receipt processed for ${merchant} with a detected total of ${formatMoney(total)}.`
      : "Text was extracted from the receipt, but the total could not be read confidently.",
  };
};

const getTopTransactions = (transactions = [], count = 5) =>
  [...transactions]
    .sort((a, b) => b.amount - a.amount)
    .slice(0, count);

const getRecurringMerchants = (transactions = []) => {
  const counts = new Map();

  transactions.forEach((tx) => {
    const merchant = normalizeMerchant(tx.merchant || tx.description);
    if (!merchant || merchant.length < 3) return;
    const summary = counts.get(merchant) || { merchant, count: 0, total: 0 };
    summary.count += 1;
    summary.total += numberOrZero(tx.amount);
    counts.set(merchant, summary);
  });

  return [...counts.values()]
    .filter((entry) => entry.count > 1)
    .sort((a, b) => b.count - a.count || b.total - a.total)
    .slice(0, 5);
};

const getCategoryBreakdown = (transactions = []) => {
  const groups = new Map();

  transactions
    .filter((tx) => tx.kind !== "income")
    .forEach((tx) => {
      const category = String(tx.category || inferCategory(tx.description) || "general").toLowerCase();
      groups.set(category, (groups.get(category) || 0) + numberOrZero(tx.amount));
    });

  return [...groups.entries()]
    .map(([category, amount]) => ({ category, amount }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 6);
};

const summarizeStatement = (transactions, currency = "INR") => {
  const ordered = [...transactions].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const totalCredits = ordered
    .filter((tx) => tx.kind === "income")
    .reduce((sum, tx) => sum + tx.amount, 0);
  const totalDebits = ordered
    .filter((tx) => tx.kind !== "income")
    .reduce((sum, tx) => sum + tx.amount, 0);
  const largest = getTopTransactions(ordered, 1)[0] || null;
  const credits = ordered.filter((tx) => tx.kind === "income");
  const debits = ordered.filter((tx) => tx.kind !== "income");
  const balances = ordered.filter((tx) => numberOrZero(tx.balance) > 0);
  const recurringMerchants = getRecurringMerchants(ordered);
  const categoryBreakdown = getCategoryBreakdown(ordered);

  return {
    transactionCount: ordered.length,
    totalCredits,
    totalDebits,
    averageCredit: average(credits.map((tx) => tx.amount)),
    averageDebit: average(debits.map((tx) => tx.amount)),
    openingBalance: balances[0]?.balance || 0,
    closingBalance: balances[balances.length - 1]?.balance || 0,
    largestTransaction: largest,
    firstDate: ordered[0]?.date || "",
    lastDate: ordered[ordered.length - 1]?.date || "",
    recurringMerchants,
    categoryBreakdown,
    summary: ordered.length
      ? `Imported ${ordered.length} entries. Credits ${formatMoney(totalCredits, currency)} and debits ${formatMoney(totalDebits, currency)}.`
      : "No transaction rows were recognized.",
    currency,
  };
};

const getTesseract = () => require("tesseract.js");

const extractTextFromFile = async (file) => {
  const extension = path.extname(file.originalname || file.filename || "").toLowerCase();
  const mime = String(file.mimetype || "");

  if (mime.includes("csv") || extension === ".csv") {
    const text = await fs.readFile(file.path, "utf8");
    return { text, mode: "csv" };
  }

  if (mime.includes("text") || extension === ".txt") {
    const text = await fs.readFile(file.path, "utf8");
    return { text, mode: "text" };
  }

  if (mime.includes("pdf") || extension === ".pdf") {
    const buffer = await fs.readFile(file.path);
    const parsed = await pdfParse(buffer);
    return { text: parsed.text || "", mode: "pdf" };
  }

  if (mime.startsWith("image/") || [".png", ".jpg", ".jpeg", ".webp"].includes(extension)) {
    const Tesseract = getTesseract();
    const result = await Tesseract.recognize(file.path, "eng");
    return { text: result.data.text || "", mode: "ocr" };
  }

  const fallbackText = await fs.readFile(file.path, "utf8").catch(() => "");
  return { text: fallbackText, mode: "unknown" };
};

async function prepareUploadFile(file) {
  await ensureUploadsDir();
  if (!file || !file.path) throw new Error("Uploaded file is missing.");

  return {
    ...file,
    storedName: sanitizeName(file.filename || file.originalname),
    extension: path.extname(file.originalname || file.filename || "").toLowerCase(),
  };
}

async function importBankStatement(file, metadata = {}) {
  const prepared = await prepareUploadFile(file);
  const extracted = await extractTextFromFile(prepared);
  const parsed = extracted.mode === "csv"
    ? parseCsvStatement(extracted.text)
    : parseStatementTextLines(extracted.text);
  const statement = summarizeStatement(parsed.transactions, "INR");

  return {
    documentType: "bank_statement",
    label: metadata.label || prepared.originalname || "Bank statement",
    accountName: metadata.accountName || "",
    bankName: metadata.bankName || "",
    familyMemberId: metadata.familyMemberId || "",
    extractedMode: extracted.mode,
    extractedText: extracted.text.slice(0, 20000),
    parserSummary: parsed.summary,
    statement,
    transactions: parsed.transactions,
    receipt: null,
    filename: prepared.originalname,
    path: prepared.path,
    mimetype: prepared.mimetype,
  };
}

async function importReceiptOrBill(file, metadata = {}) {
  const prepared = await prepareUploadFile(file);
  const extracted = await extractTextFromFile(prepared);
  const receipt = detectReceiptTotals(extracted.text);

  return {
    documentType: metadata.kind === "bill" ? "bill" : "receipt",
    label: metadata.label || prepared.originalname || "Imported receipt",
    familyMemberId: metadata.familyMemberId || "",
    extractedMode: extracted.mode,
    extractedText: extracted.text.slice(0, 20000),
    parserSummary: receipt.summary,
    statement: null,
    transactions: receipt.total > 0
      ? [{
          date: receipt.date,
          description: receipt.merchant,
          amount: receipt.total,
          kind: "expense",
          balance: 0,
          category: metadata.category || "receipt",
          merchant: normalizeMerchant(receipt.merchant),
        }]
      : [],
    receipt,
    filename: prepared.originalname,
    path: prepared.path,
    mimetype: prepared.mimetype,
  };
}

const keywordScore = (text, question) => {
  const haystack = String(text || "").toLowerCase();
  const words = String(question || "")
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.replace(/[^a-z0-9]/g, ""))
    .filter((word) => word.length > 2 && !questionStopWords.has(word));
  return unique(words).reduce((score, word) => score + (haystack.includes(word) ? 1 : 0), 0);
};

const extractQuestionDate = (question) =>
  normalizeDate(String(question || "").match(/(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}-\d{2}-\d{2})/)?.[1]);

const getQuestionKeywords = (question) =>
  String(question || "")
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.replace(/[^a-z0-9]/g, ""))
    .filter((word) => word.length > 2 && !questionStopWords.has(word));

const filterTransactionsByQuestion = (transactions, question) => {
  const lower = String(question || "").toLowerCase();
  const dateFilter = extractQuestionDate(question);
  const wantsIncome = /(credit|received|salary|income|money in|refund)/.test(lower);
  const wantsExpense = /(spent|debit|expense|paid|outflow|purchase|emi)/.test(lower);
  const keywords = getQuestionKeywords(question);

  return transactions
    .map((tx) => {
      const baseScore = keywordScore(`${tx.description} ${tx.category || ""} ${tx.merchant || ""} ${tx.date}`, question);
      let score = baseScore;
      if (dateFilter && tx.date === dateFilter) score += 4;
      if ((baseScore > 0 || (!keywords.length && !dateFilter)) && wantsIncome && tx.kind === "income") score += 2;
      if ((baseScore > 0 || (!keywords.length && !dateFilter)) && wantsExpense && tx.kind !== "income") score += 2;
      return { ...tx, score, baseScore };
    })
    .filter((tx) => {
      if (dateFilter && tx.date === dateFilter) return true;
      if (!keywords.length) return tx.score > 0;
      return tx.baseScore > 0;
    })
    .sort((a, b) => b.score - a.score || b.amount - a.amount)
    .slice(0, 8);
};

const fallbackTextMatches = (document, question) => {
  const lines = String(document.extractedText || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  return lines
    .map((line) => ({ line, score: keywordScore(line, question) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.line.length - b.line.length)
    .slice(0, 3)
    .map((entry) => entry.line);
};

const answerStatementQuestion = (document, question, currency = "INR") => {
  const lower = String(question || "").toLowerCase();
  const txs = document.transactions || [];
  const summary = document.statement || summarizeStatement(txs, currency);
  const top = getTopTransactions(txs);
  const matches = filterTransactionsByQuestion(txs, question);
  const wantsCount = /(how many|number of|count)/.test(lower);
  const wantsTotal = /(how much|total|sum)/.test(lower);

  if (/total credit|credit total|money in|income/.test(lower)) {
    return {
      headline: "Statement credits",
      body: `Total credits in this statement are ${formatMoney(summary.totalCredits, currency)}.`,
      bullets: top
        .filter((tx) => tx.kind === "income")
        .slice(0, 3)
        .map((tx) => `${tx.date}: ${tx.description} ${formatMoney(tx.amount, currency)}`),
    };
  }

  if (/total debit|debit total|spent|expense|outflow/.test(lower) && !matches.length) {
    return {
      headline: "Statement debits",
      body: `Total debits in this statement are ${formatMoney(summary.totalDebits, currency)}.`,
      bullets: top
        .filter((tx) => tx.kind !== "income")
        .slice(0, 3)
        .map((tx) => `${tx.date}: ${tx.description} ${formatMoney(tx.amount, currency)}`),
    };
  }

  if (/average credit|avg credit|average income/.test(lower)) {
    return {
      headline: "Average credit",
      body: `Average credit size is ${formatMoney(summary.averageCredit, currency)}.`,
      bullets: [
        `Credit count: ${txs.filter((tx) => tx.kind === "income").length}`,
        `Total credits: ${formatMoney(summary.totalCredits, currency)}`,
        `Statement period: ${summary.firstDate || "Unknown"} to ${summary.lastDate || "Unknown"}`,
      ],
    };
  }

  if (/average debit|avg debit|average spend/.test(lower)) {
    return {
      headline: "Average debit",
      body: `Average debit size is ${formatMoney(summary.averageDebit, currency)}.`,
      bullets: [
        `Debit count: ${txs.filter((tx) => tx.kind !== "income").length}`,
        `Total debits: ${formatMoney(summary.totalDebits, currency)}`,
        `Statement period: ${summary.firstDate || "Unknown"} to ${summary.lastDate || "Unknown"}`,
      ],
    };
  }

  if (/opening balance|starting balance|first balance/.test(lower)) {
    return {
      headline: "Opening balance",
      body: `Opening balance is ${formatMoney(summary.openingBalance, currency)}.`,
      bullets: [
        `First dated row: ${summary.firstDate || "Unknown"}`,
        `Closing balance: ${formatMoney(summary.closingBalance, currency)}`,
        `Parsed rows: ${summary.transactionCount}`,
      ],
    };
  }

  if (/closing balance|ending balance|final balance|available balance/.test(lower)) {
    return {
      headline: "Closing balance",
      body: `Closing balance is ${formatMoney(summary.closingBalance, currency)}.`,
      bullets: [
        `Last dated row: ${summary.lastDate || "Unknown"}`,
        `Opening balance: ${formatMoney(summary.openingBalance, currency)}`,
        `Parsed rows: ${summary.transactionCount}`,
      ],
    };
  }

  if (/largest|biggest|highest/.test(lower)) {
    const item = top[0];
    return {
      headline: "Largest entry",
      body: item
        ? `${item.description} on ${item.date} is the largest captured transaction at ${formatMoney(item.amount, currency)}.`
        : "No transaction was recognized strongly enough to rank.",
      bullets: top.slice(0, 3).map((tx) => `${tx.date}: ${tx.description} ${formatMoney(tx.amount, currency)}`),
    };
  }

  if (/recurring|repeat|subscription|repeated/.test(lower)) {
    const recurring = summary.recurringMerchants || [];
    return {
      headline: "Recurring patterns",
      body: recurring.length
        ? `${recurring[0].merchant} appears most often with ${recurring[0].count} entries.`
        : "No repeat merchant pattern was strong enough to mark as recurring.",
      bullets: recurring.length
        ? recurring.map((entry) => `${entry.merchant}: ${entry.count} entries totaling ${formatMoney(entry.total, currency)}`)
        : [`Parsed rows: ${summary.transactionCount}`, `Statement period: ${summary.firstDate || "Unknown"} to ${summary.lastDate || "Unknown"}`],
    };
  }

  if (/category|categories|where did i spend/.test(lower)) {
    const breakdown = summary.categoryBreakdown || [];
    return {
      headline: "Spend categories",
      body: breakdown.length
        ? `${breakdown[0].category} is the largest debit bucket at ${formatMoney(breakdown[0].amount, currency)}.`
        : "No category breakdown was formed from the imported rows.",
      bullets: breakdown.length
        ? breakdown.map((entry) => `${entry.category}: ${formatMoney(entry.amount, currency)}`)
        : [`Total debits: ${formatMoney(summary.totalDebits, currency)}`],
    };
  }

  if (matches.length) {
    const lead = matches[0];
    const relevant = /(credit|received|salary|income)/.test(lower)
      ? matches.filter((tx) => tx.kind === "income")
      : /(spent|debit|expense|paid|outflow)/.test(lower)
        ? matches.filter((tx) => tx.kind !== "income")
        : matches;
    const workingSet = relevant.length ? relevant : matches;
    const total = workingSet.reduce((sum, tx) => sum + numberOrZero(tx.amount), 0);

    if (wantsCount) {
      return {
        headline: "Matched transactions",
        body: `I found ${workingSet.length} matching transaction(s) in this document.`,
        bullets: workingSet.slice(0, 5).map((tx) => `${tx.date}: ${tx.description} ${formatMoney(tx.amount, currency)}`),
      };
    }

    if (wantsTotal || workingSet.length > 1) {
      return {
        headline: "Matched total",
        body: `Matching entries total ${formatMoney(total, currency)} across ${workingSet.length} transaction(s).`,
        bullets: workingSet.slice(0, 5).map((tx) => `${tx.date}: ${tx.description} ${formatMoney(tx.amount, currency)}`),
      };
    }

    return {
      headline: "Closest match",
      body: `The closest matching entry is ${lead.description} on ${lead.date} for ${formatMoney(lead.amount, currency)}.`,
      bullets: workingSet.slice(0, 5).map((tx) => `${tx.date}: ${tx.description} ${formatMoney(tx.amount, currency)}`),
    };
  }

  const textMatches = fallbackTextMatches(document, question);
  if (textMatches.length) {
    return {
      headline: "Text match",
      body: "The exact row was not parsed into a transaction, but these statement lines are the closest textual matches.",
      bullets: textMatches,
    };
  }

  return {
    headline: "Statement summary",
    body: document.parserSummary || summary.summary || "The uploaded statement was processed and stored.",
    bullets: [
      `Transactions parsed: ${summary.transactionCount || txs.length || 0}`,
      `Credits: ${formatMoney(summary.totalCredits || 0, currency)}`,
      `Debits: ${formatMoney(summary.totalDebits || 0, currency)}`,
    ],
  };
};

const answerReceiptQuestion = (document, question, currency = "INR") => {
  const lower = String(question || "").toLowerCase();
  const receipt = document.receipt || {};

  if (/gst|tax|vat|cgst|sgst|igst/.test(lower)) {
    return {
      headline: "Receipt tax",
      body: `Detected tax is ${formatMoney(receipt.tax || 0, currency)}.`,
      bullets: [
        `Merchant: ${receipt.merchant || "Unknown"}`,
        `Date: ${receipt.date || "Unknown"}`,
        `Total: ${formatMoney(receipt.total || 0, currency)}`,
      ],
    };
  }

  if (/merchant|seller|store|shop|who/.test(lower)) {
    return {
      headline: "Receipt merchant",
      body: `The detected merchant is ${receipt.merchant || "Unknown"}.`,
      bullets: [
        `Date: ${receipt.date || "Unknown"}`,
        `Total: ${formatMoney(receipt.total || 0, currency)}`,
        `Tax: ${formatMoney(receipt.tax || 0, currency)}`,
      ],
    };
  }

  if (/date|when/.test(lower)) {
    return {
      headline: "Receipt date",
      body: `The detected receipt date is ${receipt.date || "Unknown"}.`,
      bullets: [
        `Merchant: ${receipt.merchant || "Unknown"}`,
        `Total: ${formatMoney(receipt.total || 0, currency)}`,
        `Tax: ${formatMoney(receipt.tax || 0, currency)}`,
      ],
    };
  }

  if (/total|amount|how much/.test(lower)) {
    return {
      headline: "Receipt total",
      body: `Detected total is ${formatMoney(receipt.total || 0, currency)}.`,
      bullets: [
        `Merchant: ${receipt.merchant || "Unknown"}`,
        `Date: ${receipt.date || "Unknown"}`,
        `Tax: ${formatMoney(receipt.tax || 0, currency)}`,
      ],
    };
  }

  return {
    headline: "Receipt summary",
    body: receipt.summary || "The uploaded bill or receipt was processed.",
    bullets: [
      `Merchant: ${receipt.merchant || "Unknown"}`,
      `Date: ${receipt.date || "Unknown"}`,
      `Total: ${formatMoney(receipt.total || 0, currency)}`,
    ],
  };
};

function answerDocumentQuestion(document, question, currency = "INR") {
  if (!document) {
    return {
      headline: "Document missing",
      body: "Select an uploaded statement, bill, or receipt first.",
      bullets: [],
    };
  }

  if (document.documentType === "bank_statement") {
    return answerStatementQuestion(document, question, currency);
  }

  return answerReceiptQuestion(document, question, currency);
}

module.exports = {
  answerDocumentQuestion,
  ensureUploadsDir,
  importBankStatement,
  importReceiptOrBill,
  uploadsDir,
};
