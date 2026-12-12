# Spec2Sprint

**Turn a client's spec into a planned backlog in an afternoon instead of a week.**

Upload the client's specification (PDF). Claude lists every requirement with the page it comes from; you review
the list. Claude drafts epics, stories and tasks with acceptance criteria, points, a role and dependencies; you
edit them. Claude drafts test cases from each acceptance criterion; you review them, and record their results per
sprint. Describe the team, and a deterministic planner fills the sprints, says whether the deadline holds, and
what to add or cut if it doesn't. Coverage proves every requirement is planned and tested. The risk map
(*cartographie des risques*) puts the risks code finds in the plan next to the ones Claude reads in the spec, and
turns each mitigation into a backlog item. When the client sends version 2, you see what changed, which items,
test cases and risks it touches, and the impact in points, weeks and money.

> **AI reads and writes, code decides.** The planner, coverage, the spec diff, test case codes and priorities,
> traceability, exit criteria, risk levels, computed risks and every export are plain, tested code: the same input
> always gives the same result.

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

### A walkthrough on the sample

1. **New project** "Atlas Clinic", upload `samples/atlas-clinic-spec-v1.pdf`, review the requirements, draft the backlog.
2. **Test plan** → *Draft test cases* → *MUST items only*: every acceptance criterion gets its main case, plus edge,
   error, permission cases and a check for each non-functional requirement (NFR-1, NFR-2). Open a few, then *Mark all
   reviewed* per epic. **Coverage** now shows "Cases written" for every requirement a MUST item covers.
3. **Team**: one backend developer, two frontend, one QA; a deadline a few days after the plan's end.
4. **Risk map**: before anything is drafted, *What code finds* already lists the thin slack before the deadline and
   the single backend developer holding most of the points. *Draft the risk map* (French) adds Claude's risks:
   health data hosting, the payment provider, messaging, authentication, performance. Open each, *Mark reviewed*.
5. On the payment risk, *Add to backlog* turns the sandbox spike into a 3-point task in a "Risk mitigation" epic;
   the plan places it, and the action shows its sprint.
6. **Test plan** → *Results*, sprint 1: fail a case with a note and `SCRUM-88`, *Mark the rest as passed*; the exit
   criteria show the failed HIGH case.
7. **Risk map** → *Client document* → *Français*, *Kickoff* → *Download PDF*: cover, rating scales, heat map with the
   main risks, what the client must do, the register. Then a **Report** for sprint 1: its tests page and risk page.

## The flow

