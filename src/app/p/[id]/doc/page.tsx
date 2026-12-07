import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/store";
import { filePath } from "@/lib/files";
import { ownProject, requireSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function DocPage({ params, searchParams }: PageProps<"/p/[id]/doc">) {
  const { id } = await params;
  const sp = await searchParams;
  const path = typeof sp.path === "string" ? sp.path : "";
  const v = Number(sp.v) || 0;
  const store = db();
  const s = await requireSession();
  const project = await ownProject(s, id);
  const [latest, versions] = await Promise.all([path ? store.getDoc(id, path) : null, path ? store.listDocVersions(id, path) : []]);
  const doc = v && v !== latest?.version ? await store.getDocVersion(id, path, v) : latest;
  if (!doc || !latest) notFound();
  const customer = await store.getCustomer(project.customerId);
  const q = (n?: number) => `?path=${encodeURIComponent(path)}${n ? `&v=${n}` : ""}`;
  const old = doc.version !== latest.version;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-8">
      <p className="text-sm text-ink-3">
        {customer && <><Link href={`/customers/${customer.id}`} className="hover:text-ink">{customer.name}</Link> › </>}
        <Link href={`/p/${id}`} className="hover:text-ink">{project.name}</Link>
      </p>
      <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="break-all font-mono text-lg">{doc.path}</h1>
          <p className="mt-1 text-xs text-ink-3">
            Version {doc.version}{old ? ` (latest is ${latest.version})` : ""} · by {doc.author} · {new Date(doc.updatedAt).toLocaleString()}
          </p>
          {customer && <p className="mt-1 break-all font-mono text-xs text-ink-3">File: {filePath(s.workspace, customer, project, path)}</p>}
        </div>
        <a href={`/api/files/doc/${id}${q(old ? doc.version : undefined)}`} className="btn-ghost">Download .md</a>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_220px]">
        <pre className="card overflow-x-auto whitespace-pre-wrap break-words p-6 font-sans text-sm leading-relaxed">{doc.content}</pre>
        <nav aria-label="Versions" className="card h-fit p-3">
          <h2 className="px-2 pb-2 text-xs font-semibold uppercase tracking-wide text-ink-3">Versions</h2>
          <ol className="grid gap-0.5">
            {versions.map((x) => {
              const current = x.version === doc.version;
              return (
                <li key={x.version}>
                  <Link
                    href={`/p/${id}/doc${q(x.version === latest.version ? undefined : x.version)}`}
                    aria-current={current ? "page" : undefined}
                    className={`flex items-baseline justify-between gap-2 rounded-md px-2 py-1.5 text-sm ${current ? "bg-canvas font-medium" : "text-ink-2 hover:bg-canvas"}`}
                  >
                    <span>v{x.version}{x.version === latest.version ? " · latest" : ""}</span>
                    <span className="truncate text-xs text-ink-3">{x.author}</span>
                  </Link>
                </li>
              );
            })}
          </ol>
        </nav>
      </div>
    </div>
  );
}
