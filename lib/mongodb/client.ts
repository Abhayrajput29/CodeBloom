import { MongoClient, type Db } from "mongodb";

declare global {
  var _mongoClientPromise: Promise<MongoClient> | undefined;
  var _mongoIndexesEnsured: boolean | undefined;
}

const DEFAULT_DB_NAME = "codebloom";

function resolveDefaultDbName(): string {
  const uri = process.env.MONGODB_URI;
  if (!uri) return DEFAULT_DB_NAME;
  const match = uri.match(/mongodb(?:\+srv)?:\/\/[^/]+\/([^/?]+)/i);
  const parsed = match?.[1]?.trim();
  return parsed ? decodeURIComponent(parsed) : DEFAULT_DB_NAME;
}

export function isMongoConfigured(): boolean {
  const uri = process.env.MONGODB_URI;
  if (!uri) return false;
  return uri.startsWith("mongodb://") || uri.startsWith("mongodb+srv://");
}

export function getMongoUri(): string {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error("MONGODB_URI is not configured in environment variables.");
  }
  return uri;
}

export async function getMongoClient(): Promise<MongoClient> {
  const uri = getMongoUri();

  if (!global._mongoClientPromise) {
    const envPool = Number(process.env.MONGODB_MAX_POOL_SIZE);
    const maxPoolSize = Number.isFinite(envPool) && envPool >= 5
      ? envPool
      : process.env.VERCEL
      ? 15
      : 50;
    const minPoolSize = process.env.VERCEL ? 0 : 5;

    const client = new MongoClient(uri, {
      maxPoolSize,
      minPoolSize,
      maxIdleTimeMS: 30_000,
      serverSelectionTimeoutMS: 4_000,
      connectTimeoutMS: 4_000,
      socketTimeoutMS: 10_000,
    });
    global._mongoClientPromise = client.connect().catch((err) => {
      global._mongoClientPromise = undefined;
      throw err;
    });
  }

  return global._mongoClientPromise;
}

export async function getMongoDb(dbName?: string): Promise<Db> {
  const client = await getMongoClient();
  const db = client.db(dbName || resolveDefaultDbName());
  if (!global._mongoIndexesEnsured) {
    global._mongoIndexesEnsured = true;
    const { ensureDatabaseIndexes } = await import("./schema-init");
    void ensureDatabaseIndexes(db).catch(() => {
      global._mongoIndexesEnsured = false;
    });
  }
  return db;
}
