/**
 * Integration tests for GET /api/health
 *
 * Validates: Requirements 10.2, 10.3
 *
 * Property 5: Health payload conformance — the endpoint must return 200 and a
 * body that passes HealthResponseSchema.safeParse; the PORT env var must be
 * respected when binding the server.
 */
import http from "node:http";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { HealthResponseSchema } from "@repo-lens/shared";
import { createApp, resolvePort } from "./app.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function startServer(): Promise<{ server: http.Server; port: number }> {
  return new Promise((resolve, reject) => {
    const app = createApp();
    const server = http.createServer(app);
    // Port 0 → OS picks a free ephemeral port
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("Unexpected server address format"));
        return;
      }
      resolve({ server, port: addr.port });
    });
    server.once("error", reject);
  });
}

function stopServer(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

async function getJson(url: string): Promise<{ status: number; body: unknown }> {
  const res = await fetch(url);
  const body: unknown = await res.json();
  return { status: res.status, body };
}

// ---------------------------------------------------------------------------
// Integration tests
// ---------------------------------------------------------------------------

describe("GET /api/health", () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    const started = await startServer();
    server = started.server;
    baseUrl = `http://127.0.0.1:${started.port}`;
  });

  afterAll(async () => {
    await stopServer(server);
  });

  it("responds with HTTP 200", async () => {
    const { status } = await getJson(`${baseUrl}/api/health`);
    expect(status).toBe(200);
  });

  it("body passes HealthResponseSchema.safeParse", async () => {
    const { body } = await getJson(`${baseUrl}/api/health`);
    const result = HealthResponseSchema.safeParse(body);
    expect(
      result.success,
      `Schema errors: ${JSON.stringify((result as { error?: unknown }).error)}`,
    ).toBe(true);
  });

  it("status field is 'ok'", async () => {
    const { body } = await getJson(`${baseUrl}/api/health`);
    const parsed = HealthResponseSchema.parse(body);
    expect(parsed.status).toBe("ok");
  });

  it("version is a non-empty string", async () => {
    const { body } = await getJson(`${baseUrl}/api/health`);
    const parsed = HealthResponseSchema.parse(body);
    expect(typeof parsed.version).toBe("string");
    expect(parsed.version.length).toBeGreaterThan(0);
  });

  it("timestamp is a valid ISO 8601 datetime string", async () => {
    const { body } = await getJson(`${baseUrl}/api/health`);
    const parsed = HealthResponseSchema.parse(body);
    const date = new Date(parsed.timestamp);
    expect(Number.isNaN(date.getTime())).toBe(false);
    // zod datetime() requires full ISO-8601 with Z or offset
    expect(parsed.timestamp).toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
  });
});

// ---------------------------------------------------------------------------
// resolvePort — PORT env var is respected (unit tests, no I/O)
// ---------------------------------------------------------------------------

describe("resolvePort", () => {
  it("returns 4000 when PORT is not set", () => {
    expect(resolvePort({})).toBe(4000);
  });

  it("returns the numeric value of PORT when set", () => {
    expect(resolvePort({ PORT: "5555" })).toBe(5555);
  });

  it("falls back to 4000 for a non-numeric PORT value", () => {
    expect(resolvePort({ PORT: "abc" })).toBe(4000);
  });

  it("falls back to 4000 for PORT=0 (invalid port)", () => {
    expect(resolvePort({ PORT: "0" })).toBe(4000);
  });
});
