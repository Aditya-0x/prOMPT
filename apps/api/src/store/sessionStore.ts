import { randomUUID } from "node:crypto";
import { BlobNotFoundError, get as blobGet, put as blobPut } from "@vercel/blob";
import type { ArchitectureMap, PrDiff, RepoFile, RepoMetadata } from "../shared/schemas.js";

export interface Session {
  sessionId: string;
  metadata: RepoMetadata;
  filesByPath: Map<string, RepoFile>;
  corpus: string;
  pr?: PrDiff;
  architectureMap: ArchitectureMap | null; // filled in Phase 3
  createdAt: number;
  lastAccessedAt: number;
}

export type NewSession = Omit<Session, "sessionId" | "createdAt" | "lastAccessedAt">;

interface SerializedSession {
  sessionId: string;
  metadata: RepoMetadata;
  files: Array<[string, RepoFile]>;
  corpus: string;
  pr?: PrDiff;
  architectureMap: ArchitectureMap | null;
  createdAt: number;
  lastAccessedAt: number;
}

function sessionBlobPath(sessionId: string): string {
  return `sessions/${sessionId}.json`;
}

function isBlobPersistenceEnabled(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}

function serializeSession(session: Session): string {
  const payload: SerializedSession = {
    sessionId: session.sessionId,
    metadata: session.metadata,
    files: [...session.filesByPath.entries()],
    corpus: session.corpus,
    pr: session.pr,
    architectureMap: session.architectureMap,
    createdAt: session.createdAt,
    lastAccessedAt: session.lastAccessedAt,
  };
  return JSON.stringify(payload);
}

function hydrateSession(raw: SerializedSession): Session {
  return {
    sessionId: raw.sessionId,
    metadata: raw.metadata,
    filesByPath: new Map(raw.files),
    corpus: raw.corpus,
    ...(raw.pr ? { pr: raw.pr } : {}),
    architectureMap: raw.architectureMap,
    createdAt: raw.createdAt,
    lastAccessedAt: raw.lastAccessedAt,
  };
}

export interface SessionStoreOptions {
  ttlMs?: number;
  sweepIntervalMs?: number;
  now?: () => number;
}

export class SessionStore {
  private readonly sessions = new Map<string, Session>();
  private readonly ttlMs: number;
  private readonly sweep: ReturnType<typeof setInterval> | undefined;
  private readonly now: () => number;

  constructor(opts: SessionStoreOptions = {}) {
    this.ttlMs = opts.ttlMs ?? 30 * 60_000;
    this.now = opts.now ?? Date.now;
    const sweepIntervalMs = opts.sweepIntervalMs ?? 60_000;
    if (opts.sweepIntervalMs !== 0) {
      this.sweep = setInterval(() => this.cleanup(), sweepIntervalMs);
      this.sweep.unref?.();
    }
  }

  create(session: NewSession): Session {
    const full: Session = {
      ...session,
      sessionId: randomUUID(),
      createdAt: this.now(),
      lastAccessedAt: this.now(),
    };
    this.sessions.set(full.sessionId, full);
    return full;
  }

  async createAsync(session: NewSession): Promise<Session> {
    const full = this.create(session);
    if (isBlobPersistenceEnabled()) {
      await blobPut(sessionBlobPath(full.sessionId), serializeSession(full), {
        access: "private",
        allowOverwrite: true,
        addRandomSuffix: false,
        contentType: "application/json",
      });
    }
    return full;
  }

  get(sessionId: string): Session | undefined {
    const session = this.sessions.get(sessionId);
    if (session) {
      session.lastAccessedAt = this.now();
    }
    return session;
  }

  async getAsync(sessionId: string): Promise<Session | undefined> {
    const local = this.get(sessionId);
    if (local) {
      return local;
    }
    if (!isBlobPersistenceEnabled() || !sessionId) {
      return undefined;
    }
    try {
      const result = await blobGet(sessionBlobPath(sessionId), {
        access: "private",
        useCache: false,
      });
      if (!result || result.statusCode !== 200) {
        return undefined;
      }
      const parsed = JSON.parse(await new Response(result.stream).text()) as SerializedSession;
      if (parsed.lastAccessedAt < this.now() - this.ttlMs) {
        return undefined;
      }
      const hydrated = hydrateSession(parsed);
      hydrated.lastAccessedAt = this.now();
      this.sessions.set(hydrated.sessionId, hydrated);
      return hydrated;
    } catch (error) {
      if (error instanceof BlobNotFoundError) {
        return undefined;
      }
      throw error;
    }
  }

  has(sessionId: string): boolean {
    return this.sessions.has(sessionId);
  }

  setArchitectureMap(sessionId: string, map: ArchitectureMap): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    session.architectureMap = map;
    return true;
  }

  async setArchitectureMapAsync(sessionId: string, map: ArchitectureMap): Promise<boolean> {
    const session = await this.getAsync(sessionId);
    if (!session) return false;
    session.architectureMap = map;
    session.lastAccessedAt = this.now();
    if (isBlobPersistenceEnabled()) {
      await blobPut(sessionBlobPath(sessionId), serializeSession(session), {
        access: "private",
        allowOverwrite: true,
        addRandomSuffix: false,
        contentType: "application/json",
      });
    }
    return true;
  }

  cleanup(): number {
    const cutoff = this.now() - this.ttlMs;
    let removed = 0;
    for (const [id, session] of this.sessions) {
      if (session.lastAccessedAt < cutoff) {
        this.sessions.delete(id);
        removed++;
      }
    }
    return removed;
  }

  stop(): void {
    if (this.sweep) {
      clearInterval(this.sweep);
    }
  }
}

export const sessionStore = new SessionStore();

process.on("SIGTERM", () => sessionStore.stop());
process.on("SIGINT", () => sessionStore.stop());