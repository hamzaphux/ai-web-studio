"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { price, type CatalogModel, type Recommendation } from "@/lib/model-catalog";

// One request per page, shared by every picker on it.
let catalogRequest: Promise<CatalogModel[]> | null = null;
function loadCatalog() {
  catalogRequest ??= fetch("/api/models")
    .then((r) => (r.ok ? r.json() : { models: [] }))
    .then((b: { models?: CatalogModel[] }) => b.models ?? [])
    .catch(() => []);
  return catalogRequest;
}

const vendor = (id: string) => id.replace(/^~/, "").split("/")[0];
const fmt = (n: number) => (n === 0 ? "0" : n >= 10 ? n.toFixed(0) : n >= 1 ? String(Number(n.toFixed(2))) : String(Number(n.toFixed(3))));

type Row =
  | { kind: "fallback"; id: ""; name: string }
  | { kind: "rec"; id: string; name: string; model?: CatalogModel; rec: Recommendation }
  | { kind: "model"; id: string; name: string; model: CatalogModel; rec?: Recommendation };

/**
 * A dropdown of OpenRouter's live model list, searchable by name or id, with prices. The task's recommended
 * models come first, each with the reason. Empty means "use the fallback" (the built-in model on the Models
 * page, the team's choice on a new project).
 */
export function ModelPicker({ name, label, initial, fallback, fallbackLabel, recommended = [] }: {
  name: string; label: string; initial?: string; fallback: string; fallbackLabel: string; recommended?: Recommendation[];
}) {
  const [value, setValue] = useState(initial ?? "");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [catalog, setCatalog] = useState<CatalogModel[] | null>(null);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const listId = useId();

  useEffect(() => { loadCatalog().then(setCatalog); }, []);
  useEffect(() => {
    if (!open) return;
    search.current?.focus();
    const close = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const byId = useMemo(() => new Map((catalog ?? []).map((m) => [m.id, m])), [catalog]);
  const recFor = useMemo(() => new Map(recommended.map((r) => [r.model, r])), [recommended]);
  const rows = useMemo<Row[]>(() => {
    const q = query.trim().toLowerCase();
    const hit = (id: string, n: string) => !q || id.toLowerCase().includes(q) || n.toLowerCase().includes(q);
    const recs: Row[] = recommended
      .filter((r) => !catalog?.length || byId.has(r.model)) // hide a pick OpenRouter no longer lists
      .map((r) => ({ kind: "rec" as const, id: r.model, name: byId.get(r.model)?.name ?? r.model, model: byId.get(r.model), rec: r }))
      .filter((r) => hit(r.id, r.name));
    const models: Row[] = (catalog ?? [])
      .filter((m) => hit(m.id, m.name))
      .map((m) => ({ kind: "model" as const, id: m.id, name: m.name, model: m, rec: recFor.get(m.id) }));
    return [{ kind: "fallback", id: "", name: `${fallbackLabel}: ${fallback}` }, ...recs, ...models];
  }, [catalog, query, fallback, fallbackLabel, recommended, byId, recFor]);

  const effective = value || fallback;
  const pick = (id: string) => { setValue(id); setOpen(false); setQuery(""); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, rows.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); if (rows[active]) pick(rows[active].id); }
    else if (e.key === "Escape") { e.preventDefault(); setOpen(false); }
  };
  useEffect(() => {
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, listId]);

  const chosenRec = recFor.get(effective);
  return (
    <div ref={root} className="relative min-w-0">
      <input type="hidden" name={name} value={value} />
      <button
        type="button" aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${effective}`}
        onClick={() => { setOpen((o) => !o); setActive(0); }}
        className="input flex w-full items-center justify-between gap-2 text-left"
      >
        <span className="min-w-0 truncate">
          <span className={value ? "" : "text-ink-3"}>{byId.get(effective)?.name ?? effective}</span>
          <span className="ml-2 font-mono text-xs text-ink-3">{effective}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {chosenRec && <Badge rec={chosenRec} />}
          <span aria-hidden className="text-ink-3">▾</span>
        </span>
      </button>
      <p className="mt-1 text-xs text-ink-3">
        {value ? "Chosen" : fallbackLabel}
        {byId.get(effective) ? ` · ${price(byId.get(effective))}` : catalog?.length ? " · not in OpenRouter's list" : ""}
      </p>

      {open && (
        <div className="absolute left-0 right-0 z-20 mt-1 rounded-lg border border-line bg-white shadow-lg">
          <div className="border-b border-line p-2">
            <input
              ref={search} value={query} onKeyDown={onKey}
              onChange={(e) => { setQuery(e.target.value); setActive(0); }}
              placeholder={catalog ? `Search ${catalog.length} models by name or id` : "Loading OpenRouter's models…"}
              role="combobox" aria-controls={listId} aria-expanded="true" aria-activedescendant={`${listId}-${active}`}
              className="input w-full text-sm" autoComplete="off" spellCheck={false}
            />
          </div>
          <ul id={listId} role="listbox" aria-label={label} className="max-h-96 overflow-auto py-1">
            {catalog && catalog.length === 0 && <li className="px-3 py-2 text-xs text-ink-3">Couldn&apos;t load OpenRouter&apos;s list. Try again in a minute.</li>}
            {rows.map((r, i) => {
              const prev = rows[i - 1];
              const header =
                r.kind === "rec" && prev?.kind !== "rec" ? "Recommended for this task"
                : r.kind === "model" && (prev?.kind !== "model" || vendor(prev.id) !== vendor(r.id)) ? vendor(r.id)
                : null;
              const m = r.kind === "fallback" ? undefined : r.model;
              return (
                <li key={`${r.kind}-${r.id}`} role="presentation">
                  {header && <p className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-ink-3">{header}</p>}
                  <div
                    id={`${listId}-${i}`} role="option" aria-selected={r.id === value}
                    onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); pick(r.id); }}
                    className={`flex cursor-pointer items-start justify-between gap-3 px-3 py-1.5 ${i === active ? "bg-canvas" : ""} ${r.id === value ? "font-medium" : ""}`}
                  >
                    <span className="min-w-0">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-sm">{r.name}</span>
                        {r.kind !== "fallback" && r.rec && <Badge rec={r.rec} />}
                      </span>
                      {r.kind !== "fallback" && <span className="block truncate font-mono text-xs text-ink-3">{r.id}</span>}
                      {r.kind === "rec" && <span className="mt-0.5 block text-xs text-ink-2">{r.rec.why}</span>}
                    </span>
                    {m && <span className="shrink-0 pt-0.5 text-right text-xs tabular-nums text-ink-3">${fmt(m.inPerM)} / ${fmt(m.outPerM)}</span>}
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="border-t border-line px-3 py-1.5 text-[11px] text-ink-3">Prices per 1M tokens, input / output</p>
        </div>
      )}
    </div>
  );
}

function Badge({ rec }: { rec: Recommendation }) {
  const tone = rec.tag === "Recommended" ? "bg-good-bg text-good" : rec.tag === "Best quality" ? "bg-warn-bg text-warn" : "bg-canvas text-ink-2";
  return (
    <span className={`shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold ${tone}`}>
      {rec.tag}
    </span>
  );
}
