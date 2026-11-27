"use client";

import { useFormStatus } from "react-dom";

export function SubmitButton({ children, ghost, name, value }: { children: React.ReactNode; ghost?: boolean; name?: string; value?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" name={name} value={value} disabled={pending} className={`${ghost ? "btn-ghost" : "btn"} disabled:opacity-60`}>
      {pending ? "Working…" : children}
    </button>
  );
}
