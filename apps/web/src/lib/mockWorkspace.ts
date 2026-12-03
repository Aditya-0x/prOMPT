import type {
  ArchitectureMap,
  AskResponse,
  ConnectionExplanation,
  FileContentResponse,
  IngestResponse,
  PrAnalysis,
  UsageMetrics,
} from "@repo-lens/shared";

export interface MockWorkspaceBundle {
  ingest: IngestResponse;
  architectureMap: ArchitectureMap;
  initialUsage: UsageMetrics;
  connectionUsage: UsageMetrics;
  files: Record<string, FileContentResponse>;
  connections: Record<string, ConnectionExplanation>;
  prAnalysis?: PrAnalysis;
}

const FILE_WEB_CHECKOUT = [
  'import { useState } from "react";',
  'import type { CreateOrderRequest, OrderReceipt } from "@acme/shared";',
  "",
  "export interface CheckoutPanelProps {",
  "  cartId: string;",
  "  totalCents: number;",
  "}",
  "",
  "export function CheckoutPanel({ cartId, totalCents }: CheckoutPanelProps) {",
  '  const [status, setStatus] = useState<"idle" | "submitting" | "done">("idle");',
  "",
  "  async function handleSubmit(): Promise<OrderReceipt> {",
  '    setStatus("submitting");',
  "    const payload: CreateOrderRequest = { cartId, totalCents, currency: \"USD\" };",
  '    const response = await fetch("/api/orders", {',
  '      method: "POST",',
  '      headers: { "Content-Type": "application/json" },',
  "      body: JSON.stringify(payload),",
  "    });",
  '    if (!response.ok) throw new Error("Order creation failed");',
  '    setStatus("done");',
  "    return (await response.json()) as OrderReceipt;",
  "  }",
  "",
  "  return { status, handleSubmit };",
  "}",
].join("\n");

const FILE_SHARED_CONTRACTS = [
  'import { z } from "zod";',
  "",
  "export const CreateOrderRequestSchema = z.object({",
  "  cartId: z.string().min(1),",
  "  totalCents: z.number().int().positive(),",
  '  currency: z.enum(["USD", "EUR"]),',
  "});",
  "",
  "export type CreateOrderRequest = z.infer<typeof CreateOrderRequestSchema>;",
  "",
  "export interface OrderReceipt {",
  "  orderId: string;",
  '  status: "pending" | "paid";',
  "  chargeId: string;",
  "}",
  "",
  "export interface OrderCreatedEvent {",
  '  type: "order.created";',
  "  orderId: string;",
  "  totalCents: number;",
  "}",
].join("\n");

const FILE_API_ORDERS_ROUTE = [
  'import { Router } from "express";',
  'import { CreateOrderRequestSchema } from "@acme/shared";',
  'import { processOrder } from "../services/orderProcessor.js";',
  "",
  "export const ordersRouter = Router();",
  "",
  'ordersRouter.post("/api/orders", async (req, res, next) => {',
  "  try {",
  "    const input = CreateOrderRequestSchema.parse(req.body);",
  "    const receipt = await processOrder(input);",
  "    res.status(201).json(receipt);",
  "  } catch (error) {",
  "    next(error);",
  "  }",
  "});",
].join("\n");

const FILE_API_PROCESSOR = [
  'import type { CreateOrderRequest, OrderReceipt } from "@acme/shared";',
  'import { insertOrderRecord } from "../db/ordersRepo.js";',
  'import { chargeStripeCard } from "../clients/stripeGateway.js";',
  'import { publishOrderEvent } from "../events/eventBus.js";',
  "",
  "export async function processOrder(input: CreateOrderRequest): Promise<OrderReceipt> {",
  "  const charge = await chargeStripeCard(input.totalCents, input.currency);",
  "  const orderId = await insertOrderRecord({",
  "    cartId: input.cartId,",
  "    totalCents: input.totalCents,",
  "    chargeId: charge.id,",
  "  });",
  "  await publishOrderEvent({",
  '    type: "order.created",',
  "    orderId,",
  "    totalCents: input.totalCents,",
  "  });",
  '  return { orderId, status: "paid", chargeId: charge.id };',
  "}",
].join("\n");

