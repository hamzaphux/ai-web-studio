import { setupChecks } from "@/lib/setup";
import { requirePlatformAdmin } from "@/lib/session";
import { SetupList } from "@/components/SetupList";

export const dynamic = "force-dynamic";

/** Platform admins only: what this deployment is connected to (database, accounts, files, OpenRouter). */
export default async function Setup() {
  await requirePlatformAdmin();
  const checks = await setupChecks();
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-8">
      <h1 className="text-2xl font-semibold tracking-tight">Setup check</h1>
      <p className="mt-1 text-sm text-ink-2">What this deployment is connected to. After you change a setting in Vercel, redeploy for it to take effect.</p>
      <SetupList checks={checks} />
    </div>
  );
}
