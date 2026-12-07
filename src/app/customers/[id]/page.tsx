import Link from "next/link";
import { db } from "@/lib/store";
import { projectSlug } from "@/lib/files";
import { renameCustomer } from "../../actions";
import { SubmitButton } from "@/components/SubmitButton";
import { StatusPill } from "@/components/StatusPill";
import { ownCustomer, requireSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function CustomerPage({ params }: PageProps<"/customers/[id]">) {
  const { id } = await params;
  const s = await requireSession();
  const customer = await ownCustomer(s, id);
  const projects = await db().listProjects(s.workspace.id, id);
  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-8">
      <Link href="/customers" className="text-sm text-ink-3 hover:text-ink">← Customers</Link>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{customer.name}</h1>
          <p className="mt-1 font-mono text-xs text-ink-3">Files: customers/{customer.slug}/</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {projects.length > 0 && <a href={`/api/files/customer/${id}`} className="btn-ghost">Download all files (.zip)</a>}
          <Link href={`/new?customer=${id}`} className="btn">New project</Link>
        </div>
      </div>

      <h2 className="mt-8 text-sm font-semibold uppercase tracking-wide text-ink-3">Projects</h2>
      <div className="mt-3 grid grid-cols-1 gap-3">
        {projects.length === 0 && <p className="card p-6 text-center text-sm text-ink-3">No projects for {customer.name} yet.</p>}
        {projects.map((p) => (
          <Link key={p.id} href={`/p/${p.id}`} className="card flex flex-wrap items-center justify-between gap-3 p-4 hover:border-ink-3">
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{p.name}</p>
              <p className="truncate text-sm text-ink-3">{p.settings.type} · {p.phase}</p>
              <p className="truncate font-mono text-xs text-ink-3">customers/{customer.slug}/{projectSlug(p)}/</p>
            </div>
            <StatusPill status={p.status} />
          </Link>
        ))}
      </div>

      <form action={renameCustomer.bind(null, id)} className="card mt-8 grid gap-3 p-4">
        <h2 className="text-sm font-semibold">Details</h2>
        <label className="grid gap-1.5">
          <span className="text-xs font-medium">Name</span>
          <input className="input" name="name" defaultValue={customer.name} required maxLength={80} />
        </label>
        <label className="grid gap-1.5">
          <span className="text-xs font-medium">Notes (optional)</span>
          <textarea className="input min-h-20" name="notes" defaultValue={customer.notes ?? ""} placeholder="Main contact, how they like updates, anything every project should know." />
        </label>
        <p className="text-xs text-ink-3">Renaming keeps the file folder (customers/{customer.slug}/), so links and downloads don&apos;t break.</p>
        <div><SubmitButton ghost>Save details</SubmitButton></div>
      </form>
    </div>
  );
}
