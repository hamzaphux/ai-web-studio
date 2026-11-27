import type { Project } from "./types";

/** The file key in a Figma link (the branch key for a branch link), or null. */
export function fileKeyFromLink(link?: string | null): string | null {
  const m = /figma\.com\/(?:design|file|proto|board|slides)\/([A-Za-z0-9]{10,})(?:\/branch\/([A-Za-z0-9]{10,}))?/.exec(link ?? "");
  return m ? (m[2] ?? m[1]) : null;
}

/** A job the plugin claimed but never reported on, because it was closed mid-build. */
export const STALE_JOB_MS = 10 * 60_000;

/** The plugin polls every few seconds; two quiet minutes means it was closed. */
export function figmaConnected(p: Pick<Project, "figmaSeenAt">, now = Date.now()): boolean {
  return !!p.figmaSeenAt && now - Date.parse(p.figmaSeenAt) < 2 * 60_000;
}
