// Runs every Store method of PgStore against a real Postgres (TEST_DATABASE_URL, local only: it wipes the schema),
// with a pool so concurrent calls use separate connections, like separate Vercel functions.
//   TEST_DATABASE_URL=postgres://test@127.0.0.1:54329/postgres node scripts/test-store.mjs
import assert from "node:assert/strict";
import pg from "pg";
import { PgStore } from "../src/lib/store.ts";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/(localhost|127\.0\.0\.1)/.test(url)) { console.error("Set TEST_DATABASE_URL to a throwaway local Postgres (it drops every table)."); process.exit(2); }
const pool = new pg.Pool({ connectionString: url, max: 10 });
await pool.query("drop schema public cascade; create schema public");
const sql = { query: async (text, params) => (await pool.query(text, params)).rows };

// Two stores = two cold-started functions racing to create the tables.
const a = new PgStore(sql), b = new PgStore(sql);
const now = new Date().toISOString();
const project = (id, token) => ({
  id, workspaceId: "w1", customerId: "c1", name: `P ${id}`, settings: { type: "Website" }, status: "running", phase: "Intake",
  figmaToken: token, budgetUsd: 15, createdAt: now, updatedAt: now,
});
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(["ok", name]); } catch (e) { results.push(["FAIL", name, e.message]); }
};

