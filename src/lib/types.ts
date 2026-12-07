/** Everything the cloud studio stores. One project = one client job; docs replace the old local MD files. */

export type AgentId =
  | "orchestrator" | "intake" | "research" | "ia" | "copy" | "moodboard" | "flow" | "wireframe"
  | "brand" | "visual" | "graphics" | "reviewer" | "designqa" | "dev" | "buildqa";

export type GateId = "brief" | "brand" | "design" | "launch" | "change";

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

/**
 * A buyer's account: one company or person using the product, with its own members (Clerk organization),
 * customers, projects, files, model choices and AI spending limit. Nothing is shared between workspaces.
 */
export interface Workspace {
  id: string;              // the Clerk organization id, or "default" without Clerk
  slug: string;            // folder name for its files: workspaces/<slug>/
  name: string;
  monthlyLimitUsd: number; // AI spend allowed per calendar month across all its projects
  createdAt: string;
}

/** A client company of a workspace. Projects belong to one; its files live under customers/<slug>/. */
export interface Customer {
  id: string;
  workspaceId: string;
  slug: string;            // folder name for its files: crumb-and-co
  name: string;
  notes?: string;
  createdAt: string;
}

export interface Project {
  id: string;
  workspaceId: string;
  customerId: string;
  slug?: string;           // folder name for its files under the customer: website-1a2b
  name: string;
  brief: string;
  links: string;
  settings: ProjectSettings;
  phase: string;           // what the pipeline is doing now, in plain words
  /** delivered = the handover is ready and the project stays open for changes; only the owner marks it done. */
  status: "running" | "waiting" | "delivered" | "done" | "failed" | "stopped";
  runId?: string;
  figmaToken: string;      // what the Figma plugin uses to pick up this project's build jobs
  figmaSeenAt?: string;    // last time the plugin checked in
  figmaFileKey?: string;   // the Figma file this project builds in (from the link, or set when the plugin links a file)
  budgetUsd: number;       // stop asking models once spend reaches this
  /** The hook the pipeline is paused on, so the API knows what to resume. */
  wait?: { kind: "answers" | "gate" | "budget" | "credits" | "figma" | "limit" | "request"; token: string; gateId?: string; note?: string };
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

/**
 * A change or update the owner asks for, at any stage. During the pipeline it's handled before the next
 * gate; after delivery the studio does it straight away and posts it for approval.
 */
export interface ChangeRequest {
  id: string;
  projectId: string;
  ref: string;             // CR-001
  kind: "change" | "update"; // change = revise delivered work; update = add something new
  text: string;
  area: AgentId | "auto";  // which agent does it; auto = the orchestrator decides
  agent?: AgentId;         // who did it
  status: "open" | "working" | "review" | "done";
  createdAt: string;
  doneAt?: string;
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
