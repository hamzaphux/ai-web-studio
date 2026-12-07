import { db, monthStart } from "@/lib/store";
import { clerkOn, requireSession } from "@/lib/session";
import { WorkspaceMembers } from "@/components/WorkspaceMembers";

export const dynamic = "force-dynamic";

export default async function WorkspacePage() {
  const s = await requireSession();
  const store = db();
  const [spent, projects, customers] = await Promise.all([
    store.workspaceSpend(s.workspace.id, monthStart()), store.listProjects(s.workspace.id), store.listCustomers(s.workspace.id),
  ]);
  const limit = s.workspace.monthlyLimitUsd;
  const pct = limit > 0 ? Math.min(100, Math.round((spent / limit) * 100)) : 100;
  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-8">
      <h1 className="text-2xl font-semibold tracking-tight">{s.workspace.name}</h1>
      <p className="mt-1 text-sm text-ink-2">
        Your workspace: {customers.length} customer{customers.length === 1 ? "" : "s"}, {projects.length} project{projects.length === 1 ? "" : "s"}.
        Everything in it is private to its members.
      </p>
      <p className="mt-1 font-mono text-xs text-ink-3">Files: workspaces/{s.workspace.slug}/</p>

      <section className="card mt-6 p-4">
        <h2 className="text-sm font-semibold">AI spend this month</h2>
        <p className="mt-2 text-2xl font-semibold tabular-nums">
          ${spent.toFixed(2)} <span className="text-sm font-normal text-ink-3">of ${limit.toFixed(2)} monthly limit</span>
        </p>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-canvas" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Share of the monthly limit used">
          <div className={`h-full ${pct >= 90 ? "bg-bad" : pct >= 70 ? "bg-warn" : "bg-good"}`} style={{ width: `${pct}%` }} />
        </div>
        <p className="mt-2 text-xs text-ink-3">
          When the limit is reached, projects pause and carry on next month or when the limit is raised. To raise it, contact the studio owner.
        </p>
      </section>

      <section className="card mt-6 p-4 text-sm">
        <h2 className="font-semibold">Figma plugin</h2>
        <p className="mt-1 text-ink-2">
          Download it once per computer. It knows this studio&apos;s address and this workspace&apos;s key, so it only ever sees this
          workspace&apos;s projects. Unzip it, then in the Figma desktop app: Plugins → Development → Import plugin from manifest.
        </p>
        <a href="/api/figma/plugin" className="btn mt-3 inline-block">Download the plugin</a>
      </section>

      {clerkOn() && (
        <section className="mt-6">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-3">Members and invites</h2>
          <div className="mt-3"><WorkspaceMembers /></div>
        </section>
      )}
    </div>
  );
}
