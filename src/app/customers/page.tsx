import Link from "next/link";
import { db } from "@/lib/store";
import { createCustomer } from "../actions";
import { SubmitButton } from "@/components/SubmitButton";
import { requireSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function Customers({ searchParams }: PageProps<"/customers">) {
  const { error } = await searchParams;
  const s = await requireSession();
  const [customers, projects] = await Promise.all([db().listCustomers(s.workspace.id), db().listProjects(s.workspace.id)]);
  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-8">
      <h1 className="text-2xl font-semibold tracking-tight">Customers</h1>
      <p className="mt-1 text-sm text-ink-2">Each customer has its projects, and each project its own documents and files.</p>
      {typeof error === "string" && <p className="card mt-4 border-bad/30 p-3 text-sm text-bad" role="alert">{error}</p>}

      <form action={createCustomer} className="card mt-6 flex flex-wrap items-end gap-3 p-4">
        <label className="grid min-w-0 flex-1 gap-1.5">
          <span className="text-sm font-medium">New customer</span>
          <input className="input" name="name" required maxLength={80} placeholder="Crumb & Co" />
        </label>
        <SubmitButton>Add customer</SubmitButton>
      </form>

      <div className="card mt-6 divide-y divide-line">
        {customers.length === 0 && <p className="p-6 text-center text-sm text-ink-3">No customers yet.</p>}
        {customers.map((c) => {
          const theirs = projects.filter((p) => p.customerId === c.id);
          const live = theirs.filter((p) => p.status === "running" || p.status === "waiting").length;
          return (
            <Link key={c.id} href={`/customers/${c.id}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-canvas">
              <div className="min-w-0">
                <p className="truncate font-medium">{c.name}</p>
                <p className="truncate font-mono text-xs text-ink-3">customers/{c.slug}/</p>
              </div>
              <p className="text-sm text-ink-2">
                {theirs.length} project{theirs.length === 1 ? "" : "s"}{live ? ` · ${live} in progress` : ""}
              </p>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