const FILE_DB_ORDERS_REPO = [
  'import { sql } from "./pool.js";',
  "",
  "export interface NewOrderRow {",
  "  cartId: string;",
  "  totalCents: number;",
  "  chargeId: string;",
  "}",
  "",
  "export async function insertOrderRecord(row: NewOrderRow): Promise<string> {",
  "  const result = await sql`",
  "    INSERT INTO orders (cart_id, total_cents, charge_id)",
  "    VALUES (${row.cartId}, ${row.totalCents}, ${row.chargeId})",
  "    RETURNING id",
  "  `;",
  "  return result[0].id;",
  "}",
].join("\n");

const FILE_EVENT_BUS = [
  'import type { OrderCreatedEvent } from "@acme/shared";',
  "",
  "const subscribers: Array<(event: OrderCreatedEvent) => Promise<void>> = [];",
  "",
  "export function onOrderCreated(handler: (event: OrderCreatedEvent) => Promise<void>): void {",
  "  subscribers.push(handler);",
  "}",
  "",
  "export async function publishOrderEvent(event: OrderCreatedEvent): Promise<void> {",
  "  await Promise.all(subscribers.map((fn) => fn(event)));",
  "}",
].join("\n");

const FILE_STRIPE_GATEWAY = [
  "export interface StripeChargeResult {",
  "  id: string;",
  '  status: "succeeded";',
  "}",
  "",
  "export async function chargeStripeCard(",
  "  amountCents: number,",
  "  currency: string,",
  "): Promise<StripeChargeResult> {",
  '  const res = await fetch("https://api.stripe.com/v1/payment_intents", {',
  '    method: "POST",',
  "    body: new URLSearchParams({ amount: String(amountCents), currency }),",
  "  });",
  '  if (!res.ok) throw new Error("Stripe gateway rejected charge");',
  "  return (await res.json()) as StripeChargeResult;",
  "}",
].join("\n");

const FILE_DOCKER_COMPOSE = [
  "services:",
  "  api:",
  "    build: ../../apps/api",
  "    ports:",
  '      - "4000:4000"',
  "    depends_on:",
  "      - postgres",
  "  postgres:",
  "    image: postgres:16-alpine",
  "    environment:",
  "      POSTGRES_DB: commerce",
].join("\n");

function toFileResponse(content: string): FileContentResponse {
  return {
    content,
    lineCount: content.split("\n").length,
  };
}

