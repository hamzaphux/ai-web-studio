import Link from "next/link";
import { db } from "@/lib/store";
import { AGENTS } from "@/lib/agents";
import { binding, usingMock } from "@/lib/models";
import { figmaConnected } from "@/lib/figma";
import type { AgentId, ChangeRequest, Gate, Project, Question } from "@/lib/types";
import { answerQuestions, continueAfterCredits, continueAfterLimit, continueWithoutFigma, decideGate, markProjectDone, moveProject, raiseBudget, reopenProject, requestChange, stopProject } from "../../actions";
import { filePath } from "@/lib/files";
import { ownProject, requireSession } from "@/lib/session";
import { StatusPill } from "@/components/StatusPill";
import { SubmitButton } from "@/components/SubmitButton";
import { AutoRefresh } from "@/components/AutoRefresh";
import { CopyCode } from "@/components/CopyCode";

export const dynamic = "force-dynamic";

export default async function ProjectPage({ params }: PageProps<"/p/[id]">) {
  const { id } = await params;
  const store = db();
  const s = await requireSession();
  const project = await ownProject(s, id);
  const [questions, gates, docs, events, usage, jobs, team, customers, changes] = await Promise.all([
    store.listQuestions(id), store.listGates(id), store.listDocs(id), store.listEvents(id, 80), store.listUsage(id), store.listFigmaJobs(id),
    store.getTeamSettings(s.workspace.id), store.listCustomers(s.workspace.id), store.listChangeRequests(id),
  ]);
  const customer = customers.find((c) => c.id === project.customerId);
  const spent = usage.reduce((s, u) => s + u.costUsd, 0);
  const open = questions.filter((q) => q.status === "open").sort((a, b) => Number(b.blocking) - Number(a.blocking));
  const gate = project.wait?.kind === "gate" ? gates.find((g) => g.id === project.wait?.gateId) : undefined;
  const figmaLive = figmaConnected(project);
  const byAgent = Object.entries(
    usage.reduce<Record<string, { cost: number; calls: number; model: string }>>((m, u) => {
      const r = (m[u.agent] ??= { cost: 0, calls: 0, model: u.model });
      r.cost += u.costUsd; r.calls += 1; r.model = u.model;
      return m;
    }, {}),
  );
  const active = project.status === "running" || project.status === "waiting";
  const changeWorking = changes.some((c) => c.status === "working");

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-8">
      <AutoRefresh active={active || changeWorking} />
      <p className="text-sm text-ink-3">
        <Link href="/" className="hover:text-ink">Projects</Link>
        {customer && <> › <Link href={`/customers/${customer.id}`} className="hover:text-ink">{customer.name}</Link></>}
      </p>
      <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{project.name}</h1>
          <p className="mt-1 text-sm text-ink-2">{project.settings.type} · {project.phase}</p>
        </div>
        <div className="flex items-center gap-3">
          <StatusPill status={project.status} />
          {active && (
            <form action={stopProject.bind(null, id)}><SubmitButton ghost>Stop</SubmitButton></form>
          )}
          {project.status === "delivered" && (
            <form action={markProjectDone.bind(null, id)}><SubmitButton ghost>Mark as done</SubmitButton></form>
          )}
          {["done", "stopped", "failed"].includes(project.status) && (
            <form action={reopenProject.bind(null, id)}><SubmitButton ghost>Reopen</SubmitButton></form>
          )}
        </div>
      </div>
      {project.error && <p className="card mt-4 bg-bad-bg p-4 text-sm text-bad">{project.error}</p>}

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid min-w-0 grid-cols-1 content-start gap-6">
          <section>
            <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-3">Waiting on you</h2>
            <div className="mt-3 grid gap-3">
              {gate && <GateCard project={project} gate={gate} />}
              {project.wait?.kind === "budget" && <BudgetCard project={project} spent={spent} />}
              {project.wait?.kind === "credits" && <CreditsCard project={project} />}
              {project.wait?.kind === "limit" && <LimitCard project={project} />}
              {project.wait?.kind === "figma" && <FigmaWaitCard project={project} waiting={jobs.filter((j) => j.status === "queued" || j.status === "running").length} live={figmaLive} />}
              {open.length > 0 && <QuestionsCard projectId={id} questions={open} />}
              {!gate && !["budget", "credits", "figma", "limit"].includes(project.wait?.kind ?? "") && open.length === 0 && (
                <p className="card p-4 text-sm text-ink-3">
                  {project.status === "running" || changeWorking ? "Nothing right now. The agents are working."
                    : project.status === "delivered" ? "Nothing. The handover is ready; send a change or update below whenever the client asks."
                    : project.status === "done" ? "Nothing. Marked as done; a new change or update below reopens it."
                    : "Nothing."}
                </p>
              )}
            </div>
          </section>

          <ChangesSection project={project} changes={changes} docPaths={new Set(docs.map((d) => d.path))} />

          <section>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-3">Documents</h2>
              {docs.length > 0 && <a href={`/api/files/project/${id}`} className="text-xs text-ink-3 underline hover:text-ink">Download all (.zip)</a>}
            </div>
            {customer && <p className="mt-1 break-all font-mono text-xs text-ink-3">Files: {filePath(s.workspace, customer, project, "")}</p>}
            <div className="card mt-3 divide-y divide-line">
              {docs.length === 0 && <p className="p-4 text-sm text-ink-3">None yet.</p>}
              {docs.map((d) => (
                <Link key={d.path} href={`/p/${id}/doc?path=${encodeURIComponent(d.path)}`} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm hover:bg-canvas">
                  <span className="truncate font-mono text-[13px]">{d.path}</span>
                  <span className="shrink-0 text-xs text-ink-3">v{d.version} · {d.author}</span>
                </Link>
              ))}
            </div>
          </section>

          <section>
            <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-3">Activity</h2>
            <ol className="card mt-3 divide-y divide-line">
              {events.map((e) => (
                <li key={e.id} className="flex gap-3 px-4 py-2 text-sm">
                  <time className="w-14 shrink-0 tabular-nums text-ink-3">{new Date(e.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>
                  <span className="w-24 shrink-0 truncate text-ink-3">{e.agent in AGENTS ? AGENTS[e.agent as AgentId].title : e.agent}</span>
                  <span className={`min-w-0 break-words ${e.kind === "error" ? "text-bad" : ""}`}>{e.text}</span>
                </li>
              ))}
            </ol>
          </section>
        </div>

        <aside className="grid content-start gap-6">
          <section className="card p-4">
            <h2 className="text-sm font-semibold">Spend</h2>
            <p className="mt-2 text-2xl font-semibold tabular-nums">${spent.toFixed(2)} <span className="text-sm font-normal text-ink-3">of ${project.budgetUsd}</span></p>
            {usingMock() && <p className="mt-1 text-xs text-warn">Test mode: canned answers, no charge.</p>}
            <table className="mt-3 w-full text-xs">
              <tbody>
                {byAgent.map(([agent, r]) => (
                  <tr key={agent} className="border-t border-line">
                    <td className="py-1.5 pr-2">{AGENTS[agent as AgentId]?.title ?? agent}<div className="text-ink-3">{usingMock() ? binding(agent as AgentId, team.models[agent as AgentId], project.settings.models?.[agent as AgentId]).model : r.model}</div></td>
                    <td className="py-1.5 text-right tabular-nums">{r.calls} calls<div>${r.cost.toFixed(3)}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="card p-4">
            <h2 className="flex items-center justify-between text-sm font-semibold">
              Figma
              <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${figmaLive ? "bg-good-bg text-good" : "bg-canvas text-ink-3"}`}>{figmaLive ? "Plugin connected" : "Plugin not open"}</span>
            </h2>
            <p className="mt-2 text-xs text-ink-2">
              Agents build boards in this project&apos;s Figma file through the AI Web Studio plugin. Open the file and run
              the plugin (Plugins → Development → AI Web Studio). The first time, pick this project in it; after that the file
              connects by itself. Boards made while the plugin is closed wait, and you&apos;re asked to open it before each gate.
            </p>
            <p className="mt-2 text-xs">
              {project.figmaFileKey ? (
                <a href={project.settings.figmaLink ?? `https://www.figma.com/design/${project.figmaFileKey}`} target="_blank" rel="noreferrer" className="underline">Open the linked Figma file</a>
              ) : (
                <span className="text-ink-3">No Figma file linked yet.</span>
              )}
              <span className="text-ink-3"> · </span>
              <a href="/api/figma/plugin" className="underline">Download the plugin</a>
              <span className="text-ink-3"> (once per computer)</span>
            </p>
            <details className="mt-2 text-xs text-ink-3">
              <summary className="cursor-pointer">Older plugin? Connect with a code</summary>
              <CopyCode value={project.figmaToken} />
            </details>
            <p className="mt-3 text-xs text-ink-3">{jobs.filter((j) => j.status === "done").length} boards built · {jobs.filter((j) => j.status === "queued" || j.status === "running").length} waiting · {jobs.filter((j) => j.status === "failed").length} failed{jobs.some((j) => j.status === "skipped") ? ` · ${jobs.filter((j) => j.status === "skipped").length} skipped` : ""}</p>
          </section>

          <section className="card p-4 text-xs text-ink-2">
            <h2 className="text-sm font-semibold text-ink">Settings</h2>
            <p className="mt-2">Reviews: {project.settings.reviewDepth === "every_deliverable" ? "every deliverable" : "before each gate"}</p>
            <p>Photos: {project.settings.photos}</p>
            <p>Scope: design only</p>
            <form action={moveProject.bind(null, id)} className="mt-3 grid gap-1.5">
              <label htmlFor="move-customer" className="font-medium text-ink">Customer</label>
              <div className="flex gap-2">
                <select id="move-customer" name="customerId" defaultValue={project.customerId} className="input min-w-0 flex-1 py-1.5 text-xs">
                  {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                <SubmitButton ghost>Move</SubmitButton>
              </div>
            </form>
            <p>
              Models: {project.settings.models && Object.keys(project.settings.models).length
                ? Object.entries(project.settings.models).map(([a, c]) => `${AGENTS[a as AgentId]?.title ?? a}: ${c?.model}`).join(" · ")
                : <>the team&apos;s (<Link href="/models" className="underline">Models</Link>)</>}
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}

function GateCard({ project, gate }: { project: Project; gate: Gate }) {
  return (
    <form action={decideGate.bind(null, project.id)} className="card grid gap-3 border-warn/40 p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-warn">Approval · {gate.gate} gate{gate.round > 1 ? ` · round ${gate.round}` : ""}</p>
      <div className="whitespace-pre-wrap text-sm leading-relaxed">{gate.summary}</div>
      <textarea className="input min-h-20" name="reply" placeholder="Your note. Required when you ask for changes; for the brand gate, say which direction." />
      <div className="flex flex-wrap gap-2">
        <SubmitButton name="decision" value="approve">Approve</SubmitButton>
        <SubmitButton ghost name="decision" value="changes">Ask for changes</SubmitButton>
      </div>
    </form>
  );
}

function BudgetCard({ project, spent }: { project: Project; spent: number }) {
  return (
    <form action={raiseBudget.bind(null, project.id)} className="card grid gap-3 p-4">
      <p className="text-sm font-medium">The project reached its budget: ${spent.toFixed(2)} of ${project.budgetUsd}.</p>
      <div className="flex gap-2">
        <input className="input w-32" type="number" name="budget" min={1} max={2000} defaultValue={Math.ceil(project.budgetUsd * 2)} aria-label="New budget in USD" />
        <SubmitButton>Raise budget and continue</SubmitButton>
      </div>
    </form>
  );
}

const AREAS: [AgentId | "auto", string][] = [
  ["auto", "Let the studio decide"], ["intake", "Brief and PRD"], ["research", "Research"], ["ia", "IA and sitemap"],
  ["copy", "Copy"], ["moodboard", "Moodboard"], ["flow", "User flows"], ["wireframe", "Wireframes"],
  ["brand", "Brand"], ["visual", "Hi-fi design"], ["graphics", "Graphics and photos"],
];
const CR_STATUS: Record<ChangeRequest["status"], string> = {
  open: "Waiting", working: "In progress", review: "Waiting for your approval", done: "Done",
};

/**
 * Changes (revise what was delivered) and updates (add something new), at any stage. A project is never closed
 * for them: during the pipeline they're done before the next gate; after delivery straight away, then posted.
 */
function ChangesSection({ project, changes, docPaths }: { project: Project; changes: ChangeRequest[]; docPaths: Set<string> }) {
  const midPipeline = project.status === "running" || project.status === "waiting";
  const when = midPipeline
    ? "The studio does it before the next gate, and that gate shows it to you."
    : project.status === "delivered"
      ? "The studio starts on it now and posts it for your approval."
      : "This reopens the project: the studio does it, then posts it for your approval.";
  return (
    <section>
      <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-3">Changes and updates</h2>
      <form action={requestChange.bind(null, project.id)} className="card mt-3 grid gap-3 p-4">
        <fieldset className="flex flex-wrap gap-4 text-sm">
          <legend className="sr-only">Kind of request</legend>
          <label className="flex items-center gap-2"><input type="radio" name="kind" value="change" defaultChecked /> Change something delivered</label>
          <label className="flex items-center gap-2"><input type="radio" name="kind" value="update" /> Update: add something new</label>
        </fieldset>
        <label className="grid gap-1.5">
          <span className="text-xs font-medium">What does the client want?</span>
          <textarea name="text" required minLength={5} className="input min-h-24" placeholder="e.g. Make the pricing section easier to scan, or: add an FAQ page" />
        </label>
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid min-w-0 flex-1 gap-1.5">
            <span className="text-xs font-medium">Area</span>
            <select name="area" defaultValue="auto" className="input">
              {AREAS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </select>
          </label>
          <SubmitButton>Send request</SubmitButton>
        </div>
        <p className="text-xs text-ink-3">{when}</p>
      </form>
      {changes.length > 0 && (
        <ol className="card mt-3 divide-y divide-line">
          {[...changes].reverse().map((c) => (
            <li key={c.id} className="grid gap-1 px-4 py-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{c.ref} · {c.kind === "update" ? "Update" : "Change"}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs ${c.status === "done" ? "bg-good-bg text-good" : c.status === "review" ? "bg-warn-bg text-warn" : "bg-canvas text-ink-2"}`}>{CR_STATUS[c.status]}</span>
              </div>
              <p className="break-words text-ink-2">{c.text}</p>
              <p className="text-xs text-ink-3">
                {new Date(c.createdAt).toLocaleDateString()}{c.agent ? ` · ${AGENTS[c.agent]?.title ?? c.agent}` : ""}
                {docPaths.has(`changes/${c.ref}.md`) && <> · <Link href={`/p/${project.id}/doc?path=${encodeURIComponent(`changes/${c.ref}.md`)}`} className="underline">what changed</Link></>}
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function LimitCard({ project }: { project: Project }) {
  return (
    <form action={continueAfterLimit.bind(null, project.id)} className="card grid gap-3 p-4">
      <p className="text-sm font-medium">This workspace reached its monthly AI limit ({project.wait?.note}), so the agents paused. Nothing is lost.</p>
      <p className="text-sm text-ink-2">It carries on when the limit is raised (the project continues by itself) or next month. You can also check again.</p>
      <div><SubmitButton ghost>Check again</SubmitButton></div>
    </form>
  );
}

function CreditsCard({ project }: { project: Project }) {
  return (
    <form action={continueAfterCredits.bind(null, project.id)} className="card grid gap-3 p-4">
      <p className="text-sm font-medium">The OpenRouter account is out of credits, so the agents paused. Nothing is lost.</p>
      <p className="text-sm text-ink-2">Add credits at openrouter.ai/settings/credits, or raise the key&apos;s limit, then continue.</p>
      {project.wait?.note && <p className="break-words text-xs text-ink-3">{project.wait.note}</p>}
      <div><SubmitButton>I topped up, continue</SubmitButton></div>
    </form>
  );
}

function FigmaWaitCard({ project, waiting, live }: { project: Project; waiting: number; live: boolean }) {
  const file = project.settings.figmaLink ?? (project.figmaFileKey ? `https://www.figma.com/design/${project.figmaFileKey}` : null);
  return (
    <form action={continueWithoutFigma.bind(null, project.id)} className="card grid gap-3 p-4">
      <p className="text-sm font-medium">
        {waiting} Figma board{waiting === 1 ? " is" : "s are"} waiting to be built before you review.
      </p>
      <p className="text-sm text-ink-2">
        {live
          ? "The plugin is open and building them. The project carries on by itself when they're done."
          : <>Open {file ? <a href={file} target="_blank" rel="noreferrer" className="underline">the project&apos;s Figma file</a> : "the project's Figma file"} and run the AI Web Studio plugin. The boards build within a minute, and the project carries on by itself.</>}
      </p>
      <div><SubmitButton ghost>Continue without them</SubmitButton></div>
    </form>
  );
}

function QuestionsCard({ projectId, questions }: { projectId: string; questions: Question[] }) {
  return (
    <form action={answerQuestions.bind(null, projectId)} className="card grid gap-5 p-4">
      {questions.map((q) => (
        <fieldset key={q.id} className="grid gap-2">
          <legend className="text-sm font-medium">
            <span className="text-ink-3">{q.qid} · </span>{q.text}
            {q.blocking && <span className="ml-2 rounded-full bg-warn-bg px-2 py-0.5 text-[11px] font-medium text-warn">Blocks the work</span>}
          </legend>
          {q.why && <p className="text-xs text-ink-3">{q.why}</p>}
          {q.options.map((o, i) => (
            <label key={i} className="flex cursor-pointer items-start gap-2 rounded-lg border border-line p-2 text-sm has-[:checked]:border-ink">
              <input type="radio" name={`q:${q.id}`} value={i} defaultChecked={i === q.recommended} className="mt-1" />
              <span>{o.label}{i === q.recommended && <span className="text-ink-3"> (recommended)</span>}{o.detail && <span className="block text-xs text-ink-3">{o.detail}</span>}</span>
            </label>
          ))}
          <input className="input" name={`own:${q.id}`} placeholder="Or write your own answer" />
        </fieldset>
      ))}
      <div><SubmitButton>Send answers</SubmitButton></div>
    </form>
  );
}
