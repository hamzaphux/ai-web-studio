import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { db } from "@/lib/store";
import { StatusPill } from "@/components/StatusPill";
import { SetupList } from "@/components/SetupList";
import { setupChecks } from "@/lib/setup";
import { requireSession } from "@/lib/session";
import type { Customer, Project } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function Home() {
  let projects: Project[], customers: Customer[];
  try {
    const s = await requireSession();
    [projects, customers] = await Promise.all([db().listProjects(s.workspace.id), db().listCustomers(s.workspace.id)]);
  } catch (e) {
    unstable_rethrow(e); // let "go and sign in" redirects through
    // Don't show a blank server error: say what is missing.
    const checks = await setupChecks();
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-8">
        <h1 className="text-2xl font-semibold tracking-tight">Almost there</h1>
        <p className="mt-1 text-sm text-ink-2">The app is running, but something it needs isn&apos;t connected yet.</p>
        <SetupList checks={checks} />
      </div>
    );
  }
  // Customers with the most recent project first; customers with no projects are on the Customers page.
  const groups = customers
    .map((c) => ({ customer: c, projects: projects.filter((p) => p.customerId === c.id) }))
    .filter((g) => g.projects.length)
    .sort((a, b) => b.projects[0].createdAt.localeCompare(a.projects[0].createdAt));

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Projects</h1>
          <p className="mt-1 text-sm text-ink-2">Grouped by customer. Each project runs as a chain of agents; you answer questions and approve gates here.</p>
        </div>
        <Link href="/new" className="btn">New project</Link>
      </div>
      {groups.length === 0 && <p className="card mt-6 p-8 text-center text-sm text-ink-3">No projects yet.</p>}
      <div className="mt-6 grid grid-cols-1 gap-8">
        {groups.map(({ customer, projects }) => (
          <section key={customer.id}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <Link href={`/customers/${customer.id}`} className="text-sm font-semibold hover:underline">{customer.name}</Link>
              <Link href={`/new?customer=${customer.id}`} className="text-xs text-ink-3 hover:text-ink">+ New project for {customer.name}</Link>
            </div>
            <div className="mt-2 grid grid-cols-1 gap-3">
              {projects.map((p) => (
                <Link key={p.id} href={`/p/${p.id}`} className="card flex flex-wrap items-center justify-between gap-3 p-4 hover:border-ink-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{p.name}</p>
                    <p className="truncate text-sm text-ink-3">{p.settings.type} · {p.phase}</p>
                  </div>
                  <StatusPill status={p.status} />
                </Link>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