export const MOCK_WORKSPACE_DATA: MockWorkspaceBundle = {
  ingest: {
    sessionId: "mock-session-demo",
    repo: {
      owner: "acme",
      repo: "commerce-core",
      defaultBranch: "main",
      description: "Sample multi-layer checkout architecture preview (offline mock)",
      language: "TypeScript",
      stars: 4280,
      forks: 312,
      pushedAt: "2026-12-01T10:00:00Z",
      headSha: "8f3c21a9e74b",
    },
    stats: {
      fileCount: 8,
      totalLines: 141,
      estimatedTokens: 184200,
      skippedCount: 0,
    },
    fileTree: [
      "apps/web/src/components/CheckoutPanel.tsx",
      "packages/shared/src/contracts.ts",
      "apps/api/src/routes/orders.ts",
      "apps/api/src/services/orderProcessor.ts",
      "apps/api/src/db/ordersRepo.ts",
      "apps/api/src/events/eventBus.ts",
      "apps/api/src/clients/stripeGateway.ts",
      "infra/docker/docker-compose.yml",
    ],
  },
  initialUsage: {
    promptTokenCount: 184200,
    cachedContentTokenCount: 0,
    candidatesTokenCount: 1420,
  },
  connectionUsage: {
    promptTokenCount: 184680,
    cachedContentTokenCount: 175446,
    candidatesTokenCount: 512,
  },
  architectureMap: {
    repoSummary:
      "Full-stack checkout workspace uniting a React frontend, Express order API, PostgreSQL persistence, async domain event bus, shared Zod contracts, and Stripe billing integration.",
    techStack: ["React 19", "TypeScript", "Express", "Zod", "PostgreSQL", "Docker"],
    entryPoints: [
      {
        filePath: "apps/web/src/components/CheckoutPanel.tsx",
        startLine: 9,
        endLine: 23,
        symbol: "CheckoutPanel",
        reason: "Primary UI entry point submitting checkout payloads to the backend.",
        verified: true,
      },
      {
        filePath: "apps/api/src/routes/orders.ts",
        startLine: 7,
        endLine: 15,
        symbol: "ordersRouter",
        reason: "HTTP API entrypoint validating and dispatching order creation requests.",
        verified: true,
      },
    ],
    nodes: [
      {
        id: "checkout-ui",
        label: "Checkout UI",
        layer: "frontend",
        summary: "Captures payment state and submits validated checkout payloads to the Orders API.",
        files: ["apps/web/src/components/CheckoutPanel.tsx"],
        keyExports: ["CheckoutPanel", "CheckoutPanelProps"],
      },
      {
        id: "shared-contracts",
        label: "Shared Contracts",
        layer: "shared",
        summary: "Defines Zod schemas and TypeScript interfaces shared across web and API boundaries.",
        files: ["packages/shared/src/contracts.ts"],
        keyExports: ["CreateOrderRequestSchema", "CreateOrderRequest", "OrderReceipt", "OrderCreatedEvent"],
      },
      {
        id: "orders-api",
        label: "Orders API & Service",
        layer: "backend",
        summary: "Validates incoming HTTP order requests and orchestrates charging, persistence, and events.",
        files: ["apps/api/src/routes/orders.ts", "apps/api/src/services/orderProcessor.ts"],
        keyExports: ["ordersRouter", "processOrder"],
      },
      {
        id: "orders-db",
        label: "Orders Repository",
        layer: "data",
        summary: "Executes parameterized SQL queries to persist paid order records in PostgreSQL.",
        files: ["apps/api/src/db/ordersRepo.ts"],
        keyExports: ["insertOrderRecord", "NewOrderRow"],
      },
      {
        id: "domain-events",
        label: "Domain Event Bus",
        layer: "backend",
        summary: "Broadcasts order.created domain events asynchronously to downstream subscribers.",
        files: ["apps/api/src/events/eventBus.ts"],
        keyExports: ["publishOrderEvent", "onOrderCreated"],
      },
      {
        id: "stripe-billing",
        label: "Stripe Gateway",
        layer: "external",
        summary: "Adapts internal order totals into external Stripe PaymentIntent HTTP requests.",
        files: ["apps/api/src/clients/stripeGateway.ts"],
        keyExports: ["chargeStripeCard", "StripeChargeResult"],
      },
      {
        id: "runtime-infra",
        label: "Container Runtime",
        layer: "infra",
        summary: "Coordinates API and PostgreSQL containers, port bindings, and startup ordering.",
        files: ["infra/docker/docker-compose.yml"],
        keyExports: ["api", "postgres"],
      },
    ],
    edges: [
      {
        id: "edge-ui-api",
        source: "checkout-ui",
        target: "orders-api",
        relationship: "HTTP API",
        dataFlow: "POST /api/orders sends JSON CreateOrderRequest and receives OrderReceipt.",
        evidence: [
          {
            filePath: "apps/web/src/components/CheckoutPanel.tsx",
            startLine: 15,
            endLine: 22,
            symbol: "handleSubmit",
            reason: "Fetches POST /api/orders with serialized checkout payload.",
            verified: true,
          },
          {
            filePath: "apps/api/src/routes/orders.ts",
            startLine: 7,
            endLine: 11,
            symbol: "ordersRouter",
            reason: "Handles POST /api/orders and returns HTTP 201 receipt.",
            verified: true,
          },
        ],
      },
      {
        id: "edge-ui-shared",
        source: "checkout-ui",
        target: "shared-contracts",
        relationship: "imports",
        dataFlow: "Imports CreateOrderRequest and OrderReceipt compile-time types.",
        evidence: [
          {
            filePath: "apps/web/src/components/CheckoutPanel.tsx",
            startLine: 2,
            endLine: 2,
            symbol: "CreateOrderRequest",
            reason: "Imports shared contract types for request and response typing.",
            verified: true,
          },
        ],
      },
      {
        id: "edge-api-shared",
        source: "orders-api",
        target: "shared-contracts",
        relationship: "imports",
        dataFlow: "Parses HTTP body with CreateOrderRequestSchema at the route boundary.",
        evidence: [
          {
            filePath: "apps/api/src/routes/orders.ts",
            startLine: 2,
            endLine: 9,
            symbol: "CreateOrderRequestSchema",
            reason: "Validates incoming request body against the shared Zod schema.",
            verified: true,
          },
        ],
      },
      {
        id: "edge-api-db",
        source: "orders-api",
        target: "orders-db",
        relationship: "DB query",
        dataFlow: "Persists validated order and Stripe charge ID via parameterized SQL insert.",
        evidence: [
          {
            filePath: "apps/api/src/services/orderProcessor.ts",
            startLine: 8,
            endLine: 12,
            symbol: "processOrder",
            reason: "Calls insertOrderRecord with cart, total, and external charge ID.",
            verified: true,
          },
          {
            filePath: "apps/api/src/db/ordersRepo.ts",
            startLine: 9,
            endLine: 15,
            symbol: "insertOrderRecord",
            reason: "Runs INSERT INTO orders RETURNING id.",
            verified: true,
          },
        ],
      },
      {
        id: "edge-api-stripe",
        source: "orders-api",
        target: "stripe-billing",
        relationship: "HTTP API",
        dataFlow: "Charges customer card via Stripe PaymentIntents before writing the DB record.",
        evidence: [
          {
            filePath: "apps/api/src/services/orderProcessor.ts",
            startLine: 7,
            endLine: 7,
            symbol: "chargeStripeCard",
            reason: "Invokes chargeStripeCard prior to order persistence.",
            verified: true,
          },
          {
            filePath: "apps/api/src/clients/stripeGateway.ts",
            startLine: 10,
            endLine: 15,
            symbol: "chargeStripeCard",
            reason: "Posts amount and currency to Stripe PaymentIntents API.",
            verified: true,
          },
        ],
      },
      {
        id: "edge-api-events",
        source: "orders-api",
        target: "domain-events",
        relationship: "event",
        dataFlow: "Publishes order.created event after transaction persistence succeeds.",
        evidence: [
          {
            filePath: "apps/api/src/services/orderProcessor.ts",
            startLine: 13,
            endLine: 17,
            symbol: "publishOrderEvent",
            reason: "Emits OrderCreatedEvent once orderId is returned.",
            verified: true,
          },
        ],
      },
      {
        id: "edge-infra-db",
        source: "runtime-infra",
        target: "orders-db",
        relationship: "imports",
        dataFlow: "Provisions postgres:16-alpine database service required by API runtime.",
        evidence: [
          {
            filePath: "infra/docker/docker-compose.yml",
            startLine: 6,
            endLine: 11,
            symbol: "postgres",
            reason: "Declares PostgreSQL container dependency and commerce database.",
            verified: true,
          },
        ],
      },
    ],
  },
  files: {
    "apps/web/src/components/CheckoutPanel.tsx": toFileResponse(FILE_WEB_CHECKOUT),
    "packages/shared/src/contracts.ts": toFileResponse(FILE_SHARED_CONTRACTS),
    "apps/api/src/routes/orders.ts": toFileResponse(FILE_API_ORDERS_ROUTE),
    "apps/api/src/services/orderProcessor.ts": toFileResponse(FILE_API_PROCESSOR),
    "apps/api/src/db/ordersRepo.ts": toFileResponse(FILE_DB_ORDERS_REPO),
    "apps/api/src/events/eventBus.ts": toFileResponse(FILE_EVENT_BUS),
    "apps/api/src/clients/stripeGateway.ts": toFileResponse(FILE_STRIPE_GATEWAY),
    "infra/docker/docker-compose.yml": toFileResponse(FILE_DOCKER_COMPOSE),
  },
  connections: {
    "checkout-ui->orders-api": {
      sourceNodeId: "checkout-ui",
      targetNodeId: "orders-api",
      explanation:
        "CheckoutPanel dispatches a POST /api/orders JSON request typed with CreateOrderRequest. The Express ordersRouter validates the body against CreateOrderRequestSchema and delegates execution to processOrder.",
      directImports: [
        'import type { CreateOrderRequest, OrderReceipt } from "@acme/shared";',
        'import { CreateOrderRequestSchema } from "@acme/shared";',
      ],
      steps: [
        {
          description: "CheckoutPanel serializes cartId, totalCents, and USD currency into POST /api/orders.",
          citations: [
            {
              filePath: "apps/web/src/components/CheckoutPanel.tsx",
              startLine: 14,
              endLine: 19,
              symbol: "handleSubmit",
              reason: "Constructs CreateOrderRequest and calls fetch('/api/orders').",
              verified: true,
            },
          ],
        },
        {
          description: "ordersRouter parses the request with Zod and invokes processOrder, returning HTTP 201 OrderReceipt.",
          citations: [
            {
              filePath: "apps/api/src/routes/orders.ts",
              startLine: 7,
              endLine: 12,
              symbol: "ordersRouter",
              reason: "Validates req.body and sends JSON receipt.",
              verified: true,
            },
          ],
        },
      ],
    },
    "orders-api->orders-db": {
      sourceNodeId: "orders-api",
      targetNodeId: "orders-db",
      explanation:
        "Once Stripe confirms the payment intent, processOrder calls insertOrderRecord to persist the order metadata and charge ID into PostgreSQL and returns the generated order ID.",
      directImports: ['import { insertOrderRecord } from "../db/ordersRepo.js";'],
      steps: [
        {
          description: "processOrder forwards cartId, totalCents, and charge.id to insertOrderRecord.",
          citations: [
            {
              filePath: "apps/api/src/services/orderProcessor.ts",
              startLine: 8,
              endLine: 12,
              symbol: "processOrder",
              reason: "Calls repository insertion immediately after charging card.",
              verified: true,
            },
          ],
        },
        {
          description: "insertOrderRecord executes a parameterized INSERT INTO orders ... RETURNING id query.",
          citations: [
            {
              filePath: "apps/api/src/db/ordersRepo.ts",
              startLine: 9,
              endLine: 16,
              symbol: "insertOrderRecord",
              reason: "Writes row to PostgreSQL orders table and returns generated ID.",
              verified: true,
            },
          ],
        },
      ],
    },
  },
};

