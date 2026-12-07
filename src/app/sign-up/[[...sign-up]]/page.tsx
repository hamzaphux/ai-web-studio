import { Suspense } from "react";
import { redirect } from "next/navigation";
import { SignUp } from "@clerk/nextjs";
import { clerkOn } from "@/lib/session";

export default function SignUpPage() {
  if (!clerkOn()) redirect("/login");
  return (
    <div className="grid min-h-screen place-items-center px-4 py-10">
      <div className="grid justify-items-center gap-4">
        <p className="font-semibold tracking-tight">AI Web Studio</p>
        <Suspense><SignUp /></Suspense>
      </div>
    </div>
  );
}
