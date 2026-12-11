<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Project rules
- Design: `../docs/specs/spec2sprint-spec.md` (the V1 spec; code comments cite it as `spec §x.y`). The README describes the app as it is today.
- Test plan and risk map: `../docs/specs/spec2sprint-test-plan-and-risks.md` (the test-plan spec). Code comments cite it as `test-plan spec §x.y`, never as `spec §x.y`: its section numbers differ from the V1 spec's (there §3.7 is risks, in V1 it's Jira). Pure logic in `src/lib/tests` and `src/lib/risk`; `tests` and `risks` are optional steps (`STEPS` in `src/constants/steps.ts`): `nextStep()` skips them, and step pages take their number from `stepLabel()`. Sprint reports and the risk map print on the shared page frame `src/lib/report/frame.ts`; the golden files in `src/lib/report/__snapshots__` must stay byte-identical unless a change to the report is intended.
- Principle: **AI reads and writes, code decides.** Claude extracts requirements and drafts items (`src/server/modules/ai`); the sprint planner (`src/lib/planner`), coverage (`src/lib/coverage.ts`) and the spec diff (`src/lib/spec-diff.ts`) are pure, deterministic and unit-tested. Never put AI calls in them.
- Layers: `src/server/modules/<feature>/*.service.ts` hold the logic, `src/app/api/**/route.ts` stay thin and go through `route()` (`src/server/http/route.ts`: Zod, loopback-only guard, error mapping), `src/server/presenters.ts` turns rows into DTOs (`src/types`), Zod schemas in `src/schemas` are shared by forms and routes, `src/services/api` → `src/hooks/data.ts` on the client (React Query).
- AI: by default Claude Code through the Agent SDK with the user's own login (subscription), never an API key (`claude-code.provider.ts`: structured output, Read as the only tool for the PDF, no tool otherwise). `AI_PROVIDER=anthropic` uses the API (`zodOutputFormat`, the PDF as a cached document block); `AI_PROVIDER=fake` gives deterministic offline output. Every AI step must work with all three, with one retry on invalid output.
- Jira (spec §3.7, §7): `src/lib/jira` is pure (payloads, hashes, what to create or update); `src/server/modules/jira` does the calls (REST v3 + Agile 1.0, `/search/jql`, bulk create ≤ 50, Basic auth with an encrypted token from `src/server/config/secrets.ts`). Pushes are idempotent through `JiraMapping`; never delete anything in Jira (descoped = a label). Test against a mock Jira, not a real site.
- Sprint reports: `src/lib/report` builds the report as fixed landscape A4 pages of HTML (pure, every text escaped, links http(s) only); `src/server/modules/reports` gathers the data (done = Jira's status category when pushed, else ticked by hand), embeds fonts, logo and QR codes, and prints with Chrome (`playwright-core`, channel "chrome"). The preview is the same HTML in a sandboxed srcdoc frame. Generating freezes the data in `snapshot`. Test accounts are encrypted.
- Long AI steps run as background jobs (`src/server/modules/jobs`); the UI follows them with `useJob`.
- UI: Raycast-style, light and dark (next-themes, class on `<html>`, dark by default, toggle in the header). Colours from tokens in `src/app/globals.css` only. shadcn components in `src/components/ui`.
- Icons: `iconsax-react` only (Bulk variant through `scripts/patch-iconsax.mjs`). Never lucide.
- Dates: never a native date input; use `~/components/shared/date-picker` (Popover + Calendar). Plan dates are calendar days (`yyyy-mm-dd`), computed in UTC in `src/lib/planner/dates.ts`.
- Dialogs and sheets must fit at 375 px with no sideways scroll. Absolutely positioned elements (`sr-only` too) need a positioned ancestor inside scroll areas, or they widen the page.
- Prisma 7 + SQLite (`@prisma/adapter-better-sqlite3`): import from `~/generated/prisma/client`. Enums and JSON are `String` columns validated with Zod.
- The spec is client data: never log its contents. Demos use the made-up specs in `samples/` (`npm run sample` rebuilds them).
- Don't commit or push unless the user asks. Never delete `data/` unless explicitly asked.
- Before finishing: `npm run typecheck`, `npm run lint`, `npm test`.
