"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { AccountMenu } from "./AccountMenu";

const NAV = [
  // New project lives on the Projects page (its button), so the form keeps Projects highlighted.
  { href: "/", label: "Projects", icon: "projects", match: (p: string) => p === "/" || p === "/new" || p.startsWith("/p/") },
  { href: "/customers", label: "Customers", icon: "customers", match: (p: string) => p.startsWith("/customers") },
  { href: "/models", label: "Models", icon: "models", match: (p: string) => p.startsWith("/models") },
  { href: "/workspace", label: "Workspace", icon: "workspace", match: (p: string) => p.startsWith("/workspace") },
] as const;
// Platform owner only.
const ADMIN_NAV = [
  { href: "/admin", label: "Admin", icon: "admin", match: (p: string) => p.startsWith("/admin") },
  { href: "/setup", label: "Setup check", icon: "setup", match: (p: string) => p.startsWith("/setup") },
] as const;

/**
 * The app's left navigation. On phones it folds into a top bar with a menu button.
 * Hidden on the sign-in page. Sign out shows only when the app has a team password.
 */
export function Sidebar({ mode, testMode, admin }: { mode: "clerk" | "password" | "open"; testMode: boolean; admin: boolean }) {
  const path = usePathname();
  // The phone menu belongs to the page it was opened on, so moving to another page closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === path;
  if (/^\/(login|sign-in|sign-up)/.test(path)) return null;

  const links = (
    <nav aria-label="Main" className="grid gap-1">
      {[...NAV, ...(admin ? ADMIN_NAV : [])].map((n) => {
        const active = n.match(path);
        return (
          <Link
            key={n.href} href={n.href} aria-current={active ? "page" : undefined}
            className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm ${active ? "bg-canvas font-medium text-ink" : "text-ink-2 hover:bg-canvas hover:text-ink"}`}
          >
            <Icon name={n.icon} />
            {n.label}
          </Link>
        );
      })}
    </nav>
  );
  const footer = (
    <div className="grid gap-2">
      {testMode && <p className="rounded-lg bg-warn-bg px-3 py-2 text-xs text-warn">Test mode: no OpenRouter key, no charges.</p>}
      {mode === "clerk" && <AccountMenu />}
      {mode === "password" && (
        <form action="/api/logout" method="post">
          <button type="submit" className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm text-ink-2 hover:bg-canvas hover:text-ink">
            <Icon name="signout" />
            Sign out
          </button>
        </form>
      )}
    </div>
  );

  return (
    <>
      {/* Phones and small tablets: a top bar with a menu. */}
      <header className="sticky top-0 z-30 border-b border-line bg-white md:hidden">
        <div className="flex h-14 items-center justify-between px-4">
          <Link href="/" className="font-semibold tracking-tight">AI Web Studio</Link>
          <button
            type="button" onClick={() => setOpenOn(open ? null : path)} aria-expanded={open} aria-controls="mobile-nav"
            className="grid size-10 place-items-center rounded-lg text-ink-2 hover:bg-canvas" aria-label={open ? "Close menu" : "Open menu"}
          >
            <Icon name={open ? "close" : "menu"} />
          </button>
        </div>
        {open && <div id="mobile-nav" className="grid gap-3 border-t border-line p-3">{links}{footer}</div>}
      </header>

      {/* Desktop: a fixed left column. */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col justify-between border-r border-line bg-white p-4 md:flex">
        <div className="grid gap-6">
          <Link href="/" className="px-3 pt-1 font-semibold tracking-tight">AI Web Studio</Link>
          {links}
        </div>
        {footer}
      </aside>
    </>
  );
}

function Icon({ name }: { name: string }) {
  const paths: Record<string, React.ReactNode> = {
    projects: <><rect x="3" y="4" width="18" height="6" rx="1.5" /><rect x="3" y="14" width="18" height="6" rx="1.5" /></>,
    customers: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18.5 14.8c1.6.8 2.7 2.6 3 5.2" /></>,
    models: <><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M9 9h6v6H9z" /><path d="M9 2v2M15 2v2M9 20v2M15 20v2M2 9h2M2 15h2M20 9h2M20 15h2" /></>,
    workspace: <><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 13h18" /></>,
    admin: <><path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z" /></>,
    setup: <><path d="M9 12l2 2 4-4" /><circle cx="12" cy="12" r="9" /></>,
    signout: <><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3" /><path d="M10 16l-4-4 4-4M6 12h10" /></>,
    menu: <path d="M4 7h16M4 12h16M4 17h16" />,
    close: <path d="M6 6l12 12M18 6L6 18" />,
  };
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-[18px] shrink-0" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}
