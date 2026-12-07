# AI Web Studio · Cloud

The cloud version of the AI Web Studio. Shahrukh's ask from the 25 Nov scrum: nothing runs on the user's
computer, every step is its own agent, and every model call goes through one OpenRouter key.

- **Next.js 16** on Vercel, with the **Vercel Workflow SDK** so a project survives the 5-minute function limit.
  Each model call and tool call is its own step. Waiting for the owner (questions, gates, budget) costs nothing.
- **OpenRouter** for every model, one agent per pipeline step, each bound to its own model (`src/lib/models.ts`).
- **Postgres (Neon)** for projects, documents, questions, gates, activity, spend and Figma jobs.
- **A Figma plugin** builds the boards. Figma only lets approved apps (Claude Code, Cursor and others) use its MCP
  connector, so our server can't write to Figma directly. The plugin runs in the owner's Figma file, picks up board
  scripts the agents write, and runs them with the studio's board kit.

## What works today

- New project form, then the design-only pipeline from the studio's CLAUDE.md:
  intake and PRD → research → IA and sitemap → review → **Gate 1** → copy ∥ moodboard → flows → wireframes →
  brand directions → **Gate 2** → lock the brand → hi-fi ∥ graphics plan → design QA → review → **Gate 3** →
  design handover.
- Questions with a recommended answer, blocking ones pause the pipeline. Gates with Approve or Ask for changes
  (changes go back to the agent, then the gate is posted again).
- Reviews by a second model from another vendor: round 1, the author's answers, then a close with a debate file.
- Per-project budget: the pipeline pauses and asks before spending more. Spend per agent and model on the page.
- Out of OpenRouter credits: the pipeline pauses with "I topped up, continue" instead of failing. Rate limits and
  provider errors are retried. A bad key or a wrong model id stops the project with OpenRouter's message.
- Claude models are called with prompt caching, so turns 2 to 30 of an agent cost a fraction of turn 1. Reasoning
  data from Gemini and Claude is sent back on the next turn, as their tool calling needs.
- Figma plugin bridge: one team plugin, linked once per Figma file. Boards made while it's closed wait in a queue, and
  the project asks for Figma before each gate.
- Team password sign-in. Stop button.

Tested:
- **Test mode** (no key): a full project through all three gates to the handover, Ask for changes at Gate 1, Stop,
  the Figma bridge with a stand-in plugin, and sign-in on a production build.
- **The real-model code path** against `scripts/fake-openrouter.mjs`, which checks every request the way OpenRouter
  would (model ids, tool call and result pairing, reasoning sent back, caching on, cost reporting on): a full project
  to the handover with 46 calls and none rejected, a rate limit and an error inside a 200 both retried, and a
  no-credits reply pausing and then continuing. Every default model id exists on OpenRouter and supports tools
  (checked 27 Nov 2026).
- **The Postgres store** against a real Postgres 17 (`npm run test:store`): every method, two cold starts at once,
  two agents writing one file at once, five plugin windows claiming jobs at once with no job run twice.
- **The plugin** in a stand-in Figma that enforces the Plugin API's common errors (`npm run test:plugin`): the
  agents' scripts, a board using every kit block, `figma.createAutoLayout` called directly, error reporting, and
  what happens if Figma blocks running scripts.
- **Vercel:** deployed, with Neon connected; the Projects page loads.

**Not yet tested:** a real OpenRouter key, the plugin inside real Figma (whether Figma lets a plugin run scripts it
receives; if not, the plugin now says so on the first board), and a project run on Vercel.

## Accounts and workspaces (selling it)

The product is multi-tenant: **workspace → customers → projects → files**, and nothing is shared between workspaces.

- **Accounts are Clerk** (`@clerk/nextjs`). People sign up themselves (email + password or Google), then create or join
  a **workspace**, which is a Clerk organization: its admins invite members and manage roles under **Workspace**.
  Clerk's free plan covers 100 workspaces of up to 20 members. Without Clerk keys the app falls back to the single
  team password with one workspace, which is how it runs locally.
- **Every page, action, download and API route** loads the signed-in workspace (`src/lib/session.ts`) and only reads
  that workspace's data; another workspace's project or customer is a 404. The Figma plugin each workspace
  downloads carries that workspace's own key, so it can't reach other workspaces either.
- **AI billing:** the platform's one OpenRouter key pays. Each workspace has a monthly limit (new ones start at
  `DEFAULT_WORKSPACE_LIMIT_USD`, default $25); when it's reached, its projects pause until the limit is raised or the
  month turns. Spend is tracked per workspace, ready for charging later.