/** Generate a deterministic mock connection explanation for any pair of mock nodes. */
export function buildMockConnectionFallback(
  sourceNodeId: string,
  targetNodeId: string,
  question?: string,
): ConnectionExplanation {
  const key = `${sourceNodeId}->${targetNodeId}`;
  const precomputed = MOCK_WORKSPACE_DATA.connections[key];
  if (precomputed && !question) {
    return precomputed;
  }

  const matchingEdge = MOCK_WORKSPACE_DATA.architectureMap.edges.find(
    (e) =>
      (e.source === sourceNodeId && e.target === targetNodeId) ||
      (e.source === targetNodeId && e.target === sourceNodeId),
  );

  if (matchingEdge) {
    return {
      sourceNodeId,
      targetNodeId,
      ...(question ? { question } : {}),
      explanation: `${matchingEdge.relationship}: ${matchingEdge.dataFlow}${
        question ? ` Focus: ${question}` : ""
      }`,
      directImports: [],
      steps: [
        {
          description: matchingEdge.dataFlow,
          citations: matchingEdge.evidence,
        },
      ],
    };
  }

  const sourceNode = MOCK_WORKSPACE_DATA.architectureMap.nodes.find((n) => n.id === sourceNodeId);
  const firstFile = sourceNode?.files[0] ?? "packages/shared/src/contracts.ts";
  return {
    sourceNodeId,
    targetNodeId,
    ...(question ? { question } : {}),
    explanation: `In the sample workspace, ${sourceNodeId} and ${targetNodeId} do not share a direct import edge; they coordinate indirectly through the Orders API service and shared contracts.`,
    directImports: [],
    steps: [
      {
        description: `Inspect ${firstFile} for module boundaries and contract definitions.`,
        citations: [
          {
            filePath: firstFile,
            startLine: 1,
            endLine: 5,
            reason: "Module entry declarations in sample workspace.",
            verified: true,
          },
        ],
      },
    ],
  };
}