| Step | What happens | Who decides |
|---|---|---|
| 1. Spec | Upload the PDF; Claude reads it (page range by page range for long specs) | AI |
| 2. Requirements | Every requirement with its code (F-10, RG-10.3…) and source page; edit, merge, split, add, then mark as reviewed | You |
| 3. Backlog | One epic per module (modules with features first; sections that only constrain, like assumptions or the tech stack, link their requirements to existing items instead of drafting the same work again; nothing the spec puts out of scope, no project-management items), stories and tasks, 2–5 acceptance criteria, Fibonacci points (the AI stays at 8 or below so items fit a one-week sprint; 13 by hand), role, priority, covered requirements, dependencies; standard foundation tasks added. Drag, edit, split, merge, estimate again | AI drafts, you edit |
| 4. Test plan | Claude drafts test cases from each acceptance criterion: the main path, an edge or error case, permissions, one check per non-functional requirement (*MUST items only* first on a big backlog). Code numbers them (`TC-001`, never reused), sets their priority from the item's priority, the kind and its risks, and keeps them linked to their criterion when the item is edited, split or merged. Review, edit, add by hand; record results per sprint (passed, failed with a note and a defect key, blocked); a Definition of Done and the recette exit criteria per sprint; a test strategy to copy (French or English); CSV for QA (*cahier de recette* in French) and Playwright `test.fixme()` skeletons. Optional: no step waits for it | AI drafts, you review, code links |
| 5. Team | Roles, people, velocity per person (pace presets: Classic 8, AI-assisted 16, AI-first 24 points per person per week), which other roles each role also does (a full-stack developer takes backend or mobile overflow), sprint length (1 week by default), start date, focus factor, deadline, days off | You |
| 6. Plan | Sprints filled by dependencies, priority and capacity per role; load bars, warnings, end date. Drag an item to another sprint (the plan warns, but allows it). Deadline what-if: add people, cut scope, or move the date. Claude names the sprints | Code |
| 7. Coverage | Requirement × item × test matrix; uncovered requirements and requirements without a reviewed test case flagged; "Cases written" and "Run / passed"; out-of-scope with a reason; CSV export for the client | Code |
| 8. Risk map | Code computes risks from the project (slack before the deadline, single-person roles, the critical path, 13-point items, uncovered requirements, requirements without test case, scope growth from spec v2, overload); Claude drafts the ones in the spec (integrations, health or personal data, payment, security, performance, ambiguities). A register (probability × impact on a 4 × 4 grid, porteur, strategy, actions with due dates, residual risk), a heat map, the signals strip (add, ignore, close when the condition is gone), one click from a spike, buffer or task to the backlog, a kickoff baseline and snapshots per sprint and COPIL with the evolution, a client document in French or English (kickoff or COPIL, PDF) and a CSV. Optional | Code computes, AI drafts, you review |
| 9. Jira | Connect a Jira Cloud site (email + API token, stored encrypted), choose the project and Scrum board, preview, dry run, push: epics, stories and tasks (description and acceptance criteria, points, labels `spec2sprint`, role, `priority-must`, `req-F-10`), the plan's sprints, items moved into them; reviewed test cases in a "Test cases" section of each description (a switch turns it off), mitigation items labelled `risk-R-04`. Pushing again updates what changed and creates nothing twice; descoped items get a `descoped` label, nothing is deleted. One result line per issue, failures retried one by one | Code |
| 10. Reports | After each sprint (ended, or all its items done in Jira), a report for the client: landscape A4, dark, in the project's logo and colour. You add the demo video, the pre-production link, test accounts, other links, notes and known issues; Claude drafts the headline, summary and highlights (French or English, editable); live preview; Chrome prints the PDF (cover, summary and progress with the cases passed, risk page (*Auto · On · Off*), delivered work by epic with requirement codes, try-it page with QR codes, tests page with the exit criteria and the Definition of Done, next sprint and carry-over); generating also freezes a snapshot of the risk register | You + AI + code |
| 11. Changes | Spec v2: added, removed, changed (word diff) requirements, the items they touch and their test cases and risks to review (risk requirement codes re-mapped), new drafts and estimates, the delta in points, weeks, person-days and cost, a summary for the client, then apply | AI + code |

Uncovered requirements block the Jira push unless you confirm they were left out on purpose. The test plan and the
risk map block nothing: the overview's "next step" skips them. Regenerating the backlog asks first when it would
delete reviewed test cases, results or mitigation items.

## Stack

Next.js 16 (App Router) · TypeScript · Tailwind 4 + shadcn/ui · TanStack Query · React Hook Form + Zod · dnd-kit ·
Prisma 7 + SQLite · Claude Agent SDK (your Claude Code login, structured outputs; Claude reads the PDF with its Read
tool, its only tool) or the Anthropic API (`claude-opus-5-5`, PDF input, prompt caching) · pdf.js
(source pages) · Vitest.

## Your data

Everything stays on this machine: `data/app.db` (projects, requirements, backlog, plans, the API key if you
save it in Settings, test cases and their results, the risk register and its snapshots with the risk documents, the Jira token and the reports' test accounts, both encrypted with `SECRET_KEY` or a key created in
`data/.secret-key`), `data/specs/` (the uploaded PDFs) and `data/brand/` (project logos). Jira receives the backlog and plan when you push, never the spec itself. The spec goes to Claude (through Claude Code or the API)
to be read, and is never logged. With Claude Code, the PDF is copied to a private temporary folder for the read and
removed afterwards. The app listens on `127.0.0.1` only and refuses cross-origin requests.

## Development

```bash
npm run dev          # AI_PROVIDER="fake" in .env to work offline
npm run typecheck
npm run lint
npm test             # unit tests (Vitest, pure, no database or network)
npm run sample       # rebuild the sample specs in samples/
```

### Tests

`npm test` runs the unit tests of the pure modules and of the AI checks:

| File | Covers |
|---|---|
| `src/lib/planner/planner.test.ts` | Sprint filling, dependencies, capacity per role, `alsoDoes`, days off, deadline what-if |
| `src/lib/coverage-diff.test.ts`, `spec-diff.test.ts` | Coverage, v1 ↔ v2 matching and word diff, requirement codes re-mapped through the diff |
| `src/lib/merge-extracted.test.ts`, `backlog-draft.test.ts`, `sprint-names.test.ts`, `format.test.ts` | Page-range merge, drafting order and title matching, sprint names, code sorting and file names |
| `src/lib/jira/push-plan.test.ts` | Jira payloads, change hashes, the "Test cases" section and its size budget, `risk-` labels |
| `src/lib/report/report.test.ts` | Sprint report pages (golden snapshot in `__snapshots__`), the tested line, tests page and risk page, old snapshots |
| `src/lib/tests/*.test.ts` | Test case codes, default priorities, clipping, criterion re-linking; Definition of Done; exit criteria; traceability; CSV (en, fr, formula injection); test strategy; sprint stats; regenerate loss counts; Playwright skeletons (they transpile) |
| `src/lib/risk/*.test.ts` | Levels of the 16 cells, heat map, every computed rule at its boundary and the signal states, trends between snapshots, mitigation items, CSV, the client document's HTML, risk drafts |
| `src/server/modules/ai/checks.test.ts`, `fake-steps.test.ts` | The checks on Claude's test cases and risks (recorded valid and invalid answers); the offline provider's drafts are deterministic and pass them |
| `src/server/modules/jira/mock-jira.test.ts` | The mock Jira answers like Jira Cloud |

The API checks (test-plan spec §11.2) drive a production build on a scratch database, with the offline provider and
a mock Jira, through the HTTP API only (project → spec v1 → backlog → test cases → team → plan → risks, then the
Jira push, sprint reports, COPIL documents, spec v2 and backlog regenerate). They never touch `data/`:

```bash
export E2E=$(mktemp -d)
DATABASE_URL="file:$E2E/app.db" npx prisma migrate deploy
npm run build
node scripts/mock-jira.mjs --port 3399 &
DATABASE_URL="file:$E2E/app.db" SPECS_DIR="$E2E/specs" SECRET_KEY=$(openssl rand -hex 32) \
  AI_PROVIDER=fake FAKE_AI_STEP_MS=50 PORT=3361 npm start &
node scripts/e2e-api.mjs --base http://127.0.0.1:3361 --jira http://127.0.0.1:3399 --out "$E2E/pdf"
```

### Code map

```
src/lib/planner/                 deterministic sprint planner + deadline what-if (pure, tested)
src/lib/coverage.ts              coverage matrix and CSV
src/lib/spec-diff.ts             v1 ↔ v2 matching, classification and word diff
src/lib/merge-extracted.ts       merges requirements read page range by page range
src/lib/jira/                    Jira payloads (ADF descriptions, labels), change hashes, push plan (pure, tested)
src/lib/tests/                   test case codes and priorities, criterion re-linking, DoD, exit criteria, traceability,
                                 QA CSV, test strategy, sprint stats, Playwright skeletons (pure, tested)
src/lib/risk/                    risk levels and heat map, computed signals, trends, mitigation items, CSV,
                                 the client document's HTML, French/English labels (pure, tested)
src/lib/report/                  sprint report data, French/English labels, page splitting, HTML on the shared page
                                 frame (frame.ts, also used by the risk map), tests and risk pages (pure, tested)
src/server/modules/ai/           Claude Code provider (default), API provider, offline provider, prompts
src/server/modules/jira/         Jira client (retries 429), API calls, connect / discover / preview / dry run / push
src/server/modules/reports/      sprint reports: data, Claude's summary, branding, Chrome PDF printing
src/server/modules/tests/        test plan: drafting job, edits, review, results, DoD, CSV, Playwright zip
src/server/modules/risks/        risk map: project facts, signals, drafting job, register, actions to backlog,
                                 snapshots, client document (preview and PDF), CSV
src/server/modules/<feature>/    specs, backlog, plan, coverage, changes, jobs, projects, settings
src/app/api/**/route.ts          thin handlers through route() (Zod, loopback guard, errors)
src/components/<feature>/        spec, requirements, backlog, tests, team, plan, coverage, risks, jira, reports, changes
scripts/e2e-api.mjs              API checks of the test plan and risk map against a running build
scripts/mock-jira.mjs            in-memory Jira Cloud (REST v3 + Agile 1.0) for the API checks
```
