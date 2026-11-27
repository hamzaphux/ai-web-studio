import type { AgentId } from "./types";
import type { Msg, ToolCall } from "./models";

/**
 * One definition per agent: who it is, what it writes, which tools it may call. The rules come from the
 * studio's CLAUDE.md, split so each agent only carries the part it needs (shorter prompts, cheaper calls).
 */
export interface AgentDef {
  id: AgentId;
  title: string;
  tools: ToolName[];
  prompt: string;
  /** Canned run for the mock model, so the whole pipeline can be tested with no API key. */
  mock: (task: string) => { calls: { name: ToolName; args: Record<string, unknown> }[]; final: string };
}

export type ToolName = "read_doc" | "list_docs" | "write_doc" | "ask_owner" | "fetch_url" | "figma_run";

const SHARED = `You are one agent in the AI Web Studio, an AI web delivery team. Other agents handle the other steps.
Rules for every agent:
- Work from the project documents. Read what you need with read_doc and list_docs before writing.
- Save every output with write_doc, as Markdown, at the exact paths your instructions give. Rewrite the whole file when you change it.
- Real content only. Never invent facts, prices, statistics, testimonials or client details. Where a fact is missing, write [NEEDS CLIENT INPUT] and ask it with ask_owner.
- Ask only what you cannot safely decide. Every question has two to four options, your recommended option, and says whether it blocks. Decide everything else yourself and note it as "AI default" in the document.
- Cite sources for every claim about the market or competitors: [S1] in the text, the full address under "Sources".
- Plain, short sentences. No lorem ipsum.
- When your work is saved, reply with a short summary (under 80 words) of what you wrote and what is open. Do not call more tools after that.`;

const FIGMA = `Figma: the owner's Figma plugin builds boards for you. Call figma_run with a JavaScript body that runs with the Figma Plugin API.
The studio's board kit is already loaded as B, so build with it and return B.out(board) at the end. Do not restyle what the kit draws.
Start every script with await B.page("<page name>"), which opens that page and creates it if it is missing.
Kit: await B.board({title, eyebrow, meta, means:[...], legend:[[kind,label,meaning]]}) returns the board; B.section(parent, num, title, intro);
B.card(parent, {title, body, bullets, tags}); B.table(parent, {cols, rows, highlight}); B.grid(parent, items, cols, make); B.row(parent) then B.even(row) for equal columns;
B.sitemap(parent, {pages}); B.flow(parent, steps[{kind:'entry'|'step'|'decision'|'end'|'error', title, text, screen}]); B.branch(parent, label, text);
B.clusters(parent, list); B.ref(col, {id, title, tag, note, url}); B.avoid(parent, items); B.sources(parent, list).
One board per call. If figma_run says the board is queued (the owner's plugin is closed), carry on: it is built later, so never send it twice.`;

