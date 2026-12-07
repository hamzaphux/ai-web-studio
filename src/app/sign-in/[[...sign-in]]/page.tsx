import { Suspense } from "react";
import { redirect } from "next/navigation";
import { SignIn } from "@clerk/nextjs";
import { clerkOn } from "@/lib/session";

export default function SignInPage() {
  if (!clerkOn()) redirect("/login");
  return (
    <div className="grid min-h-screen place-items-center px-4 py-10">
      <div className="grid justify-items-center gap-4">
        <p className="font-semibold tracking-tight">AI Web Studio</p>
        <Suspense><SignIn /></Suspense>
      </div>
    </div>
  );
}
