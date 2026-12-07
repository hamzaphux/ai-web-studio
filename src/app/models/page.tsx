import { db } from "@/lib/store";
import { AGENTS } from "@/lib/agents";
import { binding, usingMock } from "@/lib/models";
import { RECOMMENDED, TASKS, modelCatalog } from "@/lib/model-catalog";
import { saveTeamModels } from "../actions";
import { SubmitButton } from "@/components/SubmitButton";
import { ModelPicker } from "@/components/ModelPicker";
import { requireSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function Models({ searchParams }: PageProps<"/models">) {
  const { error, saved } = await searchParams;
  const s = await requireSession();
  const [team, catalog] = await Promise.all([db().getTeamSettings(s.workspace.id), modelCatalog()]);
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-8">
      <h1 className="text-2xl font-semibold tracking-tight">Models</h1>
      <p className="mt-1 max-w-3xl text-sm text-ink-2">
        Pick the model for each task. These apply to every new step of every project; a project can override them when
        it&apos;s created. Leave a field blank to use the built-in choice. Only models that can use tools are listed,
        because every agent reads and writes documents through tools.
      </p>
      {usingMock() && <p className="card mt-4 border-warn/30 bg-warn-bg p-3 text-sm text-warn">Test mode: no OpenRouter key, so agents give canned answers whatever is chosen here.</p>}
      {typeof error === "string" && <p className="card mt-4 border-bad/30 p-3 text-sm text-bad" role="alert">{error}</p>}
      {saved && <p className="card mt-4 p-3 text-sm text-good" role="status">Saved. Running projects use the new models from their next step.</p>}
      {!catalog.length && <p className="card mt-4 p-3 text-sm text-ink-3">Couldn&apos;t load OpenRouter&apos;s model list right now, so prices aren&apos;t shown and ids are checked by shape only.</p>}

      <form action={saveTeamModels} className="mt-6 grid gap-4">
        <div className="card divide-y divide-line">
          {TASKS.map(({ agent, what }) => {
            const chosen = team.models[agent];
            const builtIn = binding(agent);
            const effective = binding(agent, chosen);
            return (
              <div key={agent} className="grid gap-3 p-4 md:grid-cols-[1fr_1.4fr_auto] md:items-start">
                <div className="min-w-0">
                  <p className="text-sm font-medium">{AGENTS[agent].title}</p>
                  <p className="text-xs text-ink-3">{what}</p>
                </div>
                <ModelPicker name={`model_${agent}`} label={`Model for ${AGENTS[agent].title}`} initial={chosen?.model} fallback={builtIn.model} fallbackLabel="Built-in" recommended={RECOMMENDED[agent]} />
                <label className="flex items-center gap-2 text-xs text-ink-2 md:pt-2">
                  <input type="checkbox" name={`web_${agent}`} defaultChecked={!!effective.web} />
                  Web search
                </label>
              </div>
            );
          })}
        </div>
        <p className="text-xs text-ink-3">
          Web search adds live search results to the agent&apos;s calls (OpenRouter charges per search). Research and the
          reviewer need it to check sources.
        </p>
        <div><SubmitButton>Save models</SubmitButton></div>
      </form>
    </div>
  );
}
