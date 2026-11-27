import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { authRequired } from "@/lib/auth";
import { usingMock } from "@/lib/models";
import { Sidebar } from "@/components/Sidebar";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "AI Web Studio",
  description: "Agents that take a website project from brief to approved Figma design.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} h-full antialiased`}>
      <body className="min-h-full md:flex">
        <Sidebar canSignOut={authRequired()} testMode={usingMock()} />
        <main className="min-w-0 flex-1">{children}</main>
      </body>
    </html>
  );
}
