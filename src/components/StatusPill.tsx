import type { Project } from "@/lib/types";

const STYLE: Record<Project["status"], [string, string]> = {
  running: ["Working", "bg-[#e1ecfd] text-[#1d4ed8]"],
  waiting: ["Waiting on you", "bg-warn-bg text-warn"],
  delivered: ["Delivered · open for changes", "bg-good-bg text-good"],
  done: ["Done", "bg-canvas text-ink-2"],
  failed: ["Stopped with an error", "bg-bad-bg text-bad"],
  stopped: ["Stopped", "bg-canvas text-ink-3"],
};

export function StatusPill({ status }: { status: Project["status"] }) {
  const [label, cls] = STYLE[status];
  return <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${cls}`}>{label}</span>;
}
