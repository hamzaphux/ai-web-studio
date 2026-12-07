import { redirect } from "next/navigation";
import { clerkOn } from "@/lib/session";

export default async function Login({ searchParams }: PageProps<"/login">) {
  if (clerkOn()) redirect("/sign-in");
  const sp = await searchParams;
  const next = typeof sp.next === "string" ? sp.next : "/";
  return (
    <div className="mx-auto mt-24 w-full max-w-sm px-4">
      <p className="mb-4 text-center font-semibold tracking-tight">AI Web Studio</p>
      <form action="/api/login" method="post" className="card grid gap-4 p-6">
        <h1 className="text-lg font-semibold">Sign in</h1>
        <p className="text-sm text-ink-2">Enter the team password.</p>
        <input type="hidden" name="next" value={next} />
        <input className="input" type="password" name="password" aria-label="Team password" autoFocus required />
        {sp.error && <p className="text-sm text-bad">That password is not right.</p>}
        {sp.signedOut && !sp.error && <p className="text-sm text-good" role="status">You&apos;re signed out.</p>}
        <button className="btn justify-center" type="submit">Sign in</button>
      </form>
    </div>
  );
}
