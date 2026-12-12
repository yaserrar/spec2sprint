'use client';

import * as React from 'react';
import Link from 'next/link';
import { Add, ArrowLeft2, ArrowRight2, CloseCircle, DocumentDownload, MagicStar, TickCircle, Warning2 } from 'iconsax-react';
import { toast } from 'sonner';
import { SecretInput } from '~/components/forms/secret-input';
import { JobProgress } from '~/components/project/job-progress';
import { RelativeTime } from '~/components/shared/relative-time';
import { Button } from '~/components/ui/button';
import { Field, FieldDescription, FieldLabel } from '~/components/ui/field';
import { Input } from '~/components/ui/input';
import { Skeleton } from '~/components/ui/skeleton';
import { Textarea } from '~/components/ui/textarea';
import { isRunning, useJob, useReport, useReportPreview, useRiskMap, useSaveReport, useSummarizeReport, useTestPlan } from '~/hooks/data';
import { getErrorMessage } from '~/lib/api-errors';
import { formatDay } from '~/lib/format';
import { autoIncludeRisks, hasReportRisks } from '~/lib/report/report-risks';
import { isLiveRisk, LEVEL_RANK } from '~/lib/risk/risk-matrix';
import { sprintTestStats } from '~/lib/tests/test-stats';
import { cn } from '~/lib/utils';
import { reportBody, type ReportInput } from '~/schemas/report';
import { apiClient } from '~/services/api';
import type { SprintReportDto } from '~/types';

type Draft = {
  language: 'fr' | 'en';
  demoUrl: string;
  stagingUrl: string;
  accounts: { label: string; login: string; password: string; note: string }[];
  links: { label: string; url: string }[];
  notes: string;
  knownIssues: string;
  done: Record<string, boolean>;
  headline: string;
  summary: string;
  highlights: string[];
  /** The risk page: null = automatic, true / false = forced (test-plan spec §3.8). */
  includeRisks: boolean | null;
};

const draftOf = (r: SprintReportDto): Draft => ({
  language: r.language,
  demoUrl: r.demoUrl,
  stagingUrl: r.stagingUrl,
  accounts: r.accounts,
  links: r.links,
  notes: r.notes,
  knownIssues: r.knownIssues,
  done: Object.fromEntries(r.items.map((i) => [i.id, i.done])),
  headline: r.summary?.headline ?? '',
  summary: r.summary?.summary ?? '',
  highlights: r.summary?.highlights ?? [],
  includeRisks: r.includeRisks,
});

const bodyOf = (d: Draft): ReportInput => ({
  language: d.language,
  demoUrl: d.demoUrl.trim(),
  stagingUrl: d.stagingUrl.trim(),
  accounts: d.accounts,
  links: d.links.map((l) => ({ label: l.label, url: l.url.trim() })),
  notes: d.notes,
  knownIssues: d.knownIssues,
  done: d.done,
  summary: d.headline.trim() || d.summary.trim() || d.highlights.some((h) => h.trim()) ? { headline: d.headline, summary: d.summary, highlights: d.highlights.filter((h) => h.trim()) } : null,
  includeRisks: d.includeRisks,
});

/** One sprint's report: the details only the team knows, the words for the client, a live preview, the PDF. */
export function ReportEditor({ projectId, index }: { projectId: string; index: number }) {
  const report = useReport(projectId, index);
  if (report.isError) return <p className="text-[13px] text-destructive">{getErrorMessage(report.error)}</p>;
  if (!report.data) return <Skeleton className="h-[70vh] rounded-2xl" />;
  // A new form when the report changes on the server (saved, or summarised by Claude).
  return <ReportForm key={report.data.updatedAt ?? 'new'} projectId={projectId} report={report.data} />;
}

