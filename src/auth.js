const crypto = require("crypto");

const { getDatabase, getUserById, mutateDatabase } = require("./db");

const sessionCookie = "financeai_session";
const sessionTtlDays = 14;

const normalizeToken = (token) => crypto.createHash("sha256").update(token).digest("hex");

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

async function verifyPassword(password, storedHash) {
  const [salt, hash] = String(storedHash || "").split(":");
  if (!salt || !hash) return false;

  const derived = crypto.scryptSync(password, salt, 64);
  const stored = Buffer.from(hash, "hex");

  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

async function createSession(userId) {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + sessionTtlDays * 24 * 60 * 60 * 1000).toISOString();

  await mutateDatabase((db, helpers) => {
    db.sessions = db.sessions.filter((session) => session.userId !== userId);
    db.sessions.push({
      id: helpers.generateId("session"),
      userId,
      tokenHash: normalizeToken(rawToken),
      expiresAt,
      createdAt: new Date().toISOString(),
    });
  });

  return rawToken;
}

function setSessionCookie(res, token) {
  res.setHeader(
    "Set-Cookie",
    `${sessionCookie}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${sessionTtlDays * 24 * 60 * 60}`
  );
}

function clearSessionCookie(res) {
  res.setHeader(
    "Set-Cookie",
    `${sessionCookie}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`
  );
}

function parseCookies(headerValue = "") {
  return headerValue
    .split(";")
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .reduce((acc, item) => {
      const splitIndex = item.indexOf("=");
      if (splitIndex === -1) return acc;
      const key = item.slice(0, splitIndex);
      const value = item.slice(splitIndex + 1);
      acc[key] = decodeURIComponent(value);
      return acc;
    }, {});
}

async function attachUser(req, _res, next) {
  const cookies = parseCookies(req.headers.cookie || "");
  const token = cookies[sessionCookie];

  req.authToken = null;
  req.user = null;

  if (!token) {
    next();
    return;
  }

  const db = await getDatabase();
  const tokenHash = normalizeToken(token);
  const session = db.sessions.find((entry) => entry.tokenHash === tokenHash) || null;

  if (!session || new Date(session.expiresAt).getTime() < Date.now()) {
    req.authToken = { raw: token, hash: tokenHash };
    next();
    return;
  }

  const user = await getUserById(session.userId);
  req.authToken = { raw: token, hash: tokenHash };
  req.user = user || null;
  next();
}

function requireUser(req, res, next) {
  if (!req.user) {
    res.status(401).json({ error: "Please log in to continue." });
    return;
  }
  next();
}

module.exports = {
  attachUser,
  clearSessionCookie,
  createSession,
  hashPassword,
  requireUser,
  setSessionCookie,
  verifyPassword,
};
