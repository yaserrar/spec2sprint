# Spec2Sprint

**Turn a client's spec into a planned backlog in an afternoon instead of a week.**

Upload the client's specification (PDF). Claude lists every requirement with the page it comes from; you review
the list. Claude drafts epics, stories and tasks with acceptance criteria, points, a role and dependencies; you
edit them. Describe the team, and a deterministic planner fills the sprints, says whether the deadline holds, and
what to add or cut if it doesn't. Coverage proves every requirement is planned. When the client sends version 2,
you see what changed, which items it touches, and the impact in points, weeks and money.

> **AI reads and writes, code decides.** The planner, coverage and the spec diff are plain, tested code: the same
> input always gives the same plan.

## Quick start

```bash
npm install          # also generates the database client
npm run setup        # creates .env and the local database (data/app.db)
npm run dev          # http://127.0.0.1:3360
```

Claude runs through **Claude Code with your own login**: your Claude Pro or Max subscription, no API key. Install
[Claude Code](https://code.claude.com/docs/en/overview), run `claude`, then type `/login` once; **Settings** shows the
account it uses. Other options in `.env`: `AI_PROVIDER="anthropic"` with `ANTHROPIC_API_KEY`, or
`AI_PROVIDER="fake"` for deterministic offline output. Try it with the made-up specs in `samples/`
(`atlas-clinic-spec-v1.pdf`, then `-v2.pdf` for the change impact).

## The flow

| Step | What happens | Who decides |
|---|---|---|
| 1. Spec | Upload the PDF; Claude reads it (page range by page range for long specs) | AI |
| 2. Requirements | Every requirement with its code (F-10, RG-10.3…) and source page; edit, merge, split, add, then mark as reviewed | You |
| 3. Backlog | One epic per module (modules with features first; sections that only constrain, like assumptions or the tech stack, link their requirements to existing items instead of drafting the same work again; nothing the spec puts out of scope, no project-management items), stories and tasks, 2–5 acceptance criteria, Fibonacci points (the AI stays at 8 or below so items fit a one-week sprint; 13 by hand), role, priority, covered requirements, dependencies; standard foundation tasks added. Drag, edit, split, merge, estimate again | AI drafts, you edit |
| 4. Team | Roles, people, velocity per person (pace presets: Classic 8, AI-assisted 16, AI-first 24 points per person per week), which other roles each role also does (a full-stack developer takes backend or mobile overflow), sprint length (1 week by default), start date, focus factor, deadline, days off | You |
| 5. Plan | Sprints filled by dependencies, priority and capacity per role; load bars, warnings, end date. Drag an item to another sprint (the plan warns, but allows it). Deadline what-if: add people, cut scope, or move the date. Claude names the sprints | Code |
| 6. Coverage | Requirement × item matrix; uncovered requirements flagged; out-of-scope with a reason; CSV export for the client | Code |
| 7. Jira | Connect a Jira Cloud site (email + API token, stored encrypted), choose the project and Scrum board, preview, dry run, push: epics, stories and tasks (description and acceptance criteria, points, labels `spec2sprint`, role, `priority-must`, `req-F-10`), the plan's sprints, items moved into them. Pushing again updates what changed and creates nothing twice; descoped items get a `descoped` label, nothing is deleted. One result line per issue, failures retried one by one | Code |
| 8. Reports | After each sprint (ended, or all its items done in Jira), a report for the client: landscape A4, dark, in the project's logo and colour. You add the demo video, the pre-production link, test accounts, other links, notes and known issues; Claude drafts the headline, summary and highlights (French or English, editable); live preview; Chrome prints the PDF (cover, summary and progress, delivered work by epic with requirement codes, try-it page with QR codes, next sprint and carry-over) | You + AI + code |
| 9. Changes | Spec v2: added, removed, changed (word diff) requirements, the items they touch, new drafts and estimates, the delta in points, weeks, person-days and cost, a summary for the client, then apply | AI + code |

Uncovered requirements block the Jira push unless you confirm they were left out on purpose.

## Stack

Next.js 16 (App Router) · TypeScript · Tailwind 4 + shadcn/ui · TanStack Query · React Hook Form + Zod · dnd-kit ·
Prisma 7 + SQLite · Claude Agent SDK (your Claude Code login, structured outputs; Claude reads the PDF with its Read
tool, its only tool) or the Anthropic API (`claude-opus-5-5`, PDF input, prompt caching) · pdf.js
(source pages) · Vitest.

## Your data

Everything stays on this machine: `data/app.db` (projects, requirements, backlog, plans, the API key if you
save it in Settings, the Jira token and the reports' test accounts, both encrypted with `SECRET_KEY` or a key created in
`data/.secret-key`), `data/specs/` (the uploaded PDFs) and `data/brand/` (project logos). Jira receives the backlog and plan when you push, never the spec itself. The spec goes to Claude (through Claude Code or the API)
to be read, and is never logged. With Claude Code, the PDF is copied to a private temporary folder for the read and
removed afterwards. The app listens on `127.0.0.1` only and refuses cross-origin requests.

## Development

```bash
npm run dev          # AI_PROVIDER="fake" in .env to work offline
npm run typecheck
npm run lint
npm test             # planner, what-if, coverage, spec diff, extraction merge, Jira push plan, sprint reports
npm run sample       # rebuild the sample specs in samples/
```

### Code map

```
src/lib/planner/                 deterministic sprint planner + deadline what-if (pure, tested)
src/lib/coverage.ts              coverage matrix and CSV
src/lib/spec-diff.ts             v1 ↔ v2 matching, classification and word diff
src/lib/merge-extracted.ts       merges requirements read page range by page range
src/lib/jira/                    Jira payloads (ADF descriptions, labels), change hashes, push plan (pure, tested)
src/lib/report/                  sprint report data, French/English labels, page splitting, HTML (pure, tested)
src/server/modules/ai/           Claude Code provider (default), API provider, offline provider, prompts
src/server/modules/jira/         Jira client (retries 429), API calls, connect / discover / preview / dry run / push
src/server/modules/reports/      sprint reports: data, Claude's summary, branding, Chrome PDF printing
src/server/modules/<feature>/    specs, backlog, plan, coverage, changes, jobs, projects, settings
src/app/api/**/route.ts          thin handlers through route() (Zod, loopback guard, errors)
src/components/<feature>/        spec, requirements, backlog, team, plan, coverage, jira, reports, changes
```
