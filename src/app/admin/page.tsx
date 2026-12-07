import { db, DEFAULT_WORKSPACE, monthStart } from "@/lib/store";
import { requirePlatformAdmin } from "@/lib/session";
import { claimDefaultWorkspace, setWorkspaceLimit } from "../actions";
import { SubmitButton } from "@/components/SubmitButton";

export const dynamic = "force-dynamic";

/** Platform owner only: every workspace, its AI spend this month and its limit. */
export default async function Admin() {
  const s = await requirePlatformAdmin();
  const store = db();
  const workspaces = await store.listWorkspaces();
  const rows = await Promise.all(workspaces.map(async (w) => ({
    w, spent: await store.workspaceSpend(w.id, monthStart()), projects: (await store.listProjects(w.id)).length,
  })));
  const legacy = rows.find((r) => r.w.id === DEFAULT_WORKSPACE.id && r.projects > 0);
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-8">
      <h1 className="text-2xl font-semibold tracking-tight">Admin</h1>
      <p className="mt-1 text-sm text-ink-2">Every workspace on the platform. Only platform admins see this page.</p>

      {legacy && s.workspace.id !== DEFAULT_WORKSPACE.id && (
        <form action={claimDefaultWorkspace} className="card mt-6 grid gap-2 border-warn/40 p-4">
          <p className="text-sm font-medium">{legacy.projects} project{legacy.projects === 1 ? "" : "s"} from before accounts are in &ldquo;{DEFAULT_WORKSPACE.name}&rdquo;.</p>
          <p className="text-sm text-ink-2">Move them, with their customers and model choices, into the workspace you&apos;re in now: {s.workspace.name}.</p>
          <div><SubmitButton>Move them to {s.workspace.name}</SubmitButton></div>
        </form>
      )}

      <div className="card mt-6 overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-3">
              <th className="px-4 py-2 font-semibold">Workspace</th>
              <th className="px-4 py-2 font-semibold">Projects</th>
              <th className="px-4 py-2 font-semibold">Spent this month</th>
              <th className="px-4 py-2 font-semibold">Monthly limit</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map(({ w, spent, projects }) => (
              <tr key={w.id}>
                <td className="px-4 py-3"><p className="font-medium">{w.name}</p><p className="font-mono text-xs text-ink-3">{w.slug}</p></td>
                <td className="px-4 py-3 tabular-nums">{projects}</td>
                <td className={`px-4 py-3 tabular-nums ${spent >= w.monthlyLimitUsd ? "text-bad" : ""}`}>${spent.toFixed(2)}</td>
                <td className="px-4 py-3">
                  <form action={setWorkspaceLimit.bind(null, w.id)} className="flex items-center gap-2">
                    <label className="sr-only" htmlFor={`limit-${w.id}`}>Monthly limit for {w.name} in USD</label>
                    <input id={`limit-${w.id}`} name="limit" type="number" min={0} step={1} defaultValue={w.monthlyLimitUsd} className="input w-24 py-1.5 text-sm" />
                    <SubmitButton ghost>Save</SubmitButton>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-ink-3">New workspaces start with ${Number(process.env.DEFAULT_WORKSPACE_LIMIT_USD) || 25} a month (DEFAULT_WORKSPACE_LIMIT_USD). Raising a limit lets paused projects carry on.</p>
    </div>
  );
}
