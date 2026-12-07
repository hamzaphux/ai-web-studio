"use client";

import { OrganizationProfile } from "@clerk/nextjs";

/** Clerk's own members, invitations and roles screen for the current workspace. */
export function WorkspaceMembers() {
  return <OrganizationProfile routing="hash" appearance={{ elements: { rootBox: "w-full", cardBox: "w-full max-w-none shadow-none border border-line" } }} />;
}
