// Runs the built Figma plugin (figma-plugin/code.js) inside a stand-in Figma, with no Figma account.
// The stand-in enforces the Plugin API rules boards trip over most: fonts loaded before text changes,
// FILL and HUG only where auto layout allows them, colours 0 to 1 with no alpha, units on line height,
// and no direct currentPage assignment. It cannot prove how real Figma renders a board; it proves the
// plugin wiring, the kit and the agents' kind of script run without errors.
//
//   node scripts/test-plugin.mjs
import vm from "node:vm";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const code = readFileSync(path.join(root, "figma-plugin/code.js"), "utf8");

function makeFigma() {
  let ids = 0;
  const loaded = new Set();
  const font = (f) => `${f.family}/${f.style}`;
  const isAuto = (n) => n && n.layoutMode && n.layoutMode !== "NONE";
  const paints = (v, what) => {
    if (!Array.isArray(v)) throw new Error(`${what} must be an array`);
    for (const p of v) {
      if (p.type !== "SOLID") continue;
      const c = p.color || {};
      if ("a" in c) throw new Error(`in set_${what}: Unrecognized key(s) in object: 'a'`);
      for (const k of ["r", "g", "b"]) if (!(c[k] >= 0 && c[k] <= 1)) throw new Error(`in set_${what}: Expected number in 0..1 for ${k}, got ${c[k]}`);
    }
    return Object.freeze([...v]);
  };
  const unit = (v, what) => { if (!v || typeof v !== "object" || !("unit" in v)) throw new Error(`in set_${what}: Expected {unit, value}`); return v; };
  const ENUM = { layoutMode: ["NONE", "HORIZONTAL", "VERTICAL", "GRID"], primaryAxisSizingMode: ["FIXED", "AUTO"], counterAxisSizingMode: ["FIXED", "AUTO"], textAutoResize: ["NONE", "WIDTH_AND_HEIGHT", "HEIGHT", "TRUNCATE"] };

  function node(type) {
    const n = {
      id: `1:${++ids}`, type, name: type, parent: null, children: [], x: 0, y: 0, width: 100, height: 100,
      appendChild(c) {
        if (type === "TEXT" || type === "RECTANGLE") throw new Error(`${type} cannot have children`);
        if (c.parent) c.parent.children.splice(c.parent.children.indexOf(c), 1);
        c.parent = proxy; n.children.push(c);
      },
      insertChild(i, c) { n.appendChild(c); n.children.splice(n.children.length - 1, 1); n.children.splice(i, 0, c); },
      resize(w, h) {
        if (!(w > 0.01 && h > 0.01)) throw new Error(`in resize: width and height must be >= 0.01, got ${w} x ${h}`);
        n.width = w; n.height = h;
      },
      remove() { if (n.parent) n.parent.children.splice(n.parent.children.indexOf(proxy), 1); n.parent = null; },
    };
    if (type === "TEXT") { n.fontName = { family: "Inter", style: "Regular" }; n.characters = ""; }
    const proxy = new Proxy(n, {
      set(t, k, v) {
        if (k === "characters" && !loaded.has(font(t.fontName))) throw new Error(`Cannot write to node with unloaded font "${t.fontName.family} ${t.fontName.style}"`);
        if (k === "fontName" && !loaded.has(font(v))) throw new Error(`in set_fontName: font "${v.family} ${v.style}" is not loaded`);
        if (k === "fills" || k === "strokes") v = paints(v, k);
        if (k === "lineHeight" || k === "letterSpacing") v = unit(v, k);
        if (ENUM[k] && !ENUM[k].includes(v)) throw new Error(`in set_${k}: Expected ${ENUM[k].join(" | ")}, received '${v}'`);
        if (k === "layoutSizingHorizontal" || k === "layoutSizingVertical") {
          if (v === "FILL" && !isAuto(t.parent)) throw new Error(`in set_${k}: FILL can only be set on children of auto-layout frames`);
          if (v === "HUG" && !(isAuto(t) || (t.type === "TEXT" && isAuto(t.parent)))) throw new Error(`in set_${k}: HUG can only be set on auto-layout frames and their text children`);
          if (!["FIXED", "HUG", "FILL"].includes(v)) throw new Error(`in set_${k}: Expected 'FIXED' | 'HUG' | 'FILL', received '${v}'`);
        }
        t[k] = v;
        return true;
      },
    });
    return proxy;
  }

  const pages = [];
  const newPage = (name) => { const p = node("PAGE"); p.name = name; pages.push(p); return p; };
  let current = newPage("Cover");
  const sent = [];
  const figma = {
    fileKey: undefined, // only private plugins get it; the plugin must work without it
    root: { get children() { return pages; }, name: "Test file", data: {}, getPluginData(k) { return this.data[k] ?? ""; }, setPluginData(k, v) { this.data[k] = String(v); } },
    get currentPage() { return current; },
    set currentPage(_) { throw new Error("Setting figma.currentPage is not supported"); },
    async setCurrentPageAsync(p) { current = p; },
    createPage: () => newPage("Page"),
    createFrame: () => { const f = node("FRAME"); f.fills = [{ type: "SOLID", color: { r: 1, g: 1, b: 1 } }]; f.layoutMode = "NONE"; current.appendChild(f); return f; },
    createText: () => { const t = node("TEXT"); current.appendChild(t); return t; },
    createRectangle: () => { const r = node("RECTANGLE"); current.appendChild(r); return r; },
    createNodeFromSvg: (svg) => { if (!String(svg).trim().startsWith("<svg")) throw new Error("bad svg"); const f = node("FRAME"); current.appendChild(f); return f; },
    async loadFontAsync(f) { if (!["Regular", "Medium", "Semi Bold", "Bold"].includes(f.style)) throw new Error(`The font "${f.family} ${f.style}" could not be loaded`); loaded.add(font(f)); },
    showUI() {}, notify() {},
    clientStorage: { async getAsync() { return { server: "https://studio.example", token: "x" }; }, async setAsync() {} },
    ui: { postMessage: (m) => sent.push(m), onmessage: null },
  };
  return { figma, sent, pages, count: () => ids };
}

