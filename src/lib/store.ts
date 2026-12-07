import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import type { ChangeRequest, Customer, Doc, DocVersion, EventRow, FigmaJob, Gate, Project, Question, TeamSettings, Usage, Workspace } from "./types";

/**
 * The project store. On Vercel it is Postgres (Neon, from the Vercel Marketplace free tier), picked when
 * DATABASE_URL is set. Locally it is one JSON file in .data/, so the app runs with no setup at all.
 *
 * Shape: workspaces → customers → projects → documents → document versions (every save kept). Every
 * list is scoped to one workspace; a record fetched by id is checked against the caller's workspace by the
 * caller (see src/lib/session.ts). Documents are plain columns; the other tables keep their full object in
 * a jsonb `data` column with lookup columns.
 */
export interface Store {
  createWorkspace(w: Workspace): Promise<void>;
  getWorkspace(id: string): Promise<Workspace | null>;
  listWorkspaces(): Promise<Workspace[]>;
  updateWorkspace(id: string, patch: Partial<Pick<Workspace, "name" | "monthlyLimitUsd">>): Promise<Workspace>;
  /** Moves every customer and project (and the settings) of one workspace to another. */
  moveWorkspaceData(fromId: string, toId: string): Promise<void>;
  /** AI spend of all the workspace's projects since a time. */
  workspaceSpend(workspaceId: string, since: string): Promise<number>;

  createCustomer(c: Customer): Promise<void>;
  getCustomer(id: string): Promise<Customer | null>;
  listCustomers(workspaceId: string): Promise<Customer[]>;
  updateCustomer(id: string, patch: Partial<Pick<Customer, "name" | "notes">>): Promise<Customer>;

  createProject(p: Project): Promise<void>;
  getProject(id: string): Promise<Project | null>;
  /** Newest first; only one customer's when customerId is given. */
  listProjects(workspaceId: string, customerId?: string): Promise<Project[]>;
  updateProject(id: string, patch: Partial<Project>): Promise<Project>;
  projectByFigmaToken(token: string): Promise<Project | null>;
  projectByFigmaFile(workspaceId: string, fileKey: string): Promise<Project | null>;

  putDoc(projectId: string, docPath: string, content: string, author: Doc["author"]): Promise<Doc>;
  getDoc(projectId: string, docPath: string): Promise<Doc | null>;
  listDocs(projectId: string): Promise<Doc[]>;
  /** Newest first. */
  listDocVersions(projectId: string, docPath: string): Promise<DocVersion[]>;
  getDocVersion(projectId: string, docPath: string, version: number): Promise<Doc | null>;

  addQuestion(q: Omit<Question, "id" | "createdAt" | "status">): Promise<Question>;
  listQuestions(projectId: string): Promise<Question[]>;
  answerQuestion(id: string, answer: string): Promise<Question>;

  addChangeRequest(c: Omit<ChangeRequest, "id" | "ref" | "createdAt" | "status">): Promise<ChangeRequest>;
  listChangeRequests(projectId: string): Promise<ChangeRequest[]>;
  updateChangeRequest(id: string, patch: Partial<ChangeRequest>): Promise<ChangeRequest>;

  addGate(g: Omit<Gate, "id" | "createdAt" | "status">): Promise<Gate>;
  listGates(projectId: string): Promise<Gate[]>;
  updateGate(id: string, patch: Partial<Gate>): Promise<Gate>;

  addEvent(e: Omit<EventRow, "id" | "at">): Promise<void>;
  listEvents(projectId: string, limit?: number): Promise<EventRow[]>;

  addUsage(u: Omit<Usage, "id" | "at">): Promise<void>;
  listUsage(projectId: string): Promise<Usage[]>;

  addFigmaJob(j: Omit<FigmaJob, "id" | "createdAt" | "status">): Promise<FigmaJob>;
  claimFigmaJob(projectId: string): Promise<FigmaJob | null>;
  finishFigmaJob(id: string, status: "done" | "failed" | "skipped", result: string): Promise<FigmaJob>;
  listFigmaJobs(projectId: string): Promise<FigmaJob[]>;

  getTeamSettings(workspaceId: string): Promise<TeamSettings>;
  putTeamSettings(workspaceId: string, s: TeamSettings): Promise<void>;
}

const now = () => new Date().toISOString();

