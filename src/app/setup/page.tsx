import { setupChecks } from "@/lib/setup";
import { SetupList } from "@/components/SetupList";

export const dynamic = "force-dynamic";

export default async function Setup() {
  const checks = await setupChecks();
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-8">
      <h1 className="text-2xl font-semibold tracking-tight">Setup check</h1>
      <p className="mt-1 text-sm text-ink-2">What this deployment is connected to. After you change a setting in Vercel, redeploy for it to take effect.</p>
      <SetupList checks={checks} />
      <section className="card mt-6 p-4 text-sm">
        <h2 className="font-medium">Figma plugin</h2>
        <p className="mt-1 text-ink-2">
          Download it once per computer. It already knows this studio&apos;s address and the team key, so nobody types a
          code. Unzip it, then in the Figma desktop app: Plugins → Development → Import plugin from manifest, and pick
          manifest.json from the unzipped folder. Changing the team password means downloading it again.
        </p>
        <a href="/api/figma/plugin" className="btn mt-3 inline-block">Download the plugin</a>
      </section>
    </div>
  );
}
