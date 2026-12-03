import { randomUUID } from "node:crypto";
import type { ArchitectureMap, PrDiff, RepoFile, RepoMetadata } from "@repo-lens/shared";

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

  get(sessionId: string): Session | undefined {
    const session = this.sessions.get(sessionId);
    if (session) {
      session.lastAccessedAt = this.now();
    }
    return session;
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