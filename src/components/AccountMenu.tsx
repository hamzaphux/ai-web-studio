"use client";

import { OrganizationSwitcher, UserButton } from "@clerk/nextjs";

/** Clerk mode only: switch, create or manage workspaces (members, invites), and the user's own account. */
export function AccountMenu() {
  return (
    <div className="grid gap-2">
      <OrganizationSwitcher
        hidePersonal
        afterCreateOrganizationUrl="/"
        afterSelectOrganizationUrl="/"
        appearance={{ elements: { rootBox: "w-full", organizationSwitcherTrigger: "w-full justify-between rounded-lg border border-line px-3 py-2" } }}
      />
      <div className="flex items-center gap-2 px-1"><UserButton /><span className="text-xs text-ink-3">Your account</span></div>
    </div>
  );
}