await check("cold start: two stores create tables at once", async () => {
  await Promise.all([a.createProject(project("p1", "tok1")), b.createProject(project("p2", "tok2"))]);
});
await check("projects: get, list newest first, by Figma token", async () => {
  assert.equal((await a.getProject("p1")).name, "P p1");
  assert.equal(await a.getProject("nope"), null);
  assert.equal((await a.listProjects("w1")).length, 2);
  assert.equal((await a.projectByFigmaToken("tok2")).id, "p2");
  assert.equal(await a.projectByFigmaToken("bad"), null);
});
await check("projects: found by their linked Figma file", async () => {
  assert.equal(await a.projectByFigmaFile("w1", "FILEKEY12345"), null);
  await a.updateProject("p2", { figmaFileKey: "FILEKEY12345" });
  assert.equal((await b.projectByFigmaFile("w1", "FILEKEY12345")).id, "p2");
  assert.equal(await b.projectByFigmaFile("w2", "FILEKEY12345"), null, "another workspace never finds it");
});
await check("projects: update merges, keeps token lookup", async () => {
  const p = await a.updateProject("p1", { phase: "Research", wait: { kind: "answers", token: "t" } });
  assert.equal(p.phase, "Research");
  assert.equal((await b.getProject("p1")).wait.kind, "answers");
  await a.updateProject("p1", { wait: undefined });
  assert.equal((await b.getProject("p1")).wait, undefined);
  assert.equal((await a.projectByFigmaToken("tok1")).phase, "Research");
  await assert.rejects(a.updateProject("nope", {}));
});
await check("docs: versions go up, one row per path, listed by path", async () => {
  await a.putDoc("p1", "brief/PRD.md", "v1 text", "intake");
  const d2 = await a.putDoc("p1", "brief/PRD.md", "v2 text", "ia");
  assert.equal(d2.version, 2);
  await a.putDoc("p1", "a/first.md", "x", "ia");
  const list = await a.listDocs("p1");
  assert.deepEqual(list.map((d) => d.path), ["a/first.md", "brief/PRD.md"]);
  assert.equal((await a.getDoc("p1", "brief/PRD.md")).content, "v2 text");
  assert.equal(await a.getDoc("p2", "brief/PRD.md"), null);
  // Same path in another project is a separate doc.
  await a.putDoc("p2", "brief/PRD.md", "other", "intake");
  assert.equal((await a.getDoc("p1", "brief/PRD.md")).content, "v2 text");
});
await check("docs: two agents writing the same new path at once", async () => {
  await Promise.all([a.putDoc("p1", "race.md", "one", "copy"), b.putDoc("p1", "race.md", "two", "flow")]);
  const rows = (await pool.query("select count(*)::int n from documents where project_id='p1' and path='race.md'")).rows;
  assert.equal(rows[0].n, 1);
});
await check("questions: add, answer, list in order", async () => {
  const q1 = await a.addQuestion({ projectId: "p1", qid: "Q-001", title: "CTA", why: "w", options: [], recommended: 0, blocking: true, agent: "intake" });
  await new Promise((r) => setTimeout(r, 5));
  await a.addQuestion({ projectId: "p1", qid: "Q-002", title: "DS", why: "w", options: [], recommended: 0, blocking: false, agent: "intake" });
  const ans = await a.answerQuestion(q1.id, "A");
  assert.equal(ans.status, "answered");
  const list = await a.listQuestions("p1");
  assert.deepEqual(list.map((q) => q.qid), ["Q-001", "Q-002"]);
  assert.equal(list[0].answer, "A");
  await assert.rejects(a.answerQuestion("nope", "x"));
});
await check("gates: add and update", async () => {
  const g = await a.addGate({ projectId: "p1", gate: "brief", round: 1, summary: "s", links: [] });
  await a.updateGate(g.id, { status: "approved", reply: "go" });
  assert.equal((await a.listGates("p1"))[0].status, "approved");
});
await check("events: newest first, limit", async () => {
  for (let i = 0; i < 5; i++) { await a.addEvent({ projectId: "p1", agent: "ia", kind: "info", text: `e${i}` }); }
  const ev = await a.listEvents("p1", 3);
  assert.deepEqual(ev.map((e) => e.text), ["e4", "e3", "e2"]);
});
await check("usage: add and sum", async () => {
  await Promise.all([1, 2, 3].map((n) => a.addUsage({ projectId: "p1", agent: "ia", model: "m", inputTokens: n, outputTokens: n, costUsd: 0.5 })));
  assert.equal((await a.listUsage("p1")).reduce((s, u) => s + u.costUsd, 0), 1.5);
});
await check("figma jobs: claim order, finish, never claimed twice", async () => {
  const jobs = [];
  for (let i = 0; i < 6; i++) { jobs.push(await a.addFigmaJob({ projectId: "p1", agent: "research", script: `s${i}` })); await new Promise((r) => setTimeout(r, 3)); }
  const first = await a.claimFigmaJob("p1");
  assert.equal(first.script, "s0");
  assert.equal(first.status, "running");
  // Five plugin windows poll at the same moment: five different jobs, no duplicates.
  const claimed = await Promise.all([1, 2, 3, 4, 5].map(() => (Math.random() > 0.5 ? a : b).claimFigmaJob("p1")));
  const ids = claimed.map((j) => j?.id).filter(Boolean);
  assert.equal(new Set(ids).size, ids.length, "a job was claimed twice");
  assert.equal(ids.length, 5);
  assert.equal(await a.claimFigmaJob("p1"), null);
  assert.ok(first.claimedAt, "claimedAt is set when the plugin takes a job");
  const done = await a.finishFigmaJob(first.id, "done", '{"ok":1}');
  assert.equal(done.status, "done");
  const list = await a.listFigmaJobs("p1");
  assert.equal(list.length, 6);
  assert.equal(list.find((j) => j.id === first.id).result, '{"ok":1}');
  // A finished job must not be claimable again.
  assert.equal(await a.claimFigmaJob("p1"), null);
});
await check("team settings: empty at first, saved, read by another function", async () => {
  assert.deepEqual(await a.getTeamSettings("w1"), { models: {} });
  await a.putTeamSettings("w1", { models: { ia: { model: "google/gemini-3.8-flash", web: false } } });
  await a.putTeamSettings("w1", { models: { ia: { model: "openai/gpt-6.2-sol", web: true } } });
  assert.equal((await b.getTeamSettings("w1")).models.ia.model, "openai/gpt-6.2-sol");
  assert.deepEqual(await b.getTeamSettings("w2"), { models: {} }, "settings are per workspace");
});
await check("customers: create, list by name, rename keeps the folder", async () => {
  await a.createCustomer({ id: "c2", workspaceId: "w1", slug: "zeta-labs", name: "Zeta Labs", createdAt: now });
  await b.createCustomer({ id: "c1", workspaceId: "w1", slug: "acme", name: "Acme", createdAt: now });
  await b.createCustomer({ id: "cx", workspaceId: "w2", slug: "acme", name: "Acme (other workspace)", createdAt: now }); // same slug, other workspace: fine
  assert.deepEqual((await a.listCustomers("w1")).map((c) => c.name), ["Acme", "Zeta Labs"]);
  assert.deepEqual((await a.listCustomers("w2")).map((c) => c.name), ["Acme (other workspace)"]);
  const r = await a.updateCustomer("c2", { name: "Zeta Labs Ltd", notes: "n" });
  assert.equal(r.slug, "zeta-labs");
  assert.equal((await b.getCustomer("c2")).name, "Zeta Labs Ltd");
  await assert.rejects(a.createCustomer({ id: "c3", workspaceId: "w1", slug: "acme", name: "Dup", createdAt: now }), "slug must be unique in a workspace");
});
await check("projects: listed per customer, moved between customers", async () => {
  assert.deepEqual((await a.listProjects("w1", "c1")).map((p) => p.id).sort(), ["p1", "p2"]);
  assert.equal((await a.listProjects("w1", "c2")).length, 0);
  await a.updateProject("p2", { customerId: "c2" });
  assert.deepEqual((await b.listProjects("w1", "c2")).map((p) => p.id), ["p2"]);
  assert.equal((await a.listProjects("w1")).length, 2);
  assert.equal((await a.listProjects("w2")).length, 0, "another workspace sees none of them");
});
await check("workspaces: create, limit, monthly spend counts only its own projects", async () => {
  await a.createWorkspace({ id: "w1", slug: "phoenux", name: "Phoenux", monthlyLimitUsd: 25, createdAt: now });
  await b.createWorkspace({ id: "w2", slug: "other", name: "Other", monthlyLimitUsd: 10, createdAt: now });
  await a.createWorkspace({ id: "w1", slug: "phoenux", name: "Again", monthlyLimitUsd: 1, createdAt: now }); // second create is a no-op
  assert.equal((await b.getWorkspace("w1")).name, "Phoenux");
  assert.equal((await a.updateWorkspace("w2", { monthlyLimitUsd: 40 })).monthlyLimitUsd, 40);
  await a.createProject({ ...project("q1", "tokQ"), workspaceId: "w2", customerId: "cx" });
  const start = new Date(Date.now() - 60_000).toISOString();
  await a.addUsage({ projectId: "p1", agent: "ia", model: "m", inputTokens: 1, outputTokens: 1, costUsd: 2 });
  await a.addUsage({ projectId: "q1", agent: "ia", model: "m", inputTokens: 1, outputTokens: 1, costUsd: 7 });
  assert.equal(await a.workspaceSpend("w2", start), 7);
  assert.ok((await a.workspaceSpend("w1", start)) >= 2 && (await a.workspaceSpend("w1", start)) < 7);
  assert.equal(await a.workspaceSpend("w2", new Date(Date.now() + 60_000).toISOString()), 0);
});
await check("workspaces: moving one workspace's data into another", async () => {
  await a.moveWorkspaceData("w2", "w1");
  assert.equal((await a.listProjects("w2")).length, 0);
  assert.ok((await a.listProjects("w1")).some((p) => p.id === "q1"));
  const moved = (await b.listCustomers("w1")).find((c) => c.id === "cx");
  assert.ok(moved, "the customer moved");
  assert.equal(moved.slug, "acme-cx", "it took a unique folder name, since w1 already has acme");
});
await check("documents: every save kept as a version, latest on top", async () => {
  await a.putDoc("p1", "content/home.md", "one", "copy");
  await a.putDoc("p1", "content/home.md", "two", "copy");
  await b.putDoc("p1", "content/home.md", "three", "reviewer");
  const vs = await a.listDocVersions("p1", "content/home.md");
  assert.deepEqual(vs.map((v) => v.version), [3, 2, 1]);
  assert.equal(vs[0].author, "reviewer");
  assert.equal((await a.getDocVersion("p1", "content/home.md", 1)).content, "one");
  assert.equal((await a.getDoc("p1", "content/home.md")).content, "three");
  assert.equal(await a.getDocVersion("p1", "content/home.md", 9), null);
});
await check("documents: five agents saving one file at once get five versions", async () => {
  await Promise.all([1, 2, 3, 4, 5].map((n) => (n % 2 ? a : b).putDoc("p1", "race2.md", `v${n}`, "copy")));
  const vs = await a.listDocVersions("p1", "race2.md");
  assert.deepEqual(vs.map((v) => v.version), [5, 4, 3, 2, 1]);
  assert.equal((await a.getDoc("p1", "race2.md")).version, 5);
});
await check("change requests: numbered per project, updated, listed in order", async () => {
  const c1 = await a.addChangeRequest({ projectId: "p1", kind: "change", text: "Shorter hero", area: "auto" });
  const c2 = await b.addChangeRequest({ projectId: "p1", kind: "update", text: "Add FAQ page", area: "ia" });
  const other = await a.addChangeRequest({ projectId: "p2", kind: "change", text: "x", area: "copy" });
  assert.deepEqual([c1.ref, c2.ref, other.ref], ["CR-001", "CR-002", "CR-001"]);
  assert.equal(c1.status, "open");
  await a.updateChangeRequest(c1.id, { status: "done", agent: "visual" });
  const list = await b.listChangeRequests("p1");
  assert.deepEqual(list.map((c) => [c.ref, c.status]), [["CR-001", "done"], ["CR-002", "open"]]);
  assert.equal(list[0].agent, "visual");
});
await check("text with quotes, unicode and $1 survives", async () => {
  const t = `It's "fine" · ✓ $1 \\n ${"x".repeat(50000)}`;
  await a.putDoc("p1", "odd.md", t, "copy");
  assert.equal((await b.getDoc("p1", "odd.md")).content, t);
});