- **Platform admins** (`PLATFORM_ADMIN_EMAILS`, comma-separated, verified emails) see **Admin** (every workspace, its
  spend, its limit) and **Setup check**. Data from before accounts sits in a "My workspace" (`default`) workspace
  until an admin moves it into their own from the Admin page.
- Model choices (Models page) are per workspace.

**Set up Clerk:** Vercel → the project → Integrations / Marketplace → **Clerk** (adds `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`
and `CLERK_SECRET_KEY`). In the Clerk dashboard: turn on **Organizations**, keep **Allow personal accounts** off (so
every user works in a workspace), and enable Google if wanted. Add `PLATFORM_ADMIN_EMAILS` in Vercel. Redeploy.

## A project never closes by itself

After the design handover a project is **Delivered · open for changes**, not done. The client can ask for more at
any stage, and each request is a **Change** (revise something delivered) or an **Update** (add something new),
sent from the project page's "Changes and updates" box, optionally naming the area (copy, IA, hi-fi...); otherwise
the orchestrator decides which agent does it.

- **During the pipeline** a request is done before the next gate, and that gate reviews it.
- **After delivery** the studio does it straight away and posts it as a change for approval; "Ask for changes" goes
  another round. Each request keeps its own record (`changes/CR-001.md`, its plan and its post).
- **Mark as done** is the owner's choice and only a label: a new request reopens the project. **Reopen** also brings
  back projects that were stopped, failed, or finished before this (it starts a rework run).

## Customers, projects and files

The data is laid out **customers → projects → documents → versions**:

- **Customers** (sidebar → Customers): client companies. Every project belongs to one; pick it (or type a new one)
  on the New project form, or move a project later from its Settings card. Projects from before customers existed
  sit under **Unsorted**.
- **Documents**: every .md an agent or the owner saves. Every save is a new version, and all versions are kept: a
  document's page lists them, and any version can be viewed or downloaded.
- **Files**: each document is also kept as a real file at `workspaces/<workspace>/customers/<customer>/<project>/<path>`,
  for example `workspaces/phoenux/customers/crumb-and-co/website-18bf/brief/PRD.md`. On Vercel that's **Vercel Blob, private** (connect a Blob store
  in the project's Storage tab, then redeploy; Setup check shows it). On this computer it's `.data/files/`. The files
  hold the latest version; the database holds every version.
- **Downloads**: a project's or a whole customer's files as a zip, in the same folders, or one .md (any version).

In Neon: `workspaces`, `customers` (with `workspace_id`), `projects` (with `workspace_id` and `customer_id`), `documents` (latest, one row per file) and
`document_versions` (every save). The old `docs` table is copied into the new ones on first start and left in place.

## Choosing models

**Models** (in the header) sets the model for each task: intake, research, IA, review, copy, moodboard, flows,
wireframes, brand, hi-fi, graphics, design QA and the gate posts. The list is OpenRouter's live catalogue of models
that can use tools, with prices, and each task has a web search switch. The choice applies to every project from its
next step. A project can also override any task when it's created ("Models for this project" on the New project form).

Each task's picker starts with "Recommended for this task": a Recommended pick plus a Budget pick or Best quality
pick, each with its evidence, from independent leaderboards read on 27 Nov 2026 (Artificial Analysis, Arena WebDev,
Text, Creative Writing, Search and Agent, GDPval, LiveBench Research, Terminal-Bench 4.0). The built-in models are
the Recommended picks. They're in `RECOMMENDED` in `src/lib/model-catalog.ts`; revisit them when new models land.

Which model a call uses, last one wins: the built-in default (`DEFAULT_MODELS` in `src/lib/models.ts`), a
`MODEL_<AGENT>` env var, the team's choice, then the project's override.

## Not in this version

- Build and launch (DevAgent, BuildQAAgent): the pipeline ends at the design handover.
- Screenshots of competitor sites and image uploads into board slots. The desktop app does this with local Chrome;
  the cloud needs a screenshot service.
- Photo generation, file attachments on the new-project form, Figma comment syncing.

## Run it locally

```bash
npm install
npm run dev
```

Open http://localhost:3000. With no `OPENROUTER_API_KEY` it runs in test mode: canned answers, no cost. Data goes
to `.data/db.json`. Workflow runs can be inspected with `npx workflow web`.

## Deploy to Vercel

