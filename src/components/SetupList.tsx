import type { Check } from "@/lib/setup";

export function SetupList({ checks }: { checks: Check[] }) {
  return (
    <ul className="card mt-6 divide-y divide-line">
      {checks.map((c) => (
        <li key={c.name} className="flex gap-3 p-4 text-sm">
          <span className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-xs font-bold text-white ${c.ok ? "bg-good" : "bg-bad"}`} aria-hidden>
            {c.ok ? "✓" : "!"}
          </span>
          <div className="min-w-0">
            <p className="font-medium">{c.name}<span className="sr-only">: {c.ok ? "ok" : "needs attention"}</span></p>
            <p className="break-words text-ink-2">{c.detail}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}
