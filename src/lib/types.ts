/** Everything the cloud studio stores. One project = one client job; docs replace the old local MD files. */

export type AgentId =
  | "orchestrator" | "intake" | "research" | "ia" | "copy" | "moodboard" | "flow" | "wireframe"
  | "brand" | "visual" | "graphics" | "reviewer" | "designqa" | "dev" | "buildqa";

export type GateId = "brief" | "brand" | "design" | "launch";

/** A model choice for one agent: the OpenRouter model id, and whether it gets live web search. */
export interface ModelChoice { model?: string; web?: boolean }
export type ModelChoices = Partial<Record<AgentId, ModelChoice>>;

/** Team-wide settings, one row. Models chosen here apply to every project unless a project overrides them. */
export interface TeamSettings { models: ModelChoices; updatedAt?: string }

export interface ProjectSettings {
  type: string;            // Website, Product, Flow, ...
  scope: "design_only" | "design_and_build" | "full";
  figmaLink?: string;
  reviewDepth: "every_deliverable" | "gates_only";
  photos: "final" | "sample";
  models?: ModelChoices;   // per-project overrides of the team's models
}

/** A client company. Projects belong to one; its files live under customers/<slug>/. */
export interface Customer {
  id: string;
  slug: string;            // folder name for its files: crumb-and-co
  name: string;
  notes?: string;
  createdAt: string;
}

export interface Project {
  id: string;
  customerId: string;
  slug?: string;           // folder name for its files under the customer: website-1a2b
  name: string;
  brief: string;
  links: string;
  settings: ProjectSettings;
  phase: string;           // what the pipeline is doing now, in plain words
  status: "running" | "waiting" | "done" | "failed" | "stopped";
  runId?: string;
  figmaToken: string;      // what the Figma plugin uses to pick up this project's build jobs
  figmaSeenAt?: string;    // last time the plugin checked in
  figmaFileKey?: string;   // the Figma file this project builds in (from the link, or set when the plugin links a file)
  budgetUsd: number;       // stop asking models once spend reaches this
  /** The hook the pipeline is paused on, so the API knows what to resume. */
  wait?: { kind: "answers" | "gate" | "budget" | "credits" | "figma"; token: string; gateId?: string; note?: string };
  error?: string;
  createdAt: string;
  updatedAt: string;
}

/** One saved version of a document. Every save is kept; Doc is the latest. */
export interface DocVersion { version: number; author: AgentId | "owner"; createdAt: string }

export interface Doc {
  projectId: string;
  path: string;            // same paths as the local studio: brief/PRD.md, design/ia.md ...
  content: string;
  version: number;
  author: AgentId | "owner";
  updatedAt: string;
}

export interface QuestionOption { label: string; detail?: string }
export interface Question {
  id: string;              // row id
  projectId: string;
  qid: string;             // Q-001
  agent: AgentId;
  text: string;
  why: string;
  options: QuestionOption[];
  recommended: number;     // index into options
  blocking: boolean;
  status: "open" | "answered";
  answer?: string;
  createdAt: string;
}

export interface Gate {
  id: string;
  projectId: string;
  gate: GateId;
  round: number;
  summary: string;
  links: { label: string; href: string }[];
  status: "open" | "approved" | "changes";
  reply?: string;
  createdAt: string;
}

export interface EventRow {
  id: string;
  projectId: string;
  at: string;
  agent: AgentId | "system" | "owner";
  kind: "info" | "tool" | "error" | "gate" | "question" | "cost";
  text: string;
}

export interface Usage {
  id: string;
  projectId: string;
  agent: AgentId;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  at: string;
}

/** A build script queued for the Figma plugin. The plugin runs it with the Plugin API and posts the result back. */
export interface FigmaJob {
  id: string;
  projectId: string;
  agent: AgentId;
  script: string;
  status: "queued" | "running" | "done" | "failed" | "skipped";
  result?: string;
  createdAt: string;
  claimedAt?: string;
  finishedAt?: string;
}