This folder is its own git repo, with the work email as commit author (`.git/config`). Keep it that way: the Vercel
CLI attaches the latest commit's author to each deploy, and Vercel blocks deploys from authors who aren't on the
team. `npm run deploy` checks that, then deploys with `VERCEL_TOKEN`:

```bash
read -s VERCEL_TOKEN && export VERCEL_TOKEN
npm run deploy
```

First-time setup:


1. Push this repo to the work GitHub account (it is its own repo, so the Root Directory is the default `/`). In the
   Vercel project, **Settings → Git → Connect Git Repository** and pick it. Every push to `main` then deploys to
   production, and other branches get preview links. `credential.useHttpPath` is on in this repo's git config, so
   GitHub asks for the work login for this repo instead of reusing another account saved in the Mac's keychain.
2. **Storage → Create → Neon (Postgres)**, connect it to the project. It sets `DATABASE_URL`. Tables are created on
   first use.
3. **Settings → Environment Variables:** `APP_PASSWORD` (the team password) and `OPENROUTER_API_KEY`.
4. Deploy. Sign in with the team password and create a test project.

**Plan:** Vercel's free Hobby plan is for personal, non-commercial use, so it's fine for our own testing. Once a
client uses it, it needs Pro (about $20 a month per member). Hobby includes 50,000 workflow events a month.

## The Figma plugin

1. **Once per computer:** open **Setup check** in the app and click **Download the plugin**. That copy already knows
   this studio's address and the team key (both written in at download), so nobody types an address or a code. Unzip
   it, then in the Figma desktop app: **Plugins → Development → Import plugin from manifest** and pick `manifest.json`.
2. **Once per Figma file:** open the project's file and run **Plugins → Development → AI Web Studio**. If the project
   was created with this file's link, it connects by itself; otherwise pick the project once. The file remembers its
   project (stored in the file), so later runs connect straight away. Figma's ⌥⌘P re-runs the last plugin.
3. Boards are never skipped. With the plugin open, an agent waits for its board (and fixes a failing script). With it
   closed, the board waits in a queue, and before each gate and the handover the project pauses with "N Figma boards
   are waiting": open the plugin and the project carries on by itself once they're built, or click **Continue without
   them**.

On Vercel the address written into the plugin is the project's production domain (`VERCEL_PROJECT_PRODUCTION_URL`),
because a deployment's own long address sits behind Vercel's login. Set `APP_URL` to override it. The team key is
derived from `APP_PASSWORD`, so changing the password means downloading the plugin again. Older plugins that connect
with a per-project code still work (the code is under "Older plugin?" on the project page).

It is a private team plugin. Don't publish it to the Figma Community: it runs scripts the studio sends, which public
plugins may not be allowed to do.

`npm run plugin` rebuilds `figma-plugin/code.js` from the board kit in `../app/kit-tools/figma-boards.js`, and
`src/lib/plugin-files.generated.ts`, which the download is made from.
`npm run test:plugin` rebuilds it and runs it in the stand-in Figma.

## Testing without spending

```bash
# The real-model path, with a local stand-in for OpenRouter (no key, no cost).
# Touch .data/fake-402 to make it answer "out of credits"; delete the file to "top up".
npm run fake-openrouter
OPENROUTER_BASE_URL=http://127.0.0.1:4100 OPENROUTER_API_KEY=test npx next dev -p 3101

# The Postgres store, against a throwaway local database (the script wipes it, and refuses anything not local).
TEST_DATABASE_URL=postgres://user@127.0.0.1:5432/scratch npm run test:store
```

## Files

| Path | What it is |
|---|---|
| `src/workflows/project.ts` | The pipeline: agents in order, reviews, gates, pauses |
| `src/workflows/steps.ts` | Every side effect as a durable step: model calls, tools, Figma jobs |
| `src/lib/agents.ts` | One prompt, tool list and test-mode answer per agent |
| `src/lib/models.ts` | Built-in model per agent, how choices combine, and the OpenRouter client |
| `src/lib/model-catalog.ts` | OpenRouter's model list, the task list on the Models page, form parsing |
| `src/lib/tools.ts` | The tools agents call: documents, questions, fetching pages, Figma |
| `src/lib/store.ts` | Postgres store, or a JSON file locally: customers, projects, documents and versions |
| `src/lib/files.ts` | Saves each document as a file under customers/<customer>/<project>/ (Vercel Blob or .data/files) |
| `src/app/` | Pages, server actions, the plugin's API routes |
| `figma-plugin/` | The Figma plugin |
| `scripts/` | Plugin build, the fake OpenRouter, and the store and plugin tests |
