import { withWorkflow } from "workflow/next";
import type { NextConfig } from "next";

// This app is its own repo inside a bigger folder that has its own package-lock.json; pin the root here so
// Next doesn't pick the parent folder (which put build output in a nested AI-Web-Studio/cloud/ folder).
const root = import.meta.dirname;

const nextConfig: NextConfig = {
  outputFileTracingRoot: root,
  turbopack: {
    root,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default withWorkflow(nextConfig);