/** Generate a deterministic mock implementation Q&A response with cached usage progression. */
export function buildMockAskResponse(query: string, turnCount: number): AskResponse {
  const normalized = query.toLowerCase();
  const isValidation =
    normalized.includes("validation") || normalized.includes("middleware");
  const isFlow = normalized.includes("trace") || normalized.includes("flow");

  const promptBase = 184200 + turnCount * 360;
  const cachedTokens = Math.round(promptBase * 0.96);
  const usage: UsageMetrics = {
    promptTokenCount: promptBase + 280,
    cachedContentTokenCount: cachedTokens,
    candidatesTokenCount: 640,
  };

  if (isValidation) {
    return {
      usage,
      answer: {
        directAnswer:
          "Request payload validation lives in Shared Contracts using Zod and is enforced at the Express boundary in Orders API before invoking business logic.",
        affectedModules: ["Shared Contracts", "Orders API & Service"],
        implementationSteps: [
          {
            stepNumber: 1,
            title: "Extend the shared Zod request schema",
            description:
              "Add or tighten fields on CreateOrderRequestSchema so both frontend types and backend validation stay synchronized.",
            targetCitations: [
              {
                filePath: "packages/shared/src/contracts.ts",
                startLine: 3,
                endLine: 9,
                symbol: "CreateOrderRequestSchema",
                reason: "Canonical Zod schema and inferred TypeScript type for incoming order requests.",
                verified: true,
              },
            ],
          },
          {
            stepNumber: 2,
            title: "Parse request input in the Express route handler",
            description:
              "Invoke schema.parse(req.body) inside ordersRouter before delegating to processOrder so invalid payloads forward to error middleware.",
            targetCitations: [
              {
                filePath: "apps/api/src/routes/orders.ts",
                startLine: 7,
                endLine: 15,
                symbol: "ordersRouter",
                reason: "Boundary route parsing req.body with CreateOrderRequestSchema inside try/catch.",
                verified: true,
              },
            ],
          },
        ],
        edgeCases: [
          "Ensure ValidationError / ZodError maps to HTTP 400 in downstream Express error middleware.",
          "Update CheckoutPanel payload construction if a required field is added to CreateOrderRequest.",
        ],
      },
    };
  }

  if (isFlow) {
    return {
      usage,
      answer: {
        directAnswer:
          "CheckoutPanel submits a POST /api/orders payload typed with CreateOrderRequest, ordersRouter validates it and invokes processOrder, which charges Stripe, inserts into PostgreSQL, and emits order.created.",
        affectedModules: [
          "Checkout UI",
          "Orders API & Service",
          "Stripe Gateway",
          "Orders Repository",
          "Domain Event Bus",
        ],
        implementationSteps: [
          {
            stepNumber: 1,
            title: "Dispatch checkout HTTP request from UI",
            description:
              "CheckoutPanel builds a CreateOrderRequest payload and sends POST /api/orders with JSON headers.",
            targetCitations: [
              {
                filePath: "apps/web/src/components/CheckoutPanel.tsx",
                startLine: 12,
                endLine: 23,
                symbol: "handleSubmit",
                reason: "Constructs CreateOrderRequest and fetches /api/orders.",
                verified: true,
              },
            ],
          },
          {
            stepNumber: 2,
            title: "Orchestrate external charge, DB write, and event emission",
            description:
              "processOrder charges Stripe first, persists the order row via insertOrderRecord, and broadcasts OrderCreatedEvent.",
            targetCitations: [
              {
                filePath: "apps/api/src/services/orderProcessor.ts",
                startLine: 6,
                endLine: 19,
                symbol: "processOrder",
                reason: "Coordinates Stripe gateway, SQL repository insert, and event bus publication.",
                verified: true,
              },
            ],
          },
        ],
        edgeCases: [
          "If insertOrderRecord fails after chargeStripeCard succeeds, implement a compensating refund or idempotency key.",
          "Event subscribers run via Promise.all so an unhandled rejection fails the order response.",
        ],
      },
    };
  }

  return {
    usage,
    answer: {
      directAnswer:
        "Add new endpoint contracts in Shared Contracts first, then mount the Express route handler in Orders API & Service and invoke repository/client helpers from the service layer.",
      affectedModules: ["Shared Contracts", "Orders API & Service", "Orders Repository"],
      implementationSteps: [
        {
          stepNumber: 1,
          title: "Define Zod request and response contracts",
          description:
            "Declare request validation schemas and response interfaces in packages/shared/src/contracts.ts so web and API share one source of truth.",
          targetCitations: [
            {
              filePath: "packages/shared/src/contracts.ts",
              startLine: 3,
              endLine: 15,
              symbol: "CreateOrderRequestSchema",
              reason: "Existing request schema and OrderReceipt response interface pattern.",
              verified: true,
            },
          ],
        },
        {
          stepNumber: 2,
          title: "Register the Express endpoint and parse req.body",
          description:
            "Add the new route handler on ordersRouter, parse the request payload via Zod, and delegate business orchestration to a service function.",
          targetCitations: [
            {
              filePath: "apps/api/src/routes/orders.ts",
              startLine: 5,
              endLine: 15,
              symbol: "ordersRouter",
              reason: "Shows route registration, Zod parsing, and next(error) delegation.",
              verified: true,
            },
          ],
        },
        {
          stepNumber: 3,
          title: "Add persistence query and wire service orchestration",
          description:
            "Keep parameterized SQL inside Orders Repository and coordinate side effects inside processOrder.",
          targetCitations: [
            {
              filePath: "apps/api/src/db/ordersRepo.ts",
              startLine: 9,
              endLine: 16,
              symbol: "insertOrderRecord",
              reason: "Parameterized SQL repository pattern returning persisted identifiers.",
              verified: true,
            },
          ],
        },
      ],
      edgeCases: [
        "Validate all external payloads at route boundaries with Zod before calling service methods.",
        "Keep database SQL isolated in apps/api/src/db/* rather than embedding queries in Express route handlers.",
        "Add matching integration tests covering 400 validation errors and happy-path status codes.",
      ],
    },
  };
}