/** Data from before workspaces lives here until its owner claims it into their own workspace. */
export const DEFAULT_WORKSPACE: Workspace = {
  id: "default", slug: "default", name: "My workspace", monthlyLimitUsd: 50, createdAt: "2026-11-30T00:00:00.000Z",
};
/** Projects from before customers existed are filed here until someone moves them. */
export const UNSORTED: Customer = { id: "unsorted", workspaceId: DEFAULT_WORKSPACE.id, slug: "unsorted", name: "Unsorted", createdAt: "2026-11-30T00:00:00.000Z" };
const monthStart = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString(); };
export { monthStart };

/* ---------------- Local JSON file store (development only) ---------------- */

interface Db {
  workspaces: Workspace[]; settingsByWorkspace: Record<string, TeamSettings>;
  customers: Customer[]; projects: Project[]; changeRequests: ChangeRequest[]; docs: Doc[]; docVersions: Doc[]; questions: Question[]; gates: Gate[];
  events: EventRow[]; usage: Usage[]; figmaJobs: FigmaJob[]; settings?: TeamSettings;
}
const empty = (): Db => ({ workspaces: [], settingsByWorkspace: {}, customers: [], projects: [], changeRequests: [], docs: [], docVersions: [], questions: [], gates: [], events: [], usage: [], figmaJobs: [] });

class FileStore implements Store {
  private file = path.join(process.cwd(), ".data", "db.json");
  private chain: Promise<unknown> = Promise.resolve();