function ReportForm({ projectId, report }: { projectId: string; report: SprintReportDto }) {
  const index = report.index;
  const save = useSaveReport(projectId, index);
  const summarize = useSummarizeReport(projectId, index);
  const job = useJob(projectId, 'REPORT_SUMMARY');
  const [draft, setDraft] = React.useState<Draft>(() => draftOf(report));
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [generating, setGenerating] = React.useState(false);
  const initial = React.useMemo(() => JSON.stringify(bodyOf(draftOf(report))), [report]);
  const dirty = JSON.stringify(bodyOf(draft)) !== initial;
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  /** Saves when needed; false when the form has errors. */
  const persist = async (): Promise<boolean> => {
    const parsed = reportBody.safeParse(bodyOf(draft));
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const i of parsed.error.issues) next[i.path.join('.')] ??= i.message;
      setErrors(next);
      toast.error('Some fields need a look.');
      return false;
    }
    setErrors({});
    if (!dirty && report.saved) return true;
    try {
      await save.mutateAsync(parsed.data);
      return true;
    } catch (err) {
      toast.error(getErrorMessage(err));
      return false;
    }
  };

  const draftSummary = async () => {
    if (!(await persist())) return;
    summarize.mutate(undefined, { onError: (e) => toast.error(getErrorMessage(e)) });
  };

  const download = async () => {
    if (!(await persist())) return;
    setGenerating(true);
    try {
      const { blob, fileName } = await apiClient.reports.generatePdf(projectId, index);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast.success('Report generated', { description: fileName });
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setGenerating(false);
    }
  };

  const done = report.items.filter((i) => draft.done[i.id]).length;

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-3">
        <Link href={`/projects/${projectId}/reports`} className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          <ArrowLeft2 className="size-3.5" />
          Sprint reports
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <p className="font-mono text-xs tracking-wider text-brand-muted uppercase">
              Sprint {report.number} of {report.total} · {formatDay(report.start, 'd MMM')} → {formatDay(report.end, 'd MMM')}
            </p>
            <h1 className="text-2xl tracking-tight">{report.name || `Sprint ${report.number}`}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {report.generatedAt ? (
              <span className="text-xs text-subtle-foreground">
                Last PDF <RelativeTime date={report.generatedAt} />
              </span>
            ) : null}
            <Button variant="outline" onClick={() => void persist().then((ok) => ok && toast.success('Saved'))} loading={save.isPending && !generating} disabled={!dirty}>
              Save
            </Button>
            <Button onClick={download} loading={generating}>
              <DocumentDownload className="size-4" />
              Generate the PDF
            </Button>
          </div>
        </div>
      </header>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          <Card title="Language" description="Of the whole report, including Claude’s summary.">
            <div role="radiogroup" aria-label="Report language" className="flex w-fit rounded-lg border bg-fill p-0.5">
              {(['fr', 'en'] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  role="radio"
                  aria-checked={draft.language === l}
                  onClick={() => set('language', l)}
                  className={cn('rounded-md px-3 py-1.5 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring/50', draft.language === l ? 'bg-fill-raised text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground')}
                >
                  {l === 'fr' ? 'Français' : 'English'}
                </button>
              ))}
            </div>
          </Card>

          <Card
            title={`Done in this sprint · ${done}/${report.items.length}`}
            description={report.source === 'jira' ? 'From the statuses in Jira (refreshed each time you open this page). Not done = carried over to the next sprint.' : 'Tick what was done. The rest is shown as carried over to the next sprint.'}
          >
            {report.jiraError ? (
              <p className="flex gap-2 text-[13px] text-warning-muted">
                <Warning2 className="mt-0.5 size-4 shrink-0" />
                Jira couldn’t answer ({report.jiraError}): tick by hand for now.
              </p>
            ) : null}
            <ul className="flex max-h-72 flex-col divide-y overflow-y-auto rounded-xl border bg-fill">
              {report.items.map((i) => {
                const fromJira = report.source === 'jira' && i.jiraKey;
                return (
                  <li key={i.id}>
                    <label className={cn('flex items-center gap-3 px-3.5 py-2 text-[13px]', fromJira ? 'cursor-default' : 'cursor-pointer')}>
                      {fromJira ? (
                        <TickCircle className={cn('size-4 shrink-0', draft.done[i.id] ? 'text-success-muted' : 'text-subtle-foreground/40')} aria-label={draft.done[i.id] ? 'Done' : 'Not done'} />
                      ) : (
                        <input type="checkbox" checked={Boolean(draft.done[i.id])} onChange={(e) => set('done', { ...draft.done, [i.id]: e.target.checked })} className="size-4 shrink-0 accent-brand" />
                      )}
                      <span className="min-w-0 flex-1 truncate text-foreground">{i.title}</span>
                      {i.jiraKey ? <span className="shrink-0 font-mono text-xs text-subtle-foreground">{i.jiraKey}</span> : null}
                      <span className="w-10 shrink-0 text-right font-mono text-xs text-subtle-foreground">{i.points} pt</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </Card>

          <TestsCard projectId={projectId} index={index} deliveredIds={report.items.filter((i) => draft.done[i.id]).map((i) => i.id)} />

          <RiskPageCard projectId={projectId} value={draft.includeRisks} onChange={(v) => set('includeRisks', v)} />

          <Card
            title="For the client"
            description="A headline, a few sentences and the highlights, in plain words. Claude drafts them from what was done and your notes; edit freely."
            aside={
              <Button variant="outline" size="sm" onClick={draftSummary} loading={summarize.isPending} disabled={isRunning(job)}>
                <MagicStar className="size-4" />
                {draft.headline || draft.summary ? 'Draft again' : 'Draft with Claude'}
              </Button>
            }
          >
            <JobProgress job={job} label="Claude is writing the summary" />
            <Field>
              <FieldLabel htmlFor="r-headline">Headline</FieldLabel>
              <Input id="r-headline" value={draft.headline} onChange={(e) => set('headline', e.target.value)} placeholder="What this sprint brought, in one sentence" />
            </Field>
            <Field>
              <FieldLabel htmlFor="r-summary">Summary</FieldLabel>
              <Textarea id="r-summary" rows={4} value={draft.summary} onChange={(e) => set('summary', e.target.value)} placeholder="Two to four sentences for the client" />
            </Field>
            <Field>
              <FieldLabel>Highlights</FieldLabel>
              <div className="flex flex-col gap-2">
                {draft.highlights.map((h, n) => (
                  <div key={n} className="flex gap-2">
                    <Input aria-label={`Highlight ${n + 1}`} value={h} onChange={(e) => set('highlights', draft.highlights.map((x, k) => (k === n ? e.target.value : x)))} />
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove highlight ${n + 1}`} onClick={() => set('highlights', draft.highlights.filter((_, k) => k !== n))}>
                      <CloseCircle className="size-4" />
                    </Button>
                  </div>
                ))}
                {draft.highlights.length < 8 ? (
                  <Button type="button" variant="ghost" size="sm" className="w-fit" onClick={() => set('highlights', [...draft.highlights, ''])}>
                    <Add className="size-4" />
                    Highlight
                  </Button>
                ) : null}
              </div>
              <FieldDescription>Empty: the report lists the main features delivered instead.</FieldDescription>
            </Field>
          </Card>

          <Card title="To try it" description="Each link gets a QR code in the report. Leave empty what doesn’t apply.">
            <div className="grid gap-4 md:grid-cols-2">
              <UrlField id="r-demo" label="Demo (video)" placeholder="https://www.loom.com/share/…" value={draft.demoUrl} onChange={(v) => set('demoUrl', v)} error={errors.demoUrl} />
              <UrlField id="r-staging" label="Pre-production" placeholder="https://staging.example.com" value={draft.stagingUrl} onChange={(v) => set('stagingUrl', v)} error={errors.stagingUrl} />
            </div>
            <Field>
              <FieldLabel>Test accounts</FieldLabel>
              <div className="flex flex-col gap-2">
                {draft.accounts.map((a, n) => (
                  <div key={n} className="grid gap-2 rounded-xl border bg-fill p-2.5 sm:grid-cols-[1fr_1.4fr_1fr_auto]">
                    <Input aria-label={`Account ${n + 1}: profile`} placeholder="Profile (Expert…)" value={a.label} onChange={(e) => set('accounts', draft.accounts.map((x, k) => (k === n ? { ...x, label: e.target.value } : x)))} />
                    <Input aria-label={`Account ${n + 1}: login`} placeholder="Login" value={a.login} onChange={(e) => set('accounts', draft.accounts.map((x, k) => (k === n ? { ...x, login: e.target.value } : x)))} autoComplete="off" />
                    <SecretInput aria-label={`Account ${n + 1}: password`} placeholder="Password" value={a.password} onChange={(e) => set('accounts', draft.accounts.map((x, k) => (k === n ? { ...x, password: e.target.value } : x)))} autoComplete="new-password" />
                    <Button type="button" variant="ghost" size="icon-sm" className="self-center" aria-label={`Remove account ${n + 1}`} onClick={() => set('accounts', draft.accounts.filter((_, k) => k !== n))}>
                      <CloseCircle className="size-4" />
                    </Button>
                    <Input aria-label={`Account ${n + 1}: note`} placeholder="Note (optional): balance, role…" value={a.note} onChange={(e) => set('accounts', draft.accounts.map((x, k) => (k === n ? { ...x, note: e.target.value } : x)))} className="sm:col-span-3" />
                  </div>
                ))}
                <Button type="button" variant="ghost" size="sm" className="w-fit" onClick={() => set('accounts', [...draft.accounts, { label: '', login: '', password: '', note: '' }])}>
                  <Add className="size-4" />
                  Test account
                </Button>
              </div>
              <FieldDescription>Printed in the report as is: use test accounts only. Stored encrypted on this machine.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel>Other links</FieldLabel>
              <div className="flex flex-col gap-2">
                {draft.links.map((l, n) => (
                  <div key={n} className="flex gap-2">
                    <Input aria-label={`Link ${n + 1}: label`} placeholder="TestFlight, APK, Figma…" value={l.label} onChange={(e) => set('links', draft.links.map((x, k) => (k === n ? { ...x, label: e.target.value } : x)))} className="w-2/5" />
                    <Input aria-label={`Link ${n + 1}: address`} placeholder="https://…" value={l.url} onChange={(e) => set('links', draft.links.map((x, k) => (k === n ? { ...x, url: e.target.value } : x)))} aria-invalid={Boolean(errors[`links.${n}.url`]) || undefined} />
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove link ${n + 1}`} onClick={() => set('links', draft.links.filter((_, k) => k !== n))}>
                      <CloseCircle className="size-4" />
                    </Button>
                  </div>
                ))}
                <Button type="button" variant="ghost" size="sm" className="w-fit" onClick={() => set('links', [...draft.links, { label: '', url: '' }])}>
                  <Add className="size-4" />
                  Link
                </Button>
              </div>
            </Field>
          </Card>

          <Card title="Notes" description="Shown on the last page, next to the next sprint.">
            <Field>
              <FieldLabel htmlFor="r-notes">For the client</FieldLabel>
              <Textarea id="r-notes" rows={4} value={draft.notes} onChange={(e) => set('notes', e.target.value)} placeholder="How to test, decisions to take, feedback wanted by…" />
            </Field>
            <Field>
              <FieldLabel htmlFor="r-issues">Known issues</FieldLabel>
              <Textarea id="r-issues" rows={3} value={draft.knownIssues} onChange={(e) => set('knownIssues', e.target.value)} placeholder="What doesn’t work yet, and when it will" />
            </Field>
          </Card>
        </div>

        <Preview projectId={projectId} index={index} dirty={dirty} onSave={() => void persist()} saving={save.isPending} />
      </div>
    </div>
  );
}

function Card({ title, description, aside, children }: { title: string; description?: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-4 rounded-2xl border bg-fill-faint p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-[15px] tracking-tight">{title}</h2>
          {description ? <p className="text-[13px] text-muted-foreground">{description}</p> : null}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

/**
 * What the report will show of the test plan (test-plan spec §3.5): the
 * reviewed cases of the items ticked done, from their last result. Read-only:
 * results are recorded in the test plan.
 */
function TestsCard({ projectId, index, deliveredIds }: { projectId: string; index: number; deliveredIds: string[] }) {
  const plan = useTestPlan(projectId);
  const link = (
    <Button asChild variant="outline" size="sm">
      <Link href={`/projects/${projectId}/tests?view=results&sprint=${index}`}>
        Record results
        <ArrowRight2 className="size-4" />
      </Link>
    </Button>
  );
  if (plan.isError) {
    return (
      <Card title="Tests" aside={link}>
        <p className="text-[13px] text-destructive">{getErrorMessage(plan.error)}</p>
      </Card>
    );
  }
  if (!plan.data) {
    return (
      <Card title="Tests" aside={link}>
        <Skeleton className="h-14 rounded-xl" />
      </Card>
    );
  }
  const cases = plan.data.epics.flatMap((e) => e.items.flatMap((i) => i.cases));
  const stats = sprintTestStats(deliveredIds, cases);
  const exit = plan.data.exit[index] ?? [];
  const met = exit.filter((c) => c.met).length;
  return (
    <Card
      title="Tests"
      description={stats ? 'Reviewed test cases of the items done, from their last result. The report adds a tests page with the exit criteria and the Definition of Done.' : 'No reviewed test case on the items done: the report has no tests page.'}
      aside={link}
    >
      {stats ? (
        <>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Passed" value={`${stats.passed}/${stats.total}`} tone="text-success-muted" />
            <Stat label="Failed" value={String(stats.failed)} tone={stats.failed ? 'text-danger-muted' : undefined} />
            <Stat label="Blocked" value={String(stats.blocked)} tone={stats.blocked ? 'text-warning-muted' : undefined} />
            <Stat label="Not run" value={String(stats.notRun)} />
          </dl>
          {exit.length ? (
            <p className={cn('flex items-center gap-2 text-[13px]', met === exit.length ? 'text-success-muted' : 'text-warning-muted')}>
              {met === exit.length ? <TickCircle className="size-4 shrink-0" /> : <Warning2 className="size-4 shrink-0" />}
              Exit criteria: {met} of {exit.length} met
            </p>
          ) : null}
        </>
      ) : null}
    </Card>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-xl border bg-fill px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn('font-mono text-[15px] text-foreground', tone)}>{value}</dd>
    </div>
  );
}

const RISK_PAGE_OPTIONS: { value: boolean | null; label: string }[] = [
  { value: null, label: 'Auto' },
  { value: true, label: 'On' },
  { value: false, label: 'Off' },
];

/** The risk page (test-plan spec §3.8): automatic, forced on or off, and what it will show. */
function RiskPageCard({ projectId, value, onChange }: { projectId: string; value: boolean | null; onChange: (v: boolean | null) => void }) {
  const map = useRiskMap(projectId);
  const risks = map.data?.risks ?? [];
  const high = risks.filter((r) => r.clientVisible && isLiveRisk(r.status) && LEVEL_RANK[r.level] >= LEVEL_RANK.HIGH).length;
  const content = 'the heat map, what moved since the last snapshot, the main risks with their owner, the client’s open decisions and the risks that occurred';
  const explain = (): string => {
    if (value === false) return 'Not shown.';
    if (value === null && !autoIncludeRisks(risks)) return 'Auto: not shown, as no open High or Critical risk is visible to the client.';
    if (!hasReportRisks(risks)) return 'Nothing to show: no reviewed, client-visible risk is open or occurred.';
    return value === null
      ? `Auto: shown, as ${high} open High or Critical ${high === 1 ? 'risk is' : 'risks are'} visible to the client. It has ${content}.`
      : `Shown, after the summary: ${content}.`;
  };
  return (
    <Card title="Risk page" description="Reviewed, client-visible risks only.">
      <div role="radiogroup" aria-label="Risk page" className="flex w-fit rounded-lg border bg-fill p-0.5">
        {RISK_PAGE_OPTIONS.map((o) => (
          <button
            key={o.label}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            onClick={() => onChange(o.value)}
            className={cn('rounded-md px-3 py-1.5 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring/50', value === o.value ? 'bg-fill-raised text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground')}
          >
            {o.label}
          </button>
        ))}
      </div>
      {map.isError ? (
        <p className="text-[13px] text-destructive">{getErrorMessage(map.error)}</p>
      ) : map.data ? (
        <p className="text-[13px] text-muted-foreground">{explain()}</p>
      ) : (
        <Skeleton className="h-4 w-2/3" />
      )}
    </Card>
  );
}

function UrlField({ id, label, placeholder, value, onChange, error }: { id: string; label: string; placeholder: string; value: string; onChange: (v: string) => void; error?: string }) {
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input id={id} type="url" inputMode="url" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-invalid={Boolean(error) || undefined} />
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </Field>
  );
}

/** The report exactly as it will print (landscape pages, scaled to the column). */
function Preview({ projectId, index, dirty, onSave, saving }: { projectId: string; index: number; dirty: boolean; onSave: () => void; saving: boolean }) {
  const preview = useReportPreview(projectId, index);
  const box = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(0);
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const html = preview.data ?? '';
  const pages = (html.match(/<section class="page/g) ?? []).length || 1;
  const PAGE_W = 1123;
  const PAGE_H = 794;
  const GAP = 24;
  const height = pages * (PAGE_H + GAP);
  const scale = width ? width / PAGE_W : 0;
  // A dark backdrop between the pages, whatever the app's theme (the frame paints its own canvas).
  const doc = html.replace('</head>', `<style>:root{color-scheme:dark}html,body{background:#16171b!important}.page{margin:0 0 ${GAP}px}</style></head>`);

  return (
    <aside className="flex min-w-0 flex-col gap-2 xl:sticky xl:top-2 xl:self-start">
      <div className="flex items-center justify-between gap-3 text-xs text-subtle-foreground">
        <span>
          Preview · {pages} page{pages === 1 ? '' : 's'}
        </span>
        {dirty ? (
          <Button variant="ghost" size="sm" className="h-7" onClick={onSave} loading={saving}>
            Save to update the preview
          </Button>
        ) : null}
      </div>
      <div ref={box} className="relative max-h-[calc(100vh-7rem)] overflow-y-auto overflow-x-hidden rounded-xl border bg-[#16171b]">
        {!html ? (
          <Skeleton className="aspect-[297/210] w-full" />
        ) : (
          <div style={{ height: height * scale }}>
            <iframe
              title="Report preview"
              srcDoc={doc}
              sandbox=""
              style={{ width: PAGE_W, height, transform: `scale(${scale})`, transformOrigin: '0 0', border: 0, display: 'block' }}
            />
          </div>
        )}
      </div>
    </aside>
  );
}