// Data written by the version before customers: old tables and rows, then the new store starts on top.
await check("old data moves over: projects to Unsorted, docs to documents with version history", async () => {
  await pool.query("drop schema public cascade; create schema public");
  for (const t of ["projects", "docs", "questions", "gates", "events", "usage", "figma_jobs", "settings"]) {
    await pool.query(`create table ${t} (id text primary key, project_id text, key text, data jsonb not null, created_at timestamptz default now())`);
  }
  await pool.query("create unique index docs_path on docs (project_id, key)");
  const old = { id: "old1", name: "Old project", settings: { type: "Website" }, status: "waiting", phase: "Gate 1", figmaToken: "tokOld", budgetUsd: 15, createdAt: now, updatedAt: now };
  await pool.query("insert into projects (id, project_id, key, data) values ($1,$1,$2,$3)", ["old1", "tokOld", JSON.stringify(old)]);
  await pool.query("insert into docs (id, project_id, key, data) values ('d1','old1','brief/PRD.md',$1)", [JSON.stringify({ projectId: "old1", path: "brief/PRD.md", content: "old prd", author: "intake", version: 3, updatedAt: now })]);
  await pool.query("insert into settings (id, project_id, key, data) values ('team', 'team', null, $1)", [JSON.stringify({ models: { ia: { model: "x/y" } } })]);
  const fresh = new PgStore(sql), other = new PgStore(sql);
  const [p] = await Promise.all([fresh.getProject("old1"), other.listWorkspaces()]); // two cold starts migrate at once
  assert.equal(p.customerId, "unsorted");
  assert.equal(p.workspaceId, "default");
  assert.deepEqual((await fresh.listWorkspaces()).map((w) => w.id), ["default"]);
  assert.deepEqual((await fresh.listCustomers("default")).map((c) => c.name), ["Unsorted"]);
  assert.deepEqual((await fresh.listProjects("default", "unsorted")).map((x) => x.id), ["old1"]);
  assert.equal((await fresh.getTeamSettings("default")).models.ia.model, "x/y", "old model choices carry over");
  const d = await fresh.getDoc("old1", "brief/PRD.md");
  assert.equal(d.content, "old prd"); assert.equal(d.version, 3);
  assert.deepEqual((await fresh.listDocVersions("old1", "brief/PRD.md")).map((v) => v.version), [3]);
  const next = await fresh.putDoc("old1", "brief/PRD.md", "new prd", "ia");
  assert.equal(next.version, 4);
  assert.equal((await fresh.projectByFigmaToken("tokOld")).id, "old1");
  // Running the migration again (another cold start) changes nothing.
  const again = new PgStore(sql);
  assert.equal((await again.listDocVersions("old1", "brief/PRD.md")).length, 2);
  assert.equal((await again.listCustomers("default")).length, 1);
  assert.equal((await again.listWorkspaces()).length, 1);
});

await pool.end();
for (const r of results) console.log(r.join("  "));
process.exit(results.some((r) => r[0] === "FAIL") ? 1 : 0);
