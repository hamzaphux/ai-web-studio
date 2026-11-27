import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/store";

export const dynamic = "force-dynamic";

export default async function DocPage({ params, searchParams }: PageProps<"/p/[id]/doc">) {
  const { id } = await params;
  const sp = await searchParams;
  const path = typeof sp.path === "string" ? sp.path : "";
  const doc = path ? await db().getDoc(id, path) : null;
  if (!doc) notFound();
  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-8">
      <Link href={`/p/${id}`} className="text-sm text-ink-3 hover:text-ink">← Project</Link>
      <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="font-mono text-lg">{doc.path}</h1>
        <p className="text-xs text-ink-3">Version {doc.version} · by {doc.author} · {new Date(doc.updatedAt).toLocaleString()}</p>
      </div>
      <pre className="card mt-4 overflow-x-auto whitespace-pre-wrap break-words p-6 font-sans text-sm leading-relaxed">{doc.content}</pre>
    </div>
  );
}
