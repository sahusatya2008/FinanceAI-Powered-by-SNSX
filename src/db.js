const fs = require("fs/promises");
const path = require("path");
const crypto = require("crypto");

const dataDir = path.join(__dirname, "..", "data");
const dbFile = path.join(dataDir, "financeai-db.json");

const defaultDb = {
  users: [],
  sessions: [],
};

let dbCache = null;
let writeQueue = Promise.resolve();

const clone = (value) => JSON.parse(JSON.stringify(value));

const generateId = (prefix = "rec") => `${prefix}_${crypto.randomUUID()}`;

async function persist() {
  if (!dbCache) return;

  const payload = JSON.stringify(dbCache, null, 2);
  writeQueue = writeQueue.then(async () => {
    await fs.mkdir(dataDir, { recursive: true });
    await fs.writeFile(dbFile, payload, "utf8");
  });

  await writeQueue;
}

async function ensureDatabase() {
  if (dbCache) return dbCache;

  await fs.mkdir(dataDir, { recursive: true });

  try {
    const raw = await fs.readFile(dbFile, "utf8");
    dbCache = { ...clone(defaultDb), ...JSON.parse(raw) };
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    dbCache = clone(defaultDb);
    await persist();
  }

  return dbCache;
}

async function getDatabase() {
  await ensureDatabase();
  return dbCache;
}

async function mutateDatabase(mutator) {
  const db = await getDatabase();
  const result = await mutator(db, { generateId });
  await persist();
  return result;
}

async function findUserByEmail(email) {
  const db = await getDatabase();
  return db.users.find((user) => user.email === email) || null;
}

async function getUserById(userId) {
  const db = await getDatabase();
  return db.users.find((user) => user.id === userId) || null;
}

module.exports = {
  clone,
  ensureDatabase,
  findUserByEmail,
  generateId,
  getDatabase,
  getUserById,
  mutateDatabase,
};