  private async read(): Promise<Db> {
    let db: Db;
    try { db = { ...empty(), ...JSON.parse(await fs.readFile(this.file, "utf8")) }; }
    catch { return empty(); }
    // Files from before customers, workspaces and versions: file old data under the defaults.
    if (db.projects.some((p) => !p.customerId)) {
      if (!db.customers.some((c) => c.id === UNSORTED.id)) db.customers.push(UNSORTED);
      for (const p of db.projects) p.customerId ??= UNSORTED.id;
    }
    if (db.customers.some((c) => !c.workspaceId) || db.projects.some((p) => !p.workspaceId)) {
      if (!db.workspaces.some((w) => w.id === DEFAULT_WORKSPACE.id)) db.workspaces.push(DEFAULT_WORKSPACE);
      for (const c of db.customers) c.workspaceId ??= DEFAULT_WORKSPACE.id;
      for (const p of db.projects) p.workspaceId ??= DEFAULT_WORKSPACE.id;
    }
    if (db.settings && !db.settingsByWorkspace[DEFAULT_WORKSPACE.id]) db.settingsByWorkspace[DEFAULT_WORKSPACE.id] = db.settings;
    for (const d of db.docs) {
      if (!db.docVersions.some((v) => v.projectId === d.projectId && v.path === d.path)) db.docVersions.push({ ...d });
    }
    return db;
  }
  /** Serialises every change in this process so two steps never overwrite each other. */
  private tx<T>(fn: (db: Db) => T | Promise<T>): Promise<T> {
    const run = this.chain.then(async () => {
      const db = await this.read();
      const out = await fn(db);
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(db));
      await fs.rename(tmp, this.file);
      return out;
    });
    this.chain = run.catch(() => undefined);
    return run;
  }

  async createWorkspace(w: Workspace) { await this.tx((db) => { if (!db.workspaces.some((x) => x.id === w.id)) db.workspaces.push(w); }); }
  async getWorkspace(id: string) { return (await this.read()).workspaces.find((w) => w.id === id) ?? null; }
  async listWorkspaces() { return (await this.read()).workspaces.sort((a, b) => a.name.localeCompare(b.name)); }
  async updateWorkspace(id: string, patch: Partial<Pick<Workspace, "name" | "monthlyLimitUsd">>) {
    return this.tx((db) => {
      const w = db.workspaces.find((x) => x.id === id);
      if (!w) throw new Error(`No workspace ${id}`);
      Object.assign(w, patch);
      return w;
    });
  }
  async moveWorkspaceData(fromId: string, toId: string) {
    await this.tx((db) => {
      const taken = new Set(db.customers.filter((c) => c.workspaceId === toId).map((c) => c.slug));
      for (const c of db.customers) {
        if (c.workspaceId !== fromId) continue;
        if (taken.has(c.slug)) c.slug = `${c.slug}-${c.id.slice(0, 4)}`; // keep folder names unique in the target
        c.workspaceId = toId;
      }
      for (const p of db.projects) if (p.workspaceId === fromId) p.workspaceId = toId;
      if (db.settingsByWorkspace[fromId] && !db.settingsByWorkspace[toId]) db.settingsByWorkspace[toId] = db.settingsByWorkspace[fromId];
    });
  }
  async workspaceSpend(workspaceId: string, since: string) {
    const db = await this.read();
    const ids = new Set(db.projects.filter((p) => p.workspaceId === workspaceId).map((p) => p.id));
    return db.usage.filter((u) => ids.has(u.projectId) && u.at >= since).reduce((s, u) => s + u.costUsd, 0);
  }

  async createCustomer(c: Customer) { await this.tx((db) => { db.customers.push(c); }); }
  async getCustomer(id: string) { return (await this.read()).customers.find((c) => c.id === id) ?? null; }
  async listCustomers(workspaceId: string) {
    return (await this.read()).customers.filter((c) => c.workspaceId === workspaceId).sort((a, b) => a.name.localeCompare(b.name));
  }
  async updateCustomer(id: string, patch: Partial<Pick<Customer, "name" | "notes">>) {
    return this.tx((db) => {
      const c = db.customers.find((x) => x.id === id);
      if (!c) throw new Error(`No customer ${id}`);
      Object.assign(c, patch);
      return c;
    });
  }

  async createProject(p: Project) { await this.tx((db) => { db.projects.push(p); }); }
  async getProject(id: string) { return (await this.read()).projects.find((p) => p.id === id) ?? null; }
  async listProjects(workspaceId: string, customerId?: string) {
    return (await this.read()).projects
      .filter((p) => p.workspaceId === workspaceId && (!customerId || p.customerId === customerId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async updateProject(id: string, patch: Partial<Project>) {
    return this.tx((db) => {
      const p = db.projects.find((x) => x.id === id);
      if (!p) throw new Error(`No project ${id}`);
      Object.assign(p, patch, { updatedAt: now() });
      return p;
    });
  }
  async projectByFigmaToken(token: string) { return (await this.read()).projects.find((p) => p.figmaToken === token) ?? null; }
  async projectByFigmaFile(workspaceId: string, fileKey: string) {
    return (await this.listProjects(workspaceId)).find((p) => p.figmaFileKey === fileKey) ?? null;
  }

  async putDoc(projectId: string, docPath: string, content: string, author: Doc["author"]) {
    return this.tx((db) => {
      const d = db.docs.find((x) => x.projectId === projectId && x.path === docPath);
      const doc: Doc = { projectId, path: docPath, content, author, version: (d?.version ?? 0) + 1, updatedAt: now() };
      if (d) Object.assign(d, doc); else db.docs.push(doc);
      db.docVersions.push({ ...doc });
      return doc;
    });
  }
  async getDoc(projectId: string, docPath: string) {
    return (await this.read()).docs.find((x) => x.projectId === projectId && x.path === docPath) ?? null;
  }
  async listDocs(projectId: string) {
    return (await this.read()).docs.filter((x) => x.projectId === projectId).sort((a, b) => a.path.localeCompare(b.path));
  }
  async listDocVersions(projectId: string, docPath: string) {
    return (await this.read()).docVersions
      .filter((v) => v.projectId === projectId && v.path === docPath)
      .sort((a, b) => b.version - a.version)
      .map((v) => ({ version: v.version, author: v.author, createdAt: v.updatedAt }));
  }
  async getDocVersion(projectId: string, docPath: string, version: number) {
    return (await this.read()).docVersions.find((v) => v.projectId === projectId && v.path === docPath && v.version === version) ?? null;
  }

  async addQuestion(q: Omit<Question, "id" | "createdAt" | "status">) {
    return this.tx((db) => { const row: Question = { ...q, id: randomUUID(), status: "open", createdAt: now() }; db.questions.push(row); return row; });
  }
  async listQuestions(projectId: string) { return (await this.read()).questions.filter((q) => q.projectId === projectId); }
  async answerQuestion(id: string, answer: string) {
    return this.tx((db) => {
      const q = db.questions.find((x) => x.id === id);
      if (!q) throw new Error("No such question");
      Object.assign(q, { answer, status: "answered" });
      return q;
    });
  }

  async addChangeRequest(c: Omit<ChangeRequest, "id" | "ref" | "createdAt" | "status">) {
    return this.tx((db) => {
      const n = db.changeRequests.filter((x) => x.projectId === c.projectId).length + 1;
      const row: ChangeRequest = { ...c, id: randomUUID(), ref: `CR-${String(n).padStart(3, "0")}`, status: "open", createdAt: now() };
      db.changeRequests.push(row);
      return row;
    });
  }
  async listChangeRequests(projectId: string) {
    return (await this.read()).changeRequests.filter((c) => c.projectId === projectId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  async updateChangeRequest(id: string, patch: Partial<ChangeRequest>) {
    return this.tx((db) => {
      const c = db.changeRequests.find((x) => x.id === id);
      if (!c) throw new Error("No such change request");
      Object.assign(c, patch);
      return c;
    });
  }

  async addGate(g: Omit<Gate, "id" | "createdAt" | "status">) {
    return this.tx((db) => { const row: Gate = { ...g, id: randomUUID(), status: "open", createdAt: now() }; db.gates.push(row); return row; });
  }
  async listGates(projectId: string) { return (await this.read()).gates.filter((g) => g.projectId === projectId); }
  async updateGate(id: string, patch: Partial<Gate>) {
    return this.tx((db) => {
      const g = db.gates.find((x) => x.id === id);
      if (!g) throw new Error("No such gate");
      Object.assign(g, patch);
      return g;
    });
  }

  async addEvent(e: Omit<EventRow, "id" | "at">) { await this.tx((db) => { db.events.push({ ...e, id: randomUUID(), at: now() }); }); }
  async listEvents(projectId: string, limit = 200) {
    return (await this.read()).events.filter((e) => e.projectId === projectId).slice(-limit).reverse();
  }

  async addUsage(u: Omit<Usage, "id" | "at">) { await this.tx((db) => { db.usage.push({ ...u, id: randomUUID(), at: now() }); }); }
  async listUsage(projectId: string) { return (await this.read()).usage.filter((u) => u.projectId === projectId); }

  async addFigmaJob(j: Omit<FigmaJob, "id" | "createdAt" | "status">) {
    return this.tx((db) => { const row: FigmaJob = { ...j, id: randomUUID(), status: "queued", createdAt: now() }; db.figmaJobs.push(row); return row; });
  }
  async claimFigmaJob(projectId: string) {
    return this.tx((db) => {
      const j = db.figmaJobs.find((x) => x.projectId === projectId && x.status === "queued");
      if (!j) return null;
      Object.assign(j, { status: "running", claimedAt: now() });
      return j;
    });
  }
  async finishFigmaJob(id: string, status: "done" | "failed" | "skipped", result: string) {
    return this.tx((db) => {
      const j = db.figmaJobs.find((x) => x.id === id);
      if (!j) throw new Error("No such job");
      Object.assign(j, { status, result, finishedAt: now() });
      return j;
    });
  }
  async listFigmaJobs(projectId: string) { return (await this.read()).figmaJobs.filter((j) => j.projectId === projectId); }

  async getTeamSettings(workspaceId: string) { return (await this.read()).settingsByWorkspace[workspaceId] ?? { models: {} }; }
  async putTeamSettings(workspaceId: string, s: TeamSettings) { await this.tx((db) => { db.settingsByWorkspace[workspaceId] = s; }); }
}

/* ---------------- Postgres store (Neon on Vercel) ---------------- */

const TABLES = ["projects", "docs", "questions", "gates", "events", "usage", "figma_jobs", "settings", "change_requests"] as const;

/** The one call PgStore makes. Neon's HTTP driver provides it; tests pass a node-postgres client instead. */
export interface Sql { query(text: string, params?: unknown[]): Promise<unknown[]> }

export class PgStore implements Store {
  private sql: Sql;
  private ready: Promise<void> | null = null;
  constructor(conn: string | Sql) { this.sql = typeof conn === "string" ? (neon(conn) as unknown as Sql) : conn; }

  private init() {
    // A failed start is not remembered, so the next call tries again instead of failing forever.
    this.ready ??= this.createTables().catch((e) => { this.ready = null; throw e; });
    return this.ready;
  }
  private async createTables() {
    for (let attempt = 1; ; attempt++) {
      try {
        for (const t of TABLES) {
          await this.sql.query(
            `create table if not exists ${t} (id text primary key, project_id text, key text, data jsonb not null, created_at timestamptz default now())`,
          );
          await this.sql.query(`create index if not exists ${t}_project on ${t} (project_id, created_at)`);
        }
        await this.sql.query(`create unique index if not exists docs_path on docs (project_id, key)`);
        await this.sql.query(`create unique index if not exists projects_figma on projects (key)`);

        // workspaces → customers → projects → documents → document_versions
        await this.sql.query(
          `create table if not exists workspaces (id text primary key, slug text not null unique, name text not null, data jsonb not null, created_at timestamptz default now())`,
        );
        await this.sql.query(
          `create table if not exists customers (id text primary key, slug text not null, name text not null, data jsonb not null, created_at timestamptz default now())`,
        );
        await this.sql.query(`alter table customers add column if not exists workspace_id text`);
        await this.sql.query(`alter table customers drop constraint if exists customers_slug_key`); // slugs are unique per workspace now
        await this.sql.query(`create unique index if not exists customers_workspace_slug on customers (workspace_id, slug)`);
        await this.sql.query(`alter table projects add column if not exists workspace_id text`);
        await this.sql.query(`create index if not exists projects_workspace on projects (workspace_id, created_at)`);
        await this.sql.query(`alter table projects add column if not exists customer_id text`);
        await this.sql.query(`create index if not exists projects_customer on projects (customer_id, created_at)`);
        await this.sql.query(
          `create table if not exists documents (project_id text not null, path text not null, version int not null, author text not null,
             content text not null, updated_at timestamptz not null default now(), primary key (project_id, path))`,
        );
        await this.sql.query(
          `create table if not exists document_versions (project_id text not null, path text not null, version int not null, author text not null,
             content text not null, created_at timestamptz not null default now(), primary key (project_id, path, version))`,
        );
        await this.migrate();
        return;
      } catch (e) {
        // Two functions starting at once on a new database: "if not exists" is not race-safe in Postgres,
        // so one of them gets a duplicate error. The other has finished by the time this one tries again.
        const raced = /already exists|duplicate key/i.test((e as Error).message ?? "");
        if (!raced || attempt >= 5) throw e;
        await new Promise((r) => setTimeout(r, 150 * attempt));
      }
    }
  }
  /**
   * Moves data from before customers and versions, safely and repeatably: projects with no customer go under
   * Unsorted, and every document in the old docs table gets its row and first version. The old table is kept.
   */
  private async migrate() {
    // Before workspaces: everything belongs to the default workspace until its owner claims it.
    await this.sql.query(
      `insert into workspaces (id, slug, name, data) select $1, $2, $3, $4::jsonb
       where exists (select 1 from projects where workspace_id is null) or exists (select 1 from customers where workspace_id is null)
          or exists (select 1 from settings where id = 'team')
       on conflict do nothing`,
      [DEFAULT_WORKSPACE.id, DEFAULT_WORKSPACE.slug, DEFAULT_WORKSPACE.name, JSON.stringify(DEFAULT_WORKSPACE)],
    );
    await this.sql.query(
      `insert into settings (id, project_id, key, data) select 'team:' || $1, $1, 'team', data from settings where id = 'team' on conflict do nothing`,
      [DEFAULT_WORKSPACE.id],
    );
    await this.sql.query(
      `insert into customers (id, slug, name, data) select $1, $2, $3, $4::jsonb
       where exists (select 1 from projects where customer_id is null) on conflict do nothing`,
      [UNSORTED.id, UNSORTED.slug, UNSORTED.name, JSON.stringify({ ...UNSORTED, workspaceId: undefined })],
    );
    await this.sql.query(
      `update projects set customer_id = $1, data = data || jsonb_build_object('customerId', $1::text) where customer_id is null`,
      [UNSORTED.id],
    );
    for (const t of ["customers", "projects"]) {
      await this.sql.query(
        `update ${t} set workspace_id = $1, data = data || jsonb_build_object('workspaceId', $1::text) where workspace_id is null`,
        [DEFAULT_WORKSPACE.id],
      );
    }
    for (const t of ["documents", "document_versions"]) {
      const when = t === "documents" ? "updated_at" : "created_at";
      await this.sql.query(
        `insert into ${t} (project_id, path, version, author, content, ${when})
         select project_id, key, coalesce((data->>'version')::int, 1), coalesce(data->>'author', 'owner'), coalesce(data->>'content', ''),
                coalesce((data->>'updatedAt')::timestamptz, created_at)
         from docs on conflict do nothing`,
      );
    }
  }
  private async rows<T>(q: string, params: unknown[] = []): Promise<T[]> {
    await this.init();
    const r = (await this.sql.query(q, params)) as { data: T }[];
    return r.map((x) => x.data);
  }
  private async put(t: string, id: string, projectId: string, key: string | null, data: unknown) {
    await this.init();
    await this.sql.query(
      `insert into ${t} (id, project_id, key, data) values ($1,$2,$3,$4)
       on conflict (id) do update set data = excluded.data, key = excluded.key`,
      [id, projectId, key, JSON.stringify(data)],
    );
  }

  async createWorkspace(w: Workspace) {
    await this.init();
    await this.sql.query(`insert into workspaces (id, slug, name, data) values ($1,$2,$3,$4) on conflict (id) do nothing`, [w.id, w.slug, w.name, JSON.stringify(w)]);
  }
  async getWorkspace(id: string) { return (await this.rows<Workspace>(`select data from workspaces where id=$1`, [id]))[0] ?? null; }
  async listWorkspaces() { return this.rows<Workspace>(`select data from workspaces order by lower(name)`); }
  async updateWorkspace(id: string, patch: Partial<Pick<Workspace, "name" | "monthlyLimitUsd">>) {
    const w = await this.getWorkspace(id);
    if (!w) throw new Error(`No workspace ${id}`);
    const next = { ...w, ...patch };
    await this.sql.query(`update workspaces set name=$2, data=$3 where id=$1`, [id, next.name, JSON.stringify(next)]);
    return next;
  }
  async moveWorkspaceData(fromId: string, toId: string) {
    await this.init();
    // A moved customer whose folder name the target already uses gets a unique one (acme → acme-1a2b).
    await this.sql.query(
      `update customers c set slug = c.slug || '-' || substr(c.id, 1, 4), data = c.data || jsonb_build_object('slug', c.slug || '-' || substr(c.id, 1, 4))
       where c.workspace_id = $1 and exists (select 1 from customers t where t.workspace_id = $2 and t.slug = c.slug)`,
      [fromId, toId],
    );
    for (const t of ["customers", "projects"]) {
      await this.sql.query(`update ${t} set workspace_id=$2, data = data || jsonb_build_object('workspaceId', $2::text) where workspace_id=$1`, [fromId, toId]);
    }
    await this.sql.query(
      `insert into settings (id, project_id, key, data) select 'team:' || $2, $2, 'team', data from settings where id = 'team:' || $1 on conflict do nothing`,
      [fromId, toId],
    );
  }
  async workspaceSpend(workspaceId: string, since: string) {
    await this.init();
    const r = (await this.sql.query(
      `select coalesce(sum((u.data->>'costUsd')::float8), 0) as s from usage u join projects p on p.id = u.project_id
       where p.workspace_id = $1 and u.created_at >= $2`,
      [workspaceId, since],
    )) as { s: number | string }[];
    return Number(r[0]?.s ?? 0);
  }

  async createCustomer(c: Customer) {
    await this.init();
    await this.sql.query(`insert into customers (id, workspace_id, slug, name, data) values ($1,$2,$3,$4,$5)`, [c.id, c.workspaceId, c.slug, c.name, JSON.stringify(c)]);
  }
  async getCustomer(id: string) { return (await this.rows<Customer>(`select data from customers where id=$1`, [id]))[0] ?? null; }
  async listCustomers(workspaceId: string) { return this.rows<Customer>(`select data from customers where workspace_id=$1 order by lower(name)`, [workspaceId]); }
  async updateCustomer(id: string, patch: Partial<Pick<Customer, "name" | "notes">>) {
    const c = await this.getCustomer(id);
    if (!c) throw new Error(`No customer ${id}`);
    const next = { ...c, ...patch };
    await this.sql.query(`update customers set name=$2, data=$3 where id=$1`, [id, next.name, JSON.stringify(next)]);
    return next;
  }

  private async putProject(p: Project) {
    await this.init();
    await this.sql.query(
      `insert into projects (id, project_id, key, customer_id, workspace_id, data) values ($1,$1,$2,$3,$4,$5)
       on conflict (id) do update set data = excluded.data, key = excluded.key, customer_id = excluded.customer_id, workspace_id = excluded.workspace_id`,
      [p.id, p.figmaToken, p.customerId, p.workspaceId, JSON.stringify(p)],
    );
  }
  async createProject(p: Project) { await this.putProject(p); }
  async getProject(id: string) { return (await this.rows<Project>(`select data from projects where id=$1`, [id]))[0] ?? null; }
  async listProjects(workspaceId: string, customerId?: string) {
    return customerId
      ? this.rows<Project>(`select data from projects where workspace_id=$1 and customer_id=$2 order by created_at desc`, [workspaceId, customerId])
      : this.rows<Project>(`select data from projects where workspace_id=$1 order by created_at desc`, [workspaceId]);
  }
  async updateProject(id: string, patch: Partial<Project>) {
    const p = await this.getProject(id);
    if (!p) throw new Error(`No project ${id}`);
    const next = { ...p, ...patch, updatedAt: now() };
    await this.putProject(next);
    return next;
  }
  async projectByFigmaToken(token: string) { return (await this.rows<Project>(`select data from projects where key=$1`, [token]))[0] ?? null; }
  async projectByFigmaFile(workspaceId: string, fileKey: string) {
    return (await this.rows<Project>(
      `select data from projects where workspace_id=$1 and data->>'figmaFileKey' = $2 order by created_at desc limit 1`, [workspaceId, fileKey],
    ))[0] ?? null;
  }

  /** Every save becomes a new version; the documents row always holds the latest. */
  async putDoc(projectId: string, docPath: string, content: string, author: Doc["author"]) {
    await this.init();
    for (let attempt = 1; ; attempt++) {
      try {
        const r = (await this.sql.query(
          `with v as (select coalesce(max(version), 0) + 1 as n from document_versions where project_id=$1 and path=$2)
           insert into document_versions (project_id, path, version, author, content) select $1, $2, n, $3, $4 from v
           returning version, created_at`,
          [projectId, docPath, author, content],
        )) as { version: number; created_at: string | Date }[];
        const doc: Doc = { projectId, path: docPath, content, author, version: r[0].version, updatedAt: iso(r[0].created_at) };
        await this.sql.query(
          `insert into documents (project_id, path, version, author, content, updated_at) values ($1,$2,$3,$4,$5,$6)
           on conflict (project_id, path) do update set version=excluded.version, author=excluded.author, content=excluded.content,
             updated_at=excluded.updated_at where documents.version < excluded.version`,
          [projectId, docPath, doc.version, author, content, doc.updatedAt],
        );
        return doc;
      } catch (e) {
        // Two agents saving the same file at once take the same next number; the loser takes the one after.
        if (!/duplicate key/i.test((e as Error).message ?? "") || attempt >= 5) throw e;
      }
    }
  }
  private docRow = (r: DocColumns): Doc => ({
    projectId: r.project_id, path: r.path, content: r.content, author: r.author as Doc["author"], version: r.version,
    updatedAt: iso(r.updated_at ?? r.created_at ?? new Date()),
  });
  async getDoc(projectId: string, docPath: string) {
    await this.init();
    const r = (await this.sql.query(`select * from documents where project_id=$1 and path=$2`, [projectId, docPath])) as DocColumns[];
    return r[0] ? this.docRow(r[0]) : null;
  }
  async listDocs(projectId: string) {
    await this.init();
    return ((await this.sql.query(`select * from documents where project_id=$1 order by path`, [projectId])) as DocColumns[]).map(this.docRow);
  }
  async listDocVersions(projectId: string, docPath: string) {
    await this.init();
    const r = (await this.sql.query(
      `select version, author, created_at from document_versions where project_id=$1 and path=$2 order by version desc`, [projectId, docPath],
    )) as DocColumns[];
    return r.map((x) => ({ version: x.version, author: x.author as Doc["author"], createdAt: iso(x.created_at ?? new Date()) }));
  }
  async getDocVersion(projectId: string, docPath: string, version: number) {
    await this.init();
    const r = (await this.sql.query(
      `select * from document_versions where project_id=$1 and path=$2 and version=$3`, [projectId, docPath, version],
    )) as DocColumns[];
    return r[0] ? this.docRow(r[0]) : null;
  }

  async addQuestion(q: Omit<Question, "id" | "createdAt" | "status">) {
    const row: Question = { ...q, id: randomUUID(), status: "open", createdAt: now() };
    await this.put("questions", row.id, q.projectId, q.qid, row);
    return row;
  }
  async listQuestions(projectId: string) { return this.rows<Question>(`select data from questions where project_id=$1 order by created_at`, [projectId]); }
  async answerQuestion(id: string, answer: string) {
    const q = (await this.rows<Question>(`select data from questions where id=$1`, [id]))[0];
    if (!q) throw new Error("No such question");
    const next: Question = { ...q, answer, status: "answered" };
    await this.put("questions", id, q.projectId, q.qid, next);
    return next;
  }

  async addChangeRequest(c: Omit<ChangeRequest, "id" | "ref" | "createdAt" | "status">) {
    const n = (await this.listChangeRequests(c.projectId)).length + 1;
    const row: ChangeRequest = { ...c, id: randomUUID(), ref: `CR-${String(n).padStart(3, "0")}`, status: "open", createdAt: now() };
    await this.put("change_requests", row.id, c.projectId, row.status, row);
    return row;
  }
  async listChangeRequests(projectId: string) {
    return this.rows<ChangeRequest>(`select data from change_requests where project_id=$1 order by created_at`, [projectId]);
  }
  async updateChangeRequest(id: string, patch: Partial<ChangeRequest>) {
    const c = (await this.rows<ChangeRequest>(`select data from change_requests where id=$1`, [id]))[0];
    if (!c) throw new Error("No such change request");
    const next = { ...c, ...patch };
    await this.put("change_requests", id, c.projectId, next.status, next);
    return next;
  }

  async addGate(g: Omit<Gate, "id" | "createdAt" | "status">) {
    const row: Gate = { ...g, id: randomUUID(), status: "open", createdAt: now() };
    await this.put("gates", row.id, g.projectId, g.gate, row);
    return row;
  }
  async listGates(projectId: string) { return this.rows<Gate>(`select data from gates where project_id=$1 order by created_at`, [projectId]); }
  async updateGate(id: string, patch: Partial<Gate>) {
    const g = (await this.rows<Gate>(`select data from gates where id=$1`, [id]))[0];
    if (!g) throw new Error("No such gate");
    const next = { ...g, ...patch };
    await this.put("gates", id, g.projectId, g.gate, next);
    return next;
  }

  async addEvent(e: Omit<EventRow, "id" | "at">) { const row = { ...e, id: randomUUID(), at: now() }; await this.put("events", row.id, e.projectId, null, row); }
  async listEvents(projectId: string, limit = 200) {
    return this.rows<EventRow>(`select data from events where project_id=$1 order by created_at desc limit ${Math.min(limit, 1000)}`, [projectId]);
  }

  async addUsage(u: Omit<Usage, "id" | "at">) { const row = { ...u, id: randomUUID(), at: now() }; await this.put("usage", row.id, u.projectId, u.agent, row); }
  async listUsage(projectId: string) { return this.rows<Usage>(`select data from usage where project_id=$1`, [projectId]); }

  async addFigmaJob(j: Omit<FigmaJob, "id" | "createdAt" | "status">) {
    const row: FigmaJob = { ...j, id: randomUUID(), status: "queued", createdAt: now() };
    await this.put("figma_jobs", row.id, j.projectId, "queued", row);
    return row;
  }
  async claimFigmaJob(projectId: string) {
    await this.init();
    // Atomic claim, so two open plugin windows never run the same script twice.
    const r = (await this.sql.query(
      `update figma_jobs set key='running', data = data || jsonb_build_object('status', 'running', 'claimedAt', $2::text)
       where id = (select id from figma_jobs where project_id=$1 and key='queued' order by created_at limit 1 for update skip locked)
       returning data`,
      [projectId, now()],
    )) as { data: FigmaJob }[];
    return r[0]?.data ?? null;
  }
  async finishFigmaJob(id: string, status: "done" | "failed" | "skipped", result: string) {
    const j = (await this.rows<FigmaJob>(`select data from figma_jobs where id=$1`, [id]))[0];
    if (!j) throw new Error("No such job");
    const next: FigmaJob = { ...j, status, result, finishedAt: now() };
    await this.put("figma_jobs", id, j.projectId, next.status, next);
    return next;
  }
  async listFigmaJobs(projectId: string) { return this.rows<FigmaJob>(`select data from figma_jobs where project_id=$1 order by created_at`, [projectId]); }

  async getTeamSettings(workspaceId: string) {
    return (await this.rows<TeamSettings>(`select data from settings where id=$1`, [`team:${workspaceId}`]))[0] ?? { models: {} };
  }
  async putTeamSettings(workspaceId: string, s: TeamSettings) { await this.put("settings", `team:${workspaceId}`, workspaceId, "team", s); }
}

interface DocColumns {
  project_id: string; path: string; version: number; author: string; content: string;
  updated_at?: string | Date; created_at?: string | Date;
}
const iso = (v: string | Date) => new Date(v).toISOString();

/**
 * The Postgres connection string. Neon's Vercel integration names it DATABASE_URL, but a custom prefix
 * (STORAGE_DATABASE_URL) or the older Vercel Postgres names (POSTGRES_URL) are accepted too.
 */
export function databaseUrl(): { name: string; url: string } | null {
  const names = ["DATABASE_URL", "POSTGRES_URL", ...Object.keys(process.env).filter((k) => /_(DATABASE_URL|POSTGRES_URL)$/.test(k)).sort()];
  for (const name of names) {
    const url = process.env[name];
    if (url && /^postgres(ql)?:\/\//.test(url)) return { name, url };
  }
  return null;
}

export class SetupError extends Error {}

let store: Store | null = null;
export function db(): Store {
  if (!store) {
    const conn = databaseUrl();
    if (conn) store = new PgStore(conn.url);
    else if (process.env.VERCEL) throw new SetupError("No database is connected. In Vercel, open this project's Storage tab and connect the Neon database, then redeploy.");
    else store = new FileStore();
  }
  return store;
}
