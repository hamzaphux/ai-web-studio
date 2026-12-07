import Link from "next/link";
import { createProject } from "../actions";
import { SubmitButton } from "@/components/SubmitButton";
import { ModelPicker } from "@/components/ModelPicker";
import { db } from "@/lib/store";
import { AGENTS } from "@/lib/agents";
import { binding } from "@/lib/models";
import { RECOMMENDED, TASKS } from "@/lib/model-catalog";
import { requireSession } from "@/lib/session";

export const dynamic = "force-dynamic";

const TYPES = ["Website", "Redesign of an existing site", "Product (SaaS, CRM, dashboard)", "One flow", "Enhancements", "Brand or logo only", "Graphics only"];

export default async function NewProject({ searchParams }: PageProps<"/new">) {
  const { error, customer: preset } = await searchParams;
  const s = await requireSession();
  const [team, customers] = await Promise.all([db().getTeamSettings(s.workspace.id), db().listCustomers(s.workspace.id)]);
  const presetId = typeof preset === "string" && customers.some((c) => c.id === preset) ? preset : "";
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-8">
      <h1 className="text-2xl font-semibold tracking-tight">New project</h1>
      <p className="mt-1 text-sm text-ink-2">The agents start as soon as you create it. You will see their questions on the project page.</p>
      {typeof error === "string" && <p className="card mt-4 border-bad/30 p-3 text-sm text-bad" role="alert">{error}</p>}
      <form action={createProject} className="mt-6 grid gap-5">
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Customer">
            <select className="input" name="customerId" defaultValue={presetId || (customers.length ? "" : "__new")} required>
              {customers.length > 0 && <option value="" disabled>Pick a customer…</option>}
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              <option value="__new">New customer…</option>
            </select>
          </Field>
          <Field label="New customer's name" hint="Only when you picked New customer.">
            <input className="input" name="customerName" maxLength={80} placeholder="Crumb & Co" />
          </Field>
        </div>
        <Field label="Project name"><input className="input" name="name" required maxLength={80} placeholder="Website, Brand refresh, Booking flow…" /></Field>
        <Field label="Request type">
          <select className="input" name="type" defaultValue="Website">{TYPES.map((t) => <option key={t}>{t}</option>)}</select>
        </Field>
        <Field label="Brief" hint="The business, the goal, who it's for, deadline, anything they like or dislike.">
          <textarea className="input min-h-40" name="brief" required minLength={20} />
        </Field>
        <Field label="Links and notes (optional)" hint="Their current site, competitors, sites they like.">
          <textarea className="input min-h-24" name="links" />
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Scope">
            <select className="input" name="scope" defaultValue="design_only">
              <option value="design_only">Design only in Figma</option>
              <option value="design_and_build" disabled>Design and build (later version)</option>
            </select>
          </Field>
          <Field label="Reviews by a second model">
            <select className="input" name="reviewDepth" defaultValue="gates_only">
              <option value="gates_only">Before each gate (cheaper)</option>
              <option value="every_deliverable">Every deliverable</option>
            </select>
          </Field>
          <Field label="Photos">
            <select className="input" name="photos" defaultValue="sample">
              <option value="sample">Samples for now</option>
              <option value="final">Final quality</option>
            </select>
          </Field>
          <Field label="Budget for this project (USD)" hint="Agents pause and ask you before spending more.">
            <input className="input" name="budget" type="number" min={1} max={500} step={1} defaultValue={15} />
          </Field>
        </div>
        <Field label="Figma file link" hint="The file the agents build boards in. With the link, the plugin finds this project by itself when you run it in that file.">
          <input className="input" name="figmaLink" placeholder="https://www.figma.com/design/…" />
        </Field>
        <details className="card p-4">
          <summary className="cursor-pointer text-sm font-medium">Models for this project (optional)</summary>
          <p className="mt-2 text-xs text-ink-3">
            Blank fields use the team&apos;s choice from the <Link href="/models" className="underline">Models</Link> page, shown greyed out.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {TASKS.map(({ agent }) => (
              <div key={agent} className="grid gap-1">
                <span className="text-xs font-medium">{AGENTS[agent].title}</span>
                <ModelPicker name={`model_${agent}`} label={`Model for ${AGENTS[agent].title}`} fallback={binding(agent, team.models[agent]).model} fallbackLabel="Team choice" recommended={RECOMMENDED[agent]} />
              </div>
            ))}
          </div>
        </details>
        <div className="flex gap-3">
          <SubmitButton>Create project and start</SubmitButton>
          <Link href="/" className="btn-ghost">Cancel</Link>
        </div>
      </form>
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="text-xs text-ink-3">{hint}</span>}
    </label>
  );
}