const DIFF_CONTRACTS = [
  "diff --git a/packages/shared/src/contracts.ts b/packages/shared/src/contracts.ts",
  "index 2f1b0a9..8a4d2c1 100644",
  "--- a/packages/shared/src/contracts.ts",
  "+++ b/packages/shared/src/contracts.ts",
  "@@ -3,7 +3,8 @@ import { z } from \"zod\";",
  " export const CreateOrderRequestSchema = z.object({",
  "   cartId: z.string().min(1),",
  "   totalCents: z.number().int().positive(),",
  "-  currency: z.string(),",
  "+  currency: z.enum([\"USD\", \"EUR\"]),",
  " });",
].join("\n");

const DIFF_ORDER_PROCESSOR = [
  "diff --git a/apps/api/src/services/orderProcessor.ts b/apps/api/src/services/orderProcessor.ts",
  "index 9b3e112..c4f8201 100644",
  "--- a/apps/api/src/services/orderProcessor.ts",
  "+++ b/apps/api/src/services/orderProcessor.ts",
  "@@ -10,6 +10,9 @@ export async function processOrder(input: CreateOrderRequest): Promise<OrderReceipt> {",
  "     totalCents: input.totalCents,",
  "     chargeId: charge.id,",
  "   });",
  "+  await publishOrderEvent({",
  "+    type: \"order.created\",",
  "+    orderId,",
  "+    totalCents: input.totalCents,",
  "+  });",
  "   return { orderId, status: \"paid\", chargeId: charge.id };",
  " }",
].join("\n");

