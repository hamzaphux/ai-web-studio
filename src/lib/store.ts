import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import type { Doc, EventRow, FigmaJob, Gate, Project, Question, TeamSettings, Usage } from "./types";

/**
 * The project store. On Vercel it is Postgres (Neon, from the Vercel Marketplace free tier), picked when
 * DATABASE_URL is set. Locally it is one JSON file in .data/, so the app runs with no setup at all.
 * Every row keeps its full object in a jsonb `data` column; the other columns are only for lookups.
 */
export interface Store {
  createProject(p: Project): Promise<void>;
  getProject(id: string): Promise<Project | null>;
  listProjects(): Promise<Project[]>;
  updateProject(id: string, patch: Partial<Project>): Promise<Project>;
  projectByFigmaToken(token: string): Promise<Project | null>;
  projectByFigmaFile(fileKey: string): Promise<Project | null>;

  putDoc(projectId: string, docPath: string, content: string, author: Doc["author"]): Promise<Doc>;
  getDoc(projectId: string, docPath: string): Promise<Doc | null>;
  listDocs(projectId: string): Promise<Doc[]>;

  addQuestion(q: Omit<Question, "id" | "createdAt" | "status">): Promise<Question>;
  listQuestions(projectId: string): Promise<Question[]>;
  answerQuestion(id: string, answer: string): Promise<Question>;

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

  getTeamSettings(): Promise<TeamSettings>;
  putTeamSettings(s: TeamSettings): Promise<void>;
}

const now = () => new Date().toISOString();

/* ---------------- Local JSON file store (development only) ---------------- */

interface Db {
  projects: Project[]; docs: Doc[]; questions: Question[]; gates: Gate[];
  events: EventRow[]; usage: Usage[]; figmaJobs: FigmaJob[]; settings?: TeamSettings;
}
const empty = (): Db => ({ projects: [], docs: [], questions: [], gates: [], events: [], usage: [], figmaJobs: [] });

class FileStore implements Store {
  private file = path.join(process.cwd(), ".data", "db.json");
  private chain: Promise<unknown> = Promise.resolve();

  private async read(): Promise<Db> {
    try { return { ...empty(), ...JSON.parse(await fs.readFile(this.file, "utf8")) }; }
    catch { return empty(); }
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

  async createProject(p: Project) { await this.tx((db) => { db.projects.push(p); }); }
  async getProject(id: string) { return (await this.read()).projects.find((p) => p.id === id) ?? null; }
  async listProjects() { return (await this.read()).projects.sort((a, b) => b.createdAt.localeCompare(a.createdAt)); }
  async updateProject(id: string, patch: Partial<Project>) {
    return this.tx((db) => {
      const p = db.projects.find((x) => x.id === id);
      if (!p) throw new Error(`No project ${id}`);
      Object.assign(p, patch, { updatedAt: now() });
      return p;
    });
  }
  async projectByFigmaToken(token: string) { return (await this.read()).projects.find((p) => p.figmaToken === token) ?? null; }
  async projectByFigmaFile(fileKey: string) { return (await this.listProjects()).find((p) => p.figmaFileKey === fileKey) ?? null; }

  async putDoc(projectId: string, docPath: string, content: string, author: Doc["author"]) {
    return this.tx((db) => {
      const d = db.docs.find((x) => x.projectId === projectId && x.path === docPath);
      if (d) { Object.assign(d, { content, author, version: d.version + 1, updatedAt: now() }); return d; }
      const doc: Doc = { projectId, path: docPath, content, author, version: 1, updatedAt: now() };
      db.docs.push(doc);
      return doc;
    });
  }
  async getDoc(projectId: string, docPath: string) {
    return (await this.read()).docs.find((x) => x.projectId === projectId && x.path === docPath) ?? null;
  }
  async listDocs(projectId: string) {
    return (await this.read()).docs.filter((x) => x.projectId === projectId).sort((a, b) => a.path.localeCompare(b.path));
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

  async getTeamSettings() { return (await this.read()).settings ?? { models: {} }; }
  async putTeamSettings(s: TeamSettings) { await this.tx((db) => { db.settings = s; }); }
}

/* ---------------- Postgres store (Neon on Vercel) ---------------- */

const TABLES = ["projects", "docs", "questions", "gates", "events", "usage", "figma_jobs", "settings"] as const;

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

  async createProject(p: Project) { await this.put("projects", p.id, p.id, p.figmaToken, p); }
  async getProject(id: string) { return (await this.rows<Project>(`select data from projects where id=$1`, [id]))[0] ?? null; }
  async listProjects() { return this.rows<Project>(`select data from projects order by created_at desc`); }
  async updateProject(id: string, patch: Partial<Project>) {
    const p = await this.getProject(id);
    if (!p) throw new Error(`No project ${id}`);
    const next = { ...p, ...patch, updatedAt: now() };
    await this.put("projects", id, id, next.figmaToken, next);
    return next;
  }
  async projectByFigmaToken(token: string) { return (await this.rows<Project>(`select data from projects where key=$1`, [token]))[0] ?? null; }
  async projectByFigmaFile(fileKey: string) {
    return (await this.rows<Project>(`select data from projects where data->>'figmaFileKey' = $1 order by created_at desc limit 1`, [fileKey]))[0] ?? null;
  }

  async putDoc(projectId: string, docPath: string, content: string, author: Doc["author"]) {
    const old = await this.getDoc(projectId, docPath);
    const doc: Doc = { projectId, path: docPath, content, author, version: (old?.version ?? 0) + 1, updatedAt: now() };
    await this.init();
    await this.sql.query(
      `insert into docs (id, project_id, key, data) values ($1,$2,$3,$4)
       on conflict (project_id, key) do update set data = excluded.data`,
      [randomUUID(), projectId, docPath, JSON.stringify(doc)],
    );
    return doc;
  }
  async getDoc(projectId: string, docPath: string) {
    return (await this.rows<Doc>(`select data from docs where project_id=$1 and key=$2`, [projectId, docPath]))[0] ?? null;
  }
  async listDocs(projectId: string) { return this.rows<Doc>(`select data from docs where project_id=$1 order by key`, [projectId]); }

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

  async getTeamSettings() { return (await this.rows<TeamSettings>(`select data from settings where id='team'`))[0] ?? { models: {} }; }
  async putTeamSettings(s: TeamSettings) { await this.put("settings", "team", "team", null, s); }
}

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
