import { createHook, sleep } from "workflow";
import type { Msg } from "@/lib/models";
import type { AgentId, GateId } from "@/lib/types";
import { AGENTS } from "@/lib/agents";
import {
  answersText, execTool, fail, figmaJobResult, figmaWaiting, finish, log, modelTurn, openBlocking, openGate,
  projectInfo, queueFigma, setPhase, setWait, skipFigma,
} from "./steps";

/**
 * One durable run per project: the Figma-first (design only) pipeline from the studio's CLAUDE.md.
 * Agents never wait for a person. When the pipeline needs the owner (blocking questions, a gate, the budget)
 * it pauses on a hook; the app's API resumes it. Paused runs cost nothing.
 */
export async function projectWorkflow(projectId: string) {
  "use workflow";
  let waits = 0;

  /** Pause until the owner sends something to this hook. Registers the hook before telling the app about it. */
  async function pause<T>(kind: "answers" | "gate" | "budget" | "credits" | "figma", phase: string, gateId?: string, note?: string): Promise<T> {
    const token = `${kind}:${projectId}:${++waits}`;
    const hook = createHook<T>({ token });
    await hook.getConflict();
    await setWait(projectId, { kind, token, gateId, note }, phase);
    return await hook;
  }

  async function runAgent(agent: AgentId, task: string): Promise<string> {
    const messages: Msg[] = [
      { role: "system", content: AGENTS[agent].prompt },
      { role: "user", content: task },
    ];
    await log(projectId, agent, `${AGENTS[agent].title} started`);
    for (let turn = 0; turn < 30; turn++) {
      const r = await modelTurn(projectId, agent, messages);
      if (r.kind === "budget") {
        await pause<{ ok: true }>("budget", `Budget reached ($${r.spent.toFixed(2)} of $${r.budget.toFixed(2)}). Raise it to continue.`);
        await setPhase(projectId, AGENTS[agent].title);
        turn--;
        continue;
      }
      if (r.kind === "credits") {
        await pause<{ ok: true }>("credits", "Out of OpenRouter credits. Top up, then continue.", undefined, r.note);
        await setPhase(projectId, AGENTS[agent].title);
        turn--;
        continue;
      }
      messages.push(r.message);
      if (!r.message.tool_calls?.length) {
        await log(projectId, agent, r.message.content?.slice(0, 600) || `${AGENTS[agent].title} finished`);
        return r.message.content ?? "";
      }
      for (const call of r.message.tool_calls) {
        let out: string;
        if (call.function.name === "figma_run") {
          const q = await queueFigma(projectId, agent, call.function.arguments);
          if ("error" in q) out = q.error;
          else if (!q.live) {
            out = "Queued. The owner's Figma plugin isn't open, so this board will be built when they open it, before the next gate. Carry on and don't send it again.";
          } else {
            // The plugin posts the result to /api/figma/result, which resumes this hook.
            const hook = createHook<{ done: true }>({ token: `figma:${q.jobId}` });
            await Promise.race([hook, sleep("10m")]);
            out = await figmaJobResult(q.jobId, projectId);
          }
        } else {
          out = await execTool(projectId, agent, call.function.name, call.function.arguments);
        }
        messages.push({ role: "tool", tool_call_id: call.id, content: out });
      }
    }
    await log(projectId, agent, `${AGENTS[agent].title} stopped after 30 turns`);
    return "Stopped after 30 turns.";
  }

  async function waitForAnswers() {
    while ((await openBlocking(projectId)) > 0) {
      await pause<{ ok: true }>("answers", "Waiting for your answers");
    }
  }

  /** A challenge round: the reviewer (another vendor's model) argues, the author answers, the reviewer closes. */
  async function review(nn: string, name: string, author: AgentId, docs: string[]) {
    const dir = `reviews/${nn}-${name}`;
    await setPhase(projectId, `Review: ${name}`);
    await runAgent("reviewer", `Round 1. Review ${docs.join(", ")}. The brief is brief/intake.md and brief/PRD.md. Write ${dir}/round-1.md.`);
    await runAgent(author, `The reviewer challenged your work in ${dir}/round-1.md. Answer every point: accept (change the document and say what changed), partly accept, or rebut with evidence. Write your answers to ${dir}/round-1-answers.md.`);
    await runAgent("reviewer", `Round 2. Read ${dir}/round-1.md and the author's answers in ${dir}/round-1-answers.md, check the documents again, and write ${dir}/debate.md: every point with its outcome (changed, conceded, disputed) and one count line at the top.`);
  }

  /**
   * Before the owner reviews anything, every board must be in Figma. If some are waiting, pause and ask the
   * owner to open the plugin; the plugin's last result resumes the run, or the owner continues without them.
   */
  async function figmaCheckpoint(before: string) {
    for (let n = await figmaWaiting(projectId); n > 0; n = await figmaWaiting(projectId)) {
      const r = await pause<{ skip?: boolean }>("figma", `${n} Figma board${n === 1 ? " is" : "s are"} waiting to be built before ${before}`, undefined, String(n));
      if (r.skip) { await skipFigma(projectId); return; }
    }
  }

  /** Gate post, then wait for the owner. Changes go back to the reviser and the gate is posted again. */
  async function gate(id: GateId, n: number, label: string, reviser: AgentId): Promise<string> {
    for (let round = 1; ; round++) {
      await figmaCheckpoint(`Gate ${n}`);
      await setPhase(projectId, `Preparing Gate ${n}: ${label}`);
      await runAgent("orchestrator", `Write the Gate ${n} post (${label}) to brief/gate${n}-post.md. Round ${round}. Summarise what is ready, what the owner decides now, open questions, and the review counts from reviews/*/debate.md.`);
      const gateId = await openGate(projectId, id, n, round);
      const reply = await pause<{ approved: boolean; reply: string }>("gate", `Gate ${n}: ${label} is waiting for your approval`, gateId);
      if (reply.approved) {
        await log(projectId, "system", `Gate ${n} approved${reply.reply ? `: ${reply.reply}` : ""}`);
        return reply.reply;
      }
      await setPhase(projectId, `Changes requested at Gate ${n}`);
      await runAgent(reviser, `The owner asked for changes at Gate ${n} (${label}): "${reply.reply}". Change the documents and the Figma boards to answer it. List what changed at the top of the main document.`);
    }
  }

  try {
    const info = await projectInfo(projectId);
    const every = info.settings.reviewDepth === "every_deliverable";

    // Stage 1: intake and discovery, to Gate 1.
    await setPhase(projectId, "Intake and PRD");
    await runAgent("intake", "Start the project. Read brief/intake.md, write the PRD and backlog, and ask the first questions.");
    await waitForAnswers();
    const answers1 = await answersText(projectId);
    await setPhase(projectId, "Research");
    await runAgent("research", `Research the market for this project. Owner answers so far:\n${answers1}`);
    if (every) await review("01", "research", "research", ["design/research.md"]);
    await setPhase(projectId, "IA and sitemap");
    await runAgent("ia", `Write the IA and sitemap. Owner answers so far:\n${answers1}`);
    await review(every ? "02" : "01", "brief-ia", "ia", ["brief/PRD.md", "design/ia.md", "brief/sitemap.md"]);
    await gate("brief", 1, "Brief, IA and sitemap", "ia");

    // Stage 2: copy alongside UX (moodboard, flows, wireframes).
    await setPhase(projectId, "Copy and UX");
    const answers2 = await answersText(projectId);
    await Promise.all([
      runAgent("copy", `Write all copy. Owner answers:\n${answers2}`),
      (async () => {
        await runAgent("moodboard", "Make the UI moodboard.");
        await runAgent("flow", "Draw the user flows.");
        await runAgent("wireframe", "Make the wireframes. Use the copy in content/ where it exists; otherwise the section headings from the sitemap.");
      })(),
    ]);
    await waitForAnswers();
    if (every) await review("03", "content-ux", "copy", ["content/messaging.md", "content/pages", "design/flows.md", "design/wireframes.md"]);

    // Stage 3: brand directions, to Gate 2, then lock the chosen one.
    await setPhase(projectId, "Brand directions");
    await runAgent("brand", "Make the three brand directions.");
    if (every) await review("04", "brand", "brand", ["brand/directions/A/style-guide.md", "brand/directions/B/style-guide.md", "brand/directions/C/style-guide.md"]);
    const chosen = await gate("brand", 2, "Brand direction", "brand");
    await runAgent("brand", `The owner approved the brand direction: "${chosen}". Lock it: write brand/style-guide.md and brand/tokens.json from that direction (or the mix the owner asked for).`);

    // Stage 4: hi-fi with page graphics, design QA, to Gate 3, then the handover.
    await setPhase(projectId, "Hi-fi design and graphics");
    await Promise.all([
      runAgent("visual", "Build the hi-fi screens."),
      runAgent("graphics", "Plan the page graphics and photos."),
    ]);
    await setPhase(projectId, "Design QA");
    await runAgent("designqa", "Run design QA on every frame.");
    await review(every ? "05" : "02", "design", "visual", ["design/figma.md", "qa/design-qa.md"]);
    await gate("design", 3, "Design", "visual");
    await figmaCheckpoint("the design handover");
    await setPhase(projectId, "Design handover");
    await runAgent("orchestrator", "Write the design handover to docs/design-handover.md: every page and frame in design/figma.md, the design system, the final copy, the flows, open questions, and build notes.");
    if (info.settings.scope !== "design_only") await log(projectId, "system", "Build and launch are not in this version yet. The design handover is the end point.");
    await finish(projectId);
  } catch (e) {
    await fail(projectId, (e as Error).message ?? String(e));
    throw e;
  }
}