export const MOCK_PR_WORKSPACE_DATA: MockWorkspaceBundle = {
  ...MOCK_WORKSPACE_DATA,
  ingest: {
    ...MOCK_WORKSPACE_DATA.ingest,
    sessionId: "mock-pr-session-418",
    pr: {
      prNumber: 418,
      title: "feat: strict ISO currency enum and order.created domain event",
      headSha: "9d4e71a2c8b0",
      baseSha: "8f3c21a9e74b",
      changedFiles: [
        "packages/shared/src/contracts.ts",
        "apps/api/src/services/orderProcessor.ts",
      ],
      diffs: {
        "packages/shared/src/contracts.ts": DIFF_CONTRACTS,
        "apps/api/src/services/orderProcessor.ts": DIFF_ORDER_PROCESSOR,
      },
    },
  },
  prAnalysis: {
    prNumber: 418,
    title: "feat: strict ISO currency enum and order.created domain event",
    summary:
      "Tightens CreateOrderRequestSchema.currency to USD/EUR and emits an order.created domain event immediately after persisting paid orders.",
    changedFiles: [
      "packages/shared/src/contracts.ts",
      "apps/api/src/services/orderProcessor.ts",
    ],
    affectedNodeIds: [
      "shared-contracts",
      "orders-api",
      "checkout-ui",
      "domain-events",
    ],
    blastRadius: "medium",
    architecturalImpact:
      "Touches the shared contract boundary (CreateOrderRequestSchema) consumed by both Checkout UI and Orders API, and adds a runtime event emission edge from Orders API & Service into Domain Event Bus.",
    walkthroughSteps: [
      {
        title: "Review tightened currency contract in Shared Contracts",
        explanation:
          "Currency validation now rejects unsupported ISO codes at parse time across frontend and API boundaries.",
        citation: {
          filePath: "packages/shared/src/contracts.ts",
          startLine: 3,
          endLine: 9,
          symbol: "CreateOrderRequestSchema",
          reason: "Restricts currency field to USD and EUR enum literals.",
          verified: true,
        },
      },
      {
        title: "Inspect post-persistence event emission in Order Processor",
        explanation:
          "processOrder publishes order.created right after insertOrderRecord succeeds; verify error behavior if a subscriber rejects.",
        citation: {
          filePath: "apps/api/src/services/orderProcessor.ts",
          startLine: 13,
          endLine: 19,
          symbol: "processOrder",
          reason: "Awaits publishOrderEvent before returning OrderReceipt.",
          verified: true,
        },
      },
    ],
  },
};
