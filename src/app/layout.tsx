import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { ClerkProvider } from "@clerk/nextjs";
import { authRequired } from "@/lib/auth";
import { clerkOn, getSession } from "@/lib/session";
import { usingMock } from "@/lib/models";
import { Sidebar } from "@/components/Sidebar";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "AI Web Studio",
  description: "Agents that take a website project from brief to approved Figma design.",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Shows the Admin and Setup links to the platform owner. No session on sign-in pages, or before setup.
  const admin = (await getSession().catch(() => null))?.platformAdmin ?? false;
  return (
    <html lang="en" className={`${inter.variable} h-full antialiased`}>
      <body className="min-h-full md:flex">
        {clerkOn() ? (
          <ClerkProvider afterSignOutUrl="/sign-in">
            <Sidebar mode="clerk" testMode={usingMock()} admin={admin} />
            <main className="min-w-0 flex-1">{children}</main>
          </ClerkProvider>
        ) : (
          <>
            <Sidebar mode={authRequired() ? "password" : "open"} testMode={usingMock()} admin={admin} />
            <main className="min-w-0 flex-1">{children}</main>
          </>
        )}
      </body>
    </html>
  );
}