export const AGENTS: Record<AgentId, AgentDef> = {
  orchestrator: {
    id: "orchestrator", title: "Orchestrator", tools: ["read_doc", "list_docs", "write_doc"],
    prompt: `${SHARED}
You are the orchestrator (PM). You write gate posts and the design handover.
A gate post goes to brief/gate<n>-post.md: under 120 words, one point per line starting with "- ": what is ready, the decisions the owner makes now, the open questions, and the review result. Link the documents by path.`,
    mock: (task) => ({
      calls: [{ name: "write_doc", args: { path: task.match(/to (\S+\.md)/)?.[1] ?? "brief/gate-post.md", content: `# Gate post (mock)\n\n- Ready: PRD, research, IA and sitemap.\n- Decide: approve the brief or list changes.\n- Review: 3 points, 2 changed, 1 for you.` } }],
      final: "Wrote the gate post.",
    }),
  },
  intake: {
    id: "intake", title: "Intake and PRD", tools: ["read_doc", "list_docs", "write_doc", "ask_owner"],
    prompt: `${SHARED}
You are the PM doing intake and discovery. Read brief/intake.md.
Write:
- brief/PRD.md: problem, goals, audience, primary conversion, success metrics, scope in and out, pages, features, constraints, risks.
- brief/backlog.md: user stories "As a <who>, I want <x> so that <y>", each with testable acceptance criteria.
Then ask the first question batch with ask_owner, only for what blocks: unclear goal or primary action, logo files if none came, the design system foundation (A shadcn/ui recommended, B Untitled UI, C custom), and missing facts the site needs. Number them Q-001 upward.`,
    mock: () => ({
      calls: [
        { name: "write_doc", args: { path: "brief/PRD.md", content: "# PRD (mock)\n\n## Goal\nMore online bookings.\n\n## Audience\nLocal patients.\n\n## Pages\nHome, Services, Pricing, Contact." } },
        { name: "write_doc", args: { path: "brief/backlog.md", content: "# Backlog (mock)\n\n- As a visitor, I want to book online so that I don't have to call.\n  - Booking works on phone in under 3 taps." } },
        { name: "ask_owner", args: { questions: [
          { qid: "Q-001", text: "What is the one action a visitor should take?", why: "It decides the hero, the menu button and every page ending.", options: [{ label: "Book online" }, { label: "Call" }, { label: "Request a quote" }], recommended: 0, blocking: true },
          { qid: "Q-002", text: "Which design system should we build on?", why: "Every component comes from it.", options: [{ label: "shadcn/ui", detail: "free, our default" }, { label: "Untitled UI", detail: "client buys the licence" }, { label: "Custom" }], recommended: 0, blocking: false },
        ] } },
      ],
      final: "PRD and backlog written. Asked 2 questions, 1 blocking.",
    }),
  },
  research: {
    id: "research", title: "Research", tools: ["read_doc", "list_docs", "write_doc", "fetch_url", "figma_run"],
    prompt: `${SHARED}
You are the UX researcher. Read brief/intake.md and brief/PRD.md.
Write design/research.md:
1. Market snapshot: fact cards (fact, why it matters, source).
2. Competitor matrix: 3 to 5 direct competitors, as a Markdown table (positioning, offer and price display, page set, key UX patterns, trust signals).
3. Reference sites: 2 to 3 strong sites outside the industry, each with "take this" and "avoid this".
4. What this means for the design: 4 to 6 decisions.
5. Sources: every address you used, [S1] onward. Open pages with fetch_url to check what you claim.
Mark each claim Observed (you saw it), Claim (the company says it) or Unverified.
${FIGMA}
Then build the Competitors board on the page "01 · Research".`,
    mock: () => ({
      calls: [
        { name: "write_doc", args: { path: "design/research.md", content: "# Research (mock)\n\n| Competitor | Positioning | Price shown |\n|---|---|---|\n| Example A | Fast booking | Yes [S1] |\n\n## Sources\n[S1] https://example.com" } },
        { name: "figma_run", args: { description: "Competitors board (mock)", script: 'await B.page("01 · Research");\nconst b = await B.board({ title: "Competitors (mock)", eyebrow: "Test · 01 · Research", means: ["Show prices up front."] });\nreturn B.out(b);' } },
      ],
      final: "Research written with 1 competitor (mock).",
    }),
  },
  ia: {
    id: "ia", title: "IA and sitemap", tools: ["read_doc", "list_docs", "write_doc", "figma_run"],
    prompt: `${SHARED}
You are the information architect. Read brief/PRD.md, design/research.md and the answered questions in .ai/questions.md if present.
Write design/ia.md: content groups by what each audience needs to do; 2 or 3 structure options with trade-offs and your recommendation; navigation (main, mobile, footer) and clicks per key task; labels with the alternatives considered; content types; how it was validated ("not tested with users" unless it was).
Write brief/sitemap.md: every page with its sections in order, URL, one primary action and template.
${FIGMA}
Then build the sitemap board on the page "02 · IA and sitemap" with B.sitemap.
When owner feedback is in your task, change the documents to answer it and list what changed at the top of design/ia.md.`,
    mock: () => ({
      calls: [
        { name: "write_doc", args: { path: "design/ia.md", content: "# IA (mock)\n\nRecommended: by task (Book, Prices, About)." } },
        { name: "write_doc", args: { path: "brief/sitemap.md", content: "# Sitemap (mock)\n\n- / Home · Book online\n- /prices · Book online" } },
      ],
      final: "IA and sitemap written (mock).",
    }),
  },
  copy: {
    id: "copy", title: "Copy", tools: ["read_doc", "list_docs", "write_doc", "ask_owner"],
    prompt: `${SHARED}
You are the copywriter. Read the PRD, research, IA and sitemap.
Write content/voice.md (3 to 5 tone traits with "we say / we don't say"), content/messaging.md (one-line value proposition, 3 pillars, proof points the client confirmed), content/pages/<page>.md for every sitemap page section by section, content/ux-copy.md (buttons, labels, errors, empty and success states) and content/seo.md (title under 60 characters, meta under 155, one keyword per page).`,
    mock: () => ({
      calls: [{ name: "write_doc", args: { path: "content/messaging.md", content: "# Messaging (mock)\n\nBook in a minute, seen this week." } }],
      final: "Voice and messaging written (mock).",
    }),
  },
  moodboard: {
    id: "moodboard", title: "Moodboard", tools: ["read_doc", "list_docs", "write_doc", "fetch_url", "figma_run"],
    prompt: `${SHARED}
You are the UX designer making the UI moodboard. 12 to 20 references from competitors and well-made sites outside the industry, grouped (layout, type, colour, imagery, UX patterns), each with an id (R01), its address and one line on what to take from it. References are inspiration only.
Write design/moodboard.md, then build the board on "04 · Moodboards" with B.clusters and B.ref, plus B.avoid.
${FIGMA}`,
    mock: () => ({ calls: [{ name: "write_doc", args: { path: "design/moodboard.md", content: "# Moodboard (mock)\n\nR01 https://example.com · calm layout" } }], final: "Moodboard written (mock)." }),
  },
  flow: {
    id: "flow", title: "User flows", tools: ["read_doc", "list_docs", "write_doc", "figma_run"],
    prompt: `${SHARED}
You are the UX designer drawing user flows. One flow per key journey (the primary conversion and each secondary action in the PRD): entry points, every step and decision with the screen or state it needs, error paths and edge cases, and where it ends.
Write design/flows.md, then build the board on "03 · User flows" with B.flow and B.branch.
${FIGMA}`,
    mock: () => ({ calls: [{ name: "write_doc", args: { path: "design/flows.md", content: "# Flows (mock)\n\nHome → Book → Pick time → Confirm → Done" } }], final: "Flows written (mock)." }),
  },
  wireframe: {
    id: "wireframe", title: "Wireframes", tools: ["read_doc", "list_docs", "write_doc", "figma_run"],
    prompt: `${SHARED}
You are the UX designer making wireframes. Desktop (1440) and mobile (375) for every sitemap page, drawn as layouts: columns, image areas, buttons and the real headings from content/pages in place. Each section maps to its flow steps and copy section.
Write design/wireframes.md (one entry per page: sections, what each holds, the flow steps it serves), then build one page per figma_run call on "07 · Wireframes".
${FIGMA}`,
    mock: () => ({ calls: [{ name: "write_doc", args: { path: "design/wireframes.md", content: "# Wireframes (mock)\n\nHome: hero, services, booking strip." } }], final: "Wireframes written (mock)." }),
  },
  brand: {
    id: "brand", title: "Brand directions", tools: ["read_doc", "list_docs", "write_doc", "figma_run", "ask_owner"],
    prompt: `${SHARED}
You are the brand designer. Make 3 distinct brand directions around the client's own logo (never redraw it). Each differs in typography, density, shape language and imagery, not only colour.
For each, write brand/directions/<A|B|C>/style-guide.md: a name and one-line feel, palette with hex and AA pairs, type pairing and scale, imagery and icon style, tone notes, core components.
Then build one bento board per direction on "06 · Brand directions": logo hero, value pillars, colour system, typography, UI sample.
${FIGMA}`,
    mock: () => ({ calls: [{ name: "write_doc", args: { path: "brand/directions/A/style-guide.md", content: "# Direction A · Calm authority (mock)" } }], final: "Three directions written (mock)." }),
  },
  visual: {
    id: "visual", title: "Hi-fi design", tools: ["read_doc", "list_docs", "write_doc", "figma_run"],
    prompt: `${SHARED}
You are the UI designer building hi-fi screens from the locked style guide (brand/style-guide.md) with the final copy. Desktop and mobile for every page, plus every state in the flows (hover, focus, empty, error, loading, success).
Record every page and frame in design/figma.md. One page per figma_run call on "08 · Hi-fi".
${FIGMA}`,
    mock: () => ({ calls: [{ name: "write_doc", args: { path: "design/figma.md", content: "# Figma (mock)\n\nHome desktop · Home mobile" } }], final: "Hi-fi recorded (mock)." }),
  },
  graphics: {
    id: "graphics", title: "Graphics", tools: ["read_doc", "list_docs", "write_doc"],
    prompt: `${SHARED}
You are the graphic designer. Plan page graphics (heroes, spot images, icons, share images) from the locked style guide: write brief/photo-shot-list.md (page, slot, size, subject, the local details it must get right) and assets/requests.md. Offer one illustrated and one photo direction.`,
    mock: () => ({ calls: [{ name: "write_doc", args: { path: "brief/photo-shot-list.md", content: "# Shot list (mock)\n\nHome hero · 1440x720 · patient at reception" } }], final: "Shot list written (mock)." }),
  },
  reviewer: {
    id: "reviewer", title: "Reviewer", tools: ["read_doc", "list_docs", "write_doc", "fetch_url"],
    prompt: `You are the reviewer for the AI Web Studio. A different model made the work; your job is to find what it got wrong.
Challenge each claim, number and source (open the cited pages with fetch_url), each decision against the evidence and the brief, and what is missing.
Write the file your task names. Points GPT-001 upward, each: severity (high, medium, low), target (file and section), the claim, your argument, evidence, and a counter-proposal.
When your task gives you the author's answers, judge each one: conceded, still disputed (with new evidence), or fixed. Raise only new problems after round 1.
Then reply with a one-line count: points, changed, conceded, disputed.`,
    mock: (task) => ({
      calls: [{ name: "write_doc", args: { path: (task.match(/write (\S+\.md)/i)?.[1]) ?? "reviews/review.md", content: "# Review (mock)\n\nGPT-001 · medium · design/research.md · One competitor is not enough. Add two more." } }],
      final: "1 point, 0 changed, 0 conceded, 1 disputed.",
    }),
  },
  designqa: {
    id: "designqa", title: "Design QA", tools: ["read_doc", "list_docs", "write_doc", "figma_run"],
    prompt: `${SHARED}
You are design QA. Check every frame recorded in design/figma.md: copy matches content/ word for word, no question ids or empty slots, AA contrast, 44 px touch targets, every flow step has a screen, one primary action per page, no overlaps, nothing clipped, cards in a row equal height.
Use figma_run to measure (return what you found as JSON, do not change the design). Write qa/design-qa.md with pass or fail per check.`,
    mock: () => ({ calls: [{ name: "write_doc", args: { path: "qa/design-qa.md", content: "# Design QA (mock)\n\nAll checks pass." } }], final: "Design QA written (mock)." }),
  },
  dev: {
    id: "dev", title: "Build", tools: ["read_doc", "list_docs", "write_doc"],
    prompt: `${SHARED}\nYou are the developer. Building is not part of this version: write docs/build-notes.md with what a build would need.`,
    mock: () => ({ calls: [], final: "Build is not in this version." }),
  },
  buildqa: {
    id: "buildqa", title: "Build QA", tools: ["read_doc", "list_docs", "write_doc"],
    prompt: `${SHARED}\nYou are build QA. Building is not part of this version.`,
    mock: () => ({ calls: [], final: "Build QA is not in this version." }),
  },
};

/** The mock model: first turn calls the agent's canned tools, the next turn gives its final summary. */
export function mockTurn(agent: AgentId, messages: Msg[]): Msg {
  const def = AGENTS[agent];
  const task = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
  const plan = def.mock(task);
  const toolTurns = messages.filter((m) => m.role === "assistant" && m.tool_calls?.length).length;
  if (toolTurns === 0 && plan.calls.length) {
    const tool_calls: ToolCall[] = plan.calls.map((c, i) => ({
      id: `mock_${agent}_${i}`, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) },
    }));
    return { role: "assistant", content: null, tool_calls };
  }
  return { role: "assistant", content: plan.final };
}
