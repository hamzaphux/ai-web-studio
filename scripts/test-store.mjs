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
  id, name: `P ${id}`, settings: { type: "Website" }, status: "running", phase: "Intake",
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
  assert.equal((await a.listProjects()).length, 2);
  assert.equal((await a.projectByFigmaToken("tok2")).id, "p2");
  assert.equal(await a.projectByFigmaToken("bad"), null);
});
await check("projects: found by their linked Figma file", async () => {
  assert.equal(await a.projectByFigmaFile("FILEKEY12345"), null);
  await a.updateProject("p2", { figmaFileKey: "FILEKEY12345" });
  assert.equal((await b.projectByFigmaFile("FILEKEY12345")).id, "p2");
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
  const rows = (await pool.query("select count(*)::int n from docs where project_id='p1' and key='race.md'")).rows;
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
  assert.deepEqual(await a.getTeamSettings(), { models: {} });
  await a.putTeamSettings({ models: { ia: { model: "google/gemini-3.8-flash", web: false } } });
  await a.putTeamSettings({ models: { ia: { model: "openai/gpt-6.2-sol", web: true } } });
  assert.equal((await b.getTeamSettings()).models.ia.model, "openai/gpt-6.2-sol");
});
await check("text with quotes, unicode and $1 survives", async () => {
  const t = `It's "fine" · ✓ $1 \\n ${"x".repeat(50000)}`;
  await a.putDoc("p1", "odd.md", t, "copy");
  assert.equal((await b.getDoc("p1", "odd.md")).content, t);
});

await pool.end();
for (const r of results) console.log(r.join("  "));
process.exit(results.some((r) => r[0] === "FAIL") ? 1 : 0);
