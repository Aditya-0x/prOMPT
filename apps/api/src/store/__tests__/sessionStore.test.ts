import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionStore, type NewSession } from "../sessionStore.js";

function makeSession(): NewSession {
  return {
    metadata: {
      owner: "o", repo: "r", defaultBranch: "main", description: null, language: "TS",
      stars: 0, forks: 0, pushedAt: "now", headSha: "abc",
    },
    filesByPath: new Map(),
    corpus: "",
    architectureMap: null,
  };
}

describe("SessionStore", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("creates and gets sessions, refreshing lastAccessedAt", () => {
    const store = new SessionStore({ sweepIntervalMs: 0 });
    const session = store.create(makeSession());
    expect(store.has(session.sessionId)).toBe(true);
    vi.advanceTimersByTime(10_000);
    store.get(session.sessionId);
    vi.advanceTimersByTime(25 * 60_000);
    // 35 min total but refreshed at 10 min → 25 min since access < 30 min TTL → alive
    expect(store.has(session.sessionId)).toBe(true);
    store.stop();
  });

  it("expires sessions after the TTL without access", () => {
    const store = new SessionStore({ sweepIntervalMs: 0 });
    const session = store.create(makeSession());
    vi.advanceTimersByTime(31 * 60_000);
    store.cleanup();
    expect(store.has(session.sessionId)).toBe(false);
    store.stop();
  });

  it("sweep timer removes expired sessions", () => {
    const store = new SessionStore({ ttlMs: 1000, sweepIntervalMs: 5000 });
    const session = store.create(makeSession());
    vi.advanceTimersByTime(6000);
    expect(store.has(session.sessionId)).toBe(false);
    store.stop();
  });

  it("stop() cancels the timer", () => {
    const store = new SessionStore({ ttlMs: 1000, sweepIntervalMs: 5000 });
    const session = store.create(makeSession());
    store.stop();
    vi.advanceTimersByTime(6000);
    expect(store.has(session.sessionId)).toBe(true);
    store.stop();
  });
});