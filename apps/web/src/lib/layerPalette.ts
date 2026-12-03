import type { Layer } from "@repo-lens/shared";

export const LAYER_ORDER: readonly Layer[] = [
  "frontend",
  "backend",
  "data",
  "infra",
  "shared",
  "external",
];

export interface LayerTheme {
  label: string;
  accentHex: string;
  tintRgba: string;
  badgeClass: string;
  dotClass: string;
  chipActiveClass: string;
}

export const LAYER_THEMES: Record<Layer, LayerTheme> = {
  frontend: {
    label: "Frontend",
    accentHex: "#38bdf8",
    tintRgba: "rgba(56, 189, 248, 0.14)",
    badgeClass: "bg-sky-500/15 text-sky-300 border-sky-500/30",
    dotClass: "bg-sky-400",
    chipActiveClass: "bg-sky-500/15 text-sky-200 border-sky-400/50",
  },
  backend: {
    label: "Backend",
    accentHex: "#a78bfa",
    tintRgba: "rgba(167, 139, 250, 0.14)",
    badgeClass: "bg-violet-500/15 text-violet-300 border-violet-500/30",
    dotClass: "bg-violet-400",
    chipActiveClass: "bg-violet-500/15 text-violet-200 border-violet-400/50",
  },
  data: {
    label: "Data",
    accentHex: "#34d399",
    tintRgba: "rgba(52, 211, 153, 0.14)",
    badgeClass: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    dotClass: "bg-emerald-400",
    chipActiveClass: "bg-emerald-500/15 text-emerald-200 border-emerald-400/50",
  },
  infra: {
    label: "Infra",
    accentHex: "#fbbf24",
    tintRgba: "rgba(251, 191, 36, 0.14)",
    badgeClass: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    dotClass: "bg-amber-400",
    chipActiveClass: "bg-amber-500/15 text-amber-200 border-amber-400/50",
  },
  shared: {
    label: "Shared",
    accentHex: "#60a5fa",
    tintRgba: "rgba(96, 165, 250, 0.14)",
    badgeClass: "bg-blue-500/15 text-blue-300 border-blue-500/30",
    dotClass: "bg-blue-400",
    chipActiveClass: "bg-blue-500/15 text-blue-200 border-blue-400/50",
  },
  external: {
    label: "External",
    accentHex: "#fb7185",
    tintRgba: "rgba(251, 113, 133, 0.14)",
    badgeClass: "bg-rose-500/15 text-rose-300 border-rose-500/30",
    dotClass: "bg-rose-400",
    chipActiveClass: "bg-rose-500/15 text-rose-200 border-rose-400/50",
  },
};

export type RelationshipKind = "http" | "db" | "event" | "imports";

export interface RelationshipTheme {
  kind: RelationshipKind;
  strokeHex: string;
  pillClass: string;
  activePillClass: string;
}

const RELATIONSHIP_THEMES: Record<RelationshipKind, RelationshipTheme> = {
  http: {
    kind: "http",
    strokeHex: "#38bdf8",
    pillClass: "bg-zinc-950/95 text-sky-300 border-sky-500/40",
    activePillClass: "bg-sky-500/20 text-sky-200 border-sky-400",
  },
  db: {
    kind: "db",
    strokeHex: "#34d399",
    pillClass: "bg-zinc-950/95 text-emerald-300 border-emerald-500/40",
    activePillClass: "bg-emerald-500/20 text-emerald-200 border-emerald-400",
  },
  event: {
    kind: "event",
    strokeHex: "#fbbf24",
    pillClass: "bg-zinc-950/95 text-amber-300 border-amber-500/40",
    activePillClass: "bg-amber-500/20 text-amber-200 border-amber-400",
  },
  imports: {
    kind: "imports",
    strokeHex: "#a78bfa",
    pillClass: "bg-zinc-950/95 text-zinc-200 border-zinc-700",
    activePillClass: "bg-violet-500/20 text-violet-200 border-violet-400",
  },
};

/** Classify an edge relationship string for consistent stroke and badge styling. */
export function getRelationshipTheme(relationship: string): RelationshipTheme {
  const normalized = relationship.toLowerCase();
  if (/\b(http|api|rest|graphql|rpc|fetch|endpoint|request)\b/.test(normalized)) {
    return RELATIONSHIP_THEMES.http;
  }
  if (/\b(db|sql|query|database|store|prisma|drizzle|postgres|redis|cache)\b/.test(normalized)) {
    return RELATIONSHIP_THEMES.db;
  }
  if (/\b(event|emit|pub|sub|queue|stream|webhook|ws|socket|message)\b/.test(normalized)) {
    return RELATIONSHIP_THEMES.event;
  }
  return RELATIONSHIP_THEMES.imports;
}

export type BlastRadiusLevel = "low" | "medium" | "high";

export interface BlastRadiusTheme {
  label: string;
  badgeClass: string;
  nodeRingClass: string;
  dotClass: string;
}

export const BLAST_RADIUS_THEMES: Record<BlastRadiusLevel, BlastRadiusTheme> = {
  low: {
    label: "Low Blast Radius",
    badgeClass: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    nodeRingClass: "repolens-blast-low border-emerald-400/80 ring-2 ring-emerald-400/40",
    dotClass: "bg-emerald-400",
  },
  medium: {
    label: "Medium Blast Radius",
    badgeClass: "border-amber-500/40 bg-amber-500/15 text-amber-300",
    nodeRingClass: "repolens-blast-medium border-amber-400/85 ring-2 ring-amber-400/45",
    dotClass: "bg-amber-400",
  },
  high: {
    label: "High Blast Radius",
    badgeClass: "border-rose-500/45 bg-rose-500/15 text-rose-300",
    nodeRingClass: "repolens-blast-high border-rose-400/90 ring-2 ring-rose-500/50",
    dotClass: "bg-rose-400",
  },
};