async function run(script, { strings = true } = {}) {
  const env = makeFigma();
  // codeGeneration.strings = false is how a browser CSP or a locked sandbox blocks new Function and eval.
  const ctx = vm.createContext({ figma: env.figma, __html__: "", console }, { codeGeneration: { strings, wasm: false } });
  vm.runInContext(code, ctx, { filename: "code.js" });
  await new Promise((r) => setTimeout(r, 0));
  await env.figma.ui.onmessage({ type: "run", jobId: "job-1", script });
  const result = env.sent.find((m) => m.type === "result");
  return { ...env, result, blocked: env.sent.find((m) => m.type === "blocked") };
}

const rich = `
await B.page("01 · Research");
const b = await B.board({ title: "Competitors", eyebrow: "Bakery · 01 · Research", meta: "27 Nov 2026 · desk research · 4 sources",
  challenge: "Challenged by GPT: 6 points · 4 changed", legend: [["observed","Observed","Seen on the live site"],["claim","Claim","What they say"]],
  means: { lead: "Three moves for the design:", points: ["Show cake prices up front", "Phone number in the header"] } });
const s1 = B.section(b, "1", "Market snapshot", "What the market looks like today.");
B.grid(s1, [{ t: "Most order by phone" }, { t: "WhatsApp is common" }, { t: "Few show prices" }], 3, (r, it) => B.card(r, { label: "Fact", tags: [["observed","Observed"]], title: it.t, body: "Why it matters.", bullets: ["One", "Two"] }));
const s2 = B.section(b, "2", "Competitor matrix");
B.table(s2, { cols: ["Bakery", "Positioning", "Prices shown"], rows: [["A", "Premium", { text: "No", tags: [["claim","Claim"]] }], ["B", "Fast", "Yes"]], highlight: [1] });
const s3 = B.section(b, "3", "Annotated pages");
const r = B.row(s3);
B.shot(r, { title: "a.example home", tags: ["Observed"], caption: "a.example · 27 Nov 2026", notes: [{ kind: "works", text: "Clear CTA", x: 0.3, y: 0.2 }, { kind: "doesnt", text: "No prices", x: 0.6, y: 0.5 }], takeaway: { text: "Show prices." } });
B.shot(r, { title: "b.example mobile", ratio: 2.1, notes: [] });
B.even(r);
const s4 = B.section(b, "4", "Sitemap");
B.sitemap(s4, { root: { name: "Home", url: "/", sections: ["Hero", "Cakes"], action: "Call" }, pages: [{ name: "Cakes", url: "/cakes", template: "List" }, { name: "Order", url: "/order", action: "Call" }, { name: "About", url: "/about" }], shared: "Header and footer on every page." });
const s5 = B.section(b, "5", "Order flow");
const br = B.branch(s5, "Phone order", "From any page");
B.flow(br, [{ kind: "entry", title: "Google search" }, { kind: "step", title: "Cake page", screen: "Cake detail" }, { kind: "decision", title: "In stock?" }, { kind: "error", title: "Sold out", text: "Suggest another" }, { kind: "end", title: "Call placed" }]);
const s6 = B.section(b, "6", "Moodboard");
const cols = B.clusters(s6, [{ id: "A", name: "Warm craft", mood: "Hand made" }, { id: "B", name: "Clean modern" }]);
B.ref(cols[0], { id: "R01", title: "Ref one", tag: "Layout", note: "Big photos", url: "https://ref.example" });
B.ref(cols[1], { id: "R02", title: "Ref two" });
B.avoid(b, ["Stock photos of models", "Tiny phone numbers"]);
B.sources(b, ["https://a.example", "https://b.example", "https://c.example"]);
return B.out(b);`;

const direct = `
await B.page("02 · IA and sitemap");
const col = figma.createAutoLayout("VERTICAL", { name: "Direct column", itemSpacing: 8 });
const row = figma.createAutoLayout({ name: "Direct row" });
col.appendChild(row);
row.layoutSizingHorizontal = "FILL";
return { col: col.id, rowDir: row.layoutMode, colDir: col.layoutMode, gap: col.itemSpacing };`;

const mock = 'await B.page("01 · Research");\nconst b = await B.board({ title: "Competitors (mock)", eyebrow: "Test · 01 · Research", means: ["Show prices up front."] });\nreturn B.out(b);';

const cases = [
  ["the research agent's test-mode script", mock, (r) => r.result.ok && JSON.parse(r.result.result).boardId && r.pages.some((p) => p.name === "01 · Research")],
  ["a board using every kit block", rich, (r) => r.result.ok && JSON.parse(r.result.result).slots.length === 4],
  ["figma.createAutoLayout called directly, like Figma's own tool", direct, (r) => { const o = r.result.ok && JSON.parse(r.result.result); return o && o.rowDir === "HORIZONTAL" && o.colDir === "VERTICAL" && o.gap === 8; }],
  ["a broken script reports its error instead of hanging", 'await B.page("X"); const s = B.section(undefined.board, "1", "x");', (r) => r.result.ok === false && /TypeError/.test(r.result.result)],
  ["text before fonts load fails the way Figma fails", "const t = figma.createText(); t.characters = 'hi'; return 1;", (r) => r.result.ok === false && /unloaded font/.test(r.result.result)],
  ["an ok board returns null when the script returns nothing", 'await B.page("Y");', (r) => r.result.ok && r.result.result === "null"],
];

let failed = 0;
for (const [name, script, ok] of cases) {
  const r = await run(script);
  const pass = !!r.result && ok(r);
  if (!pass) failed++;
  console.log(`${pass ? "ok  " : "FAIL"}  ${name}${pass ? "" : `\n      ${JSON.stringify(r.result).slice(0, 400)}`}`);
}
// The file remembers its project: link, reopen, unlink.
{
  const env = makeFigma();
  const ctx = vm.createContext({ figma: env.figma, __html__: "", console });
  vm.runInContext(code, ctx, { filename: "code.js" });
  await new Promise((r) => setTimeout(r, 0));
  const init1 = env.sent.find((m) => m.type === "init");
  await env.figma.ui.onmessage({ type: "link", projectId: "p-123" });
  const vm2 = vm.createContext({ figma: env.figma, __html__: "", console });
  env.sent.length = 0;
  vm.runInContext(code, vm2, { filename: "code.js" });
  await new Promise((r) => setTimeout(r, 0));
  const init2 = env.sent.find((m) => m.type === "init");
  await env.figma.ui.onmessage({ type: "unlink" });
  const pass = init1 && init1.projectId === null && init1.fileKey === null && init2?.projectId === "p-123" && env.figma.root.getPluginData("projectId") === "";
  if (!pass) failed++;
  console.log(`${pass ? "ok  " : "FAIL"}  the Figma file remembers its project across runs${pass ? "" : `\n      ${JSON.stringify({ init1, init2 })}`}`);
}
// The same plugin where Figma blocks running code from text.
const locked = await run(mock, { strings: false });
const lockedOk = locked.blocked && locked.result?.ok === false && /blocks plugins from running scripts/.test(locked.result.result);
if (!lockedOk) failed++;
console.log(`${lockedOk ? "ok  " : "FAIL"}  if Figma blocks new Function, the plugin says so plainly${lockedOk ? "" : `\n      ${JSON.stringify(locked.result)}`}`);
process.exit(failed ? 1 : 0);
