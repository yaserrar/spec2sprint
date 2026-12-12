'use client';

import * as React from 'react';
import Link from 'next/link';
import { ArrowDown2, ArrowRotateRight, ClipboardTick, ExportSquare, InfoCircle, Link21, Send2, TickCircle, Warning2 } from 'iconsax-react';
import { toast } from 'sonner';
import { SecretInput } from '~/components/forms/secret-input';
import { JobProgress } from '~/components/project/job-progress';
import { StepHeader } from '~/components/project/step-header';
import { stepLabel } from '~/constants/steps';
import { ConfirmButton } from '~/components/shared/confirm-button';
import { RelativeTime } from '~/components/shared/relative-time';
import { Button } from '~/components/ui/button';
import { Field, FieldDescription, FieldError, FieldLabel } from '~/components/ui/field';
import { Input } from '~/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select';
import { Skeleton } from '~/components/ui/skeleton';
import { Switch } from '~/components/ui/switch';
import {
  isRunning,
  useConnectJira,
  useDisconnectJira,
  useJira,
  useJiraBoards,
  useJiraOptions,
  useJiraPreview,
  useJiraProjects,
  useJob,
  usePushToJira,
  useSetJiraTarget,
  useTestPlan,
} from '~/hooks/data';
import { getErrorMessage } from '~/lib/api-errors';
import { plural } from '~/lib/format';
import { cn } from '~/lib/utils';
import type { JiraConnectionDto, JiraPreviewDto, JiraResult } from '~/types';

const TOKEN_URL = 'https://id.atlassian.com/manage-profile/security/api-tokens';
const FREE_JIRA_URL = 'https://www.atlassian.com/software/jira/free';

/**
 * Step 9 (spec §3.7): connect a Jira site, choose the project and board,
 * preview, dry run, push. Pushing again updates what changed: nothing is
 * created twice, nothing is deleted.
 */
export function JiraView({ projectId }: { projectId: string }) {
  const jira = useJira(projectId);
  const job = useJob(projectId, 'JIRA_PUSH');
  const conn = jira.data?.connection ?? null;
  const ready = Boolean(conn?.project && conn.board && conn.tokenReadable);

  return (
    <div className="flex flex-col gap-5">
      <StepHeader
        step={stepLabel('jira')}
        title="Push to Jira"
        description="Epics, stories and tasks with their acceptance criteria, reviewed test cases and points, then the sprints of the plan. Pushing again updates what changed: nothing is created twice, nothing is deleted."
      />
      {!jira.data ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : (
        <>
          <ConnectionSection projectId={projectId} conn={conn} />
          {conn?.tokenReadable ? <TargetSection key={`${conn.project?.key}-${conn.board?.id}`} projectId={projectId} conn={conn} /> : null}
          {ready && conn ? <PushSection projectId={projectId} conn={conn} running={isRunning(job)} /> : null}
          <JobProgress job={job} label="Talking to Jira" />
          {conn?.lastPush ? <ResultsSection projectId={projectId} conn={conn} running={isRunning(job)} /> : null}
        </>
      )}
    </div>
  );
}

function Section({ title, description, children, aside }: { title: string; description?: React.ReactNode; children: React.ReactNode; aside?: React.ReactNode }) {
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

// ─── 1. Connection ──────────────────────────────────────────────────────────

function ConnectionSection({ projectId, conn }: { projectId: string; conn: JiraConnectionDto | null }) {
  const [editing, setEditing] = React.useState(!conn || !conn.tokenReadable);
  const disconnect = useDisconnectJira(projectId);
  const host = conn ? new URL(conn.siteUrl).host : '';

  if (conn && !editing) {
    return (
      <Section
        title="Jira site"
        aside={
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
              Change
            </Button>
            <ConfirmButton
              label="Disconnect"
              title="Disconnect Jira?"
              description="The app forgets the site, the token and which issues it created. Nothing is deleted in Jira, but a new push would create everything again."
              confirmLabel="Disconnect"
              pending={disconnect.isPending}
              onConfirm={() => disconnect.mutateAsync(undefined).then(() => toast.success('Jira disconnected'))}
            />
          </div>
        }
      >
        <p className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
          <TickCircle className="size-4 text-success-muted" />
          Connected to
          <a href={conn.siteUrl} target="_blank" rel="noreferrer" className="text-foreground underline-offset-4 hover:underline">
            {host}
          </a>
          as <span className="text-foreground">{conn.accountName ?? conn.email}</span>
        </p>
      </Section>
    );
  }
  return <ConnectionForm projectId={projectId} conn={conn} onDone={() => setEditing(false)} onCancel={conn?.tokenReadable ? () => setEditing(false) : undefined} />;
}

function ConnectionForm({ projectId, conn, onDone, onCancel }: { projectId: string; conn: JiraConnectionDto | null; onDone: () => void; onCancel?: () => void }) {
  const connect = useConnectJira(projectId);
  const [siteUrl, setSiteUrl] = React.useState(conn?.siteUrl ?? '');
  const [email, setEmail] = React.useState(conn?.email ?? '');
  const [apiToken, setApiToken] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const keepToken = Boolean(conn?.tokenReadable);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await connect.mutateAsync({ siteUrl, email, apiToken });
      toast.success('Connected to Jira');
      onDone();
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <Section
      title="Connect your Jira site"
      description={
        <>
Jira Cloud with your account email and an API token. The token is stored encrypted on this machine and never sent back to the browser.
        </>
      }
    >
      <form onSubmit={submit} noValidate className="grid gap-4 md:grid-cols-3">
        <Field>
          <FieldLabel htmlFor="jira-site">Site</FieldLabel>
          <Input id="jira-site" value={siteUrl} onChange={(e) => setSiteUrl(e.target.value)} placeholder="https://acme.atlassian.net" autoComplete="url" />
        </Field>
        <Field>
          <FieldLabel htmlFor="jira-email">Email</FieldLabel>
          <Input id="jira-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" autoComplete="email" />
        </Field>
        <Field>
          <FieldLabel htmlFor="jira-token">API token</FieldLabel>
          <SecretInput id="jira-token" value={apiToken} onChange={(e) => setApiToken(e.target.value)} placeholder={keepToken ? 'Saved: leave empty to keep it' : 'Paste the token'} autoComplete="off" />
        </Field>
        <TokenHelp open={!conn} className="md:col-span-3" />
        <div className="flex flex-col gap-2 md:col-span-3">
          {error ? <FieldError errors={[{ message: error }]} /> : null}
          <div className="flex gap-2">
            <Button type="submit" loading={connect.isPending} disabled={!siteUrl.trim() || !email.trim() || (!apiToken.trim() && !keepToken)}>
              <Link21 className="size-4" />
              {conn ? 'Save' : 'Connect'}
            </Button>
            {onCancel ? (
              <Button type="button" variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
            ) : null}
          </div>
        </div>
      </form>
    </Section>
  );
}

const ext = (href: string, label: string) => (
  <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-foreground underline underline-offset-4">
    {label}
    <ExportSquare className="size-3" />
  </a>
);

/** Step-by-step help for the API token, in the connection form (open until a site is connected). */
function TokenHelp({ open, className }: { open: boolean; className?: string }) {
  return (
    <details className={cn('group rounded-xl border bg-fill px-4 py-3 text-[13px]', className)} open={open}>
      <summary className="flex cursor-pointer list-none items-center gap-2 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        <InfoCircle className="size-4 shrink-0 text-brand-muted" />
        How do I get an API token?
        <ArrowDown2 className="ml-auto size-3.5 shrink-0 text-subtle-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="mt-3 grid gap-5 text-muted-foreground lg:grid-cols-2">
        <ol className="flex flex-col gap-2 pl-5">
          <li className="list-decimal">Signed in to Atlassian, open {ext(TOKEN_URL, 'your API tokens')}.</li>
          <li className="list-decimal">
            Click <span className="text-foreground">Create API token</span>. Not “with scopes”: those tokens go through another Atlassian address and won’t work here.
          </li>
          <li className="list-decimal">Name it (Spec2Sprint), pick an expiry (up to a year), then <span className="text-foreground">Create</span>.</li>
          <li className="list-decimal">
            Click <span className="text-foreground">Copy</span> and paste it above. Atlassian shows it only once: lost, just create another.
          </li>
        </ol>
        <dl className="flex flex-col gap-2.5">
          <div>
            <dt className="text-foreground">Site</dt>
            <dd>The address you open Jira at, like https://yourteam.atlassian.net.</dd>
          </div>
          <div>
            <dt className="text-foreground">Email</dt>
            <dd>The email of the Atlassian account that created the token.</dd>
          </div>
          <div>
            <dt className="text-foreground">No Jira site to try it on?</dt>
            <dd>Create a {ext(FREE_JIRA_URL, 'free one')}, then a project from the Scrum template: nothing in your real projects is touched.</dd>
          </div>
          <div>
            <dt className="text-foreground">“Jira refused the email and API token”</dt>
            <dd>The email isn’t the token’s account, the token was cut when copied, or it expired. Create a new one.</dd>
          </div>
        </dl>
      </div>
    </details>
  );
}

// ─── 2. Project and board ───────────────────────────────────────────────────

function TargetSection({ projectId, conn }: { projectId: string; conn: JiraConnectionDto }) {
  const [editing, setEditing] = React.useState(!conn.project);
  const projects = useJiraProjects(projectId, editing);
  const [projectKey, setProjectKey] = React.useState<string | null>(conn.project?.key ?? null);
  const boards = useJiraBoards(projectId, editing ? projectKey : null);
  const [boardId, setBoardId] = React.useState<number | null>(conn.board?.id ?? null);
  const save = useSetJiraTarget(projectId);
  const [error, setError] = React.useState<string | null>(null);
  const pushed = conn.mapped.epics + conn.mapped.items;
  const otherProject = conn.project && projectKey && projectKey !== conn.project.key;

  if (!editing && conn.project && conn.board) {
    return (
      <Section
        title="Project and board"
        aside={
          <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
            Change
          </Button>
        }
      >
        <dl className="grid gap-3 text-[13px] sm:grid-cols-3">
          <Fact label="Project" value={`${conn.project.name} (${conn.project.key})`} />
          <Fact label="Board" value={conn.board.name} />
          <Fact label="Story points" value={conn.storyPointsFieldId ? `Sent to ${conn.storyPointsFieldId}` : 'No field found: not sent'} warn={!conn.storyPointsFieldId} />
        </dl>
      </Section>
    );
  }

  const submit = async () => {
    if (!projectKey || !boardId) return;
    setError(null);
    try {
      await save.mutateAsync({ projectKey, boardId });
      toast.success('Jira project saved');
      setEditing(false);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <Section title="Project and board" description="Items go to the project; the plan’s sprints are created on the board, which must have sprints (a Scrum board).">
      <div className="grid gap-4 md:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="jira-project">Jira project</FieldLabel>
          <Select
            value={projectKey ?? ''}
            onValueChange={(v) => {
              setProjectKey(v);
              setBoardId(null);
            }}
            disabled={!projects.data}
          >
            <SelectTrigger id="jira-project" className="w-full">
              <SelectValue placeholder={projects.isError ? 'Couldn’t load the projects' : projects.data ? 'Choose a project' : 'Loading…'} />
            </SelectTrigger>
            <SelectContent position="popper" className="max-h-72">
              {projects.data?.projects.map((p) => (
                <SelectItem key={p.key} value={p.key}>
                  {p.name} ({p.key})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {projects.isError ? <FieldError errors={[{ message: getErrorMessage(projects.error) }]} /> : null}
        </Field>
        <Field>
          <FieldLabel htmlFor="jira-board">Board</FieldLabel>
          <Select value={boardId ? String(boardId) : ''} onValueChange={(v) => setBoardId(Number(v))} disabled={!projectKey || !boards.data}>
            <SelectTrigger id="jira-board" className="w-full">
              <SelectValue placeholder={!projectKey ? 'Choose a project first' : boards.data ? (boards.data.boards.length ? 'Choose a board' : 'No board in this project') : 'Loading…'} />
            </SelectTrigger>
            <SelectContent position="popper" className="max-h-72">
              {boards.data?.boards.map((b) => (
                <SelectItem key={b.id} value={String(b.id)} disabled={!b.sprints}>
                  {b.name}
                  {b.sprints ? '' : ' · no sprints'}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription>
            Issue types (Epic, Story, Task) and the story points field are found automatically. A board without sprints? In Jira, turn on <span className="text-foreground">Sprints</span> in the project settings (Features), or create the project from the <span className="text-foreground">Scrum</span> template.
          </FieldDescription>
        </Field>
      </div>
      {otherProject && pushed ? (
        <p className="flex gap-2 text-[13px] text-warning-muted">
          <Warning2 className="mt-0.5 size-4 shrink-0" />
          The {plural(pushed, 'issue')} already pushed to {conn.project!.key} stay there; pushing to {projectKey} creates everything again.
        </p>
      ) : null}
      {error ? <FieldError errors={[{ message: error }]} /> : null}
      <div className="flex gap-2">
        <Button onClick={submit} loading={save.isPending} disabled={!projectKey || !boardId}>
          Save
        </Button>
        {conn.project ? (
          <Button variant="ghost" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        ) : null}
      </div>
    </Section>
  );
}

function Fact({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-subtle-foreground">{label}</dt>
      <dd className={cn('truncate', warn ? 'text-warning-muted' : 'text-foreground')}>{value}</dd>
    </div>
  );
}

// ─── 3. Preview, dry run and push ───────────────────────────────────────────

function PushSection({ projectId, conn, running }: { projectId: string; conn: JiraConnectionDto; running: boolean }) {
  const preview = useJiraPreview(projectId, true);
  const push = usePushToJira(projectId);
  const [confirmed, setConfirmed] = React.useState(false);
  const p = preview.data;

  const start = async (dryRun: boolean) => {
    try {
      await push.mutateAsync({ dryRun, confirmUncovered: confirmed });
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  if (!p) return preview.isError ? <Section title="Preview">{<FieldError errors={[{ message: getErrorMessage(preview.error) }]} />}</Section> : <Skeleton className="h-40 rounded-2xl" />;
  const work = p.counts.epics.CREATE + p.counts.epics.UPDATE + p.counts.items.CREATE + p.counts.items.UPDATE + p.counts.sprints.CREATE + p.counts.sprints.UPDATE + p.moves;
  const blocked = p.uncovered.length > 0 && !confirmed;

  return (
    <Section
      title="Preview"
      description={`What a push to ${conn.project!.key} would do now. The dry run checks access, issue types, fields and the board in Jira without changing anything.`}
    >
      <TestCasesOption projectId={projectId} conn={conn} withoutTests={p.withoutTests} running={running} />
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Counts label="Epics" c={p.counts.epics} />
        <Counts label="Stories and tasks" c={p.counts.items} />
        <Counts label="Sprints" c={p.counts.sprints} extra={p.moves ? `${plural(p.moves, 'item')} to move into ${p.moves === 1 ? 'its sprint' : 'their sprints'}` : undefined} />
      </dl>
      {p.planIssue ? (
        <p className="flex gap-2 text-[13px] text-warning-muted">
          <Warning2 className="mt-0.5 size-4 shrink-0" />
          No sprints to push: {p.planIssue}
        </p>
      ) : null}
      {p.uncovered.length ? (
        <label className="flex cursor-pointer gap-2.5 rounded-xl border border-warning/30 bg-warning-subtle px-3.5 py-3 text-[13px] text-warning-muted">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-brand" />
          <span>
            {plural(p.uncovered.length, 'requirement isn’t', 'requirements aren’t')} covered by any item ({p.uncovered.slice(0, 6).map((r) => r.code).join(', ')}
            {p.uncovered.length > 6 ? '…' : ''}). Push anyway: {p.uncovered.length === 1 ? 'it was' : 'they were'} left out on purpose.
          </span>
        </label>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" onClick={() => start(true)} loading={push.isPending && push.variables?.dryRun} disabled={running}>
          Dry run
        </Button>
        <Button variant={work ? 'default' : 'outline'} onClick={() => start(false)} loading={push.isPending && !push.variables?.dryRun} disabled={running || blocked}>
          <Send2 className="size-4" />
          {work ? 'Push to Jira' : 'Push again'}
        </Button>
        {!work ? <span className="text-[13px] text-subtle-foreground">Everything here is in Jira already. Pushing again re-creates issues deleted there.</span> : null}
      </div>
    </Section>
  );
}

/**
 * "Push test cases in descriptions" (test-plan spec §7.1): reviewed cases of
 * active items go into a "Test cases" section of each issue. Flipping it
 * changes those descriptions, so the preview counts the items as updates.
 * Items with no reviewed case are an info line, never a blocker.
 */
function TestCasesOption({ projectId, conn, withoutTests, running }: { projectId: string; conn: JiraConnectionDto; withoutTests: number; running: boolean }) {
  const options = useJiraOptions(projectId);
  const plan = useTestPlan(projectId);
  const on = options.isPending ? options.variables.pushTestCases : conn.pushTestCases;
  const reviewed = plan.data?.counts.reviewed ?? null;

  const toggle = (pushTestCases: boolean) =>
    options.mutate(
      { pushTestCases },
      {
        onSuccess: () => toast.success(pushTestCases ? 'Reviewed test cases go into the descriptions' : 'Test cases left out of the descriptions'),
        onError: (err) => toast.error(getErrorMessage(err)),
      },
    );

  return (
    <div className="flex flex-col gap-3 rounded-xl border bg-fill px-4 py-3">
      <div className="flex items-start justify-between gap-4">
        <label htmlFor="jira-push-tests" className="flex min-w-0 cursor-pointer flex-col gap-0.5">
          <span className="flex items-center gap-2 text-[13px] text-foreground">
            <ClipboardTick className="size-4 shrink-0 text-brand-muted" />
            Push test cases in descriptions
          </span>
          <span className="text-xs text-subtle-foreground">
            {on
              ? `A “Test cases” section after the acceptance criteria: steps and expected result of ${reviewed === null ? 'each reviewed case' : plural(reviewed, 'reviewed case')}. Results stay here, in the test plan.`
              : 'Off: descriptions carry the acceptance criteria only. The cases stay in the test plan and its CSV.'}
          </span>
        </label>
        <Switch id="jira-push-tests" checked={on} onCheckedChange={toggle} disabled={options.isPending || running} />
      </div>
      {on && withoutTests ? (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
          <InfoCircle className="size-4 shrink-0 text-brand-muted" />
          {plural(withoutTests, 'item has', 'items have')} no reviewed test case.
          <Link href={`/projects/${projectId}/tests`} className="text-foreground underline-offset-4 hover:underline">
            Open the test plan
          </Link>
        </p>
      ) : null}
    </div>
  );
}

function Counts({ label, c, extra }: { label: string; c: JiraPreviewDto['counts']['items']; extra?: string }) {
  const parts = [c.CREATE ? `${c.CREATE} new` : null, c.UPDATE ? `${c.UPDATE} to update` : null, c.UNCHANGED ? `${c.UNCHANGED} unchanged` : null, c.SKIP ? `${c.SKIP} skipped` : null].filter(Boolean);
  return (
    <div className="flex flex-col gap-1 rounded-xl border bg-fill px-4 py-3">
      <dt className="text-xs text-subtle-foreground">{label}</dt>
      <dd className="font-mono text-lg tabular-nums text-foreground">{c.CREATE + c.UPDATE + c.UNCHANGED}</dd>
      <dd className="text-xs text-subtle-foreground">{parts.join(' · ') || 'nothing'}</dd>
      {extra ? <dd className="text-xs text-subtle-foreground">{extra}</dd> : null}
    </div>
  );
}

// ─── 4. Results ─────────────────────────────────────────────────────────────

const ACTION: Record<JiraResult['action'], string> = { CREATE: 'Create', UPDATE: 'Update', UNCHANGED: 'Unchanged', SKIP: 'Skip', MOVE: 'Move' };
const TYPE: Record<JiraResult['localType'], string> = { EPIC: 'Epic', ITEM: 'Item', SPRINT: 'Sprint' };

function ResultsSection({ projectId, conn, running }: { projectId: string; conn: JiraConnectionDto; running: boolean }) {
  const report = conn.lastPush!;
  const push = usePushToJira(projectId);
  const failed = report.results.filter((r) => r.status === 'FAILED');
  const done = report.results.filter((r) => r.status === 'OK' && (r.action === 'CREATE' || r.action === 'UPDATE')).length;
  const planned = report.results.filter((r) => r.status === 'PLANNED').length;
  const [showAll, setShowAll] = React.useState(false);
  const rows = showAll ? report.results : failed;

  const retry = async (only: string[]) => {
    try {
      await push.mutateAsync({ dryRun: false, confirmUncovered: true, only });
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  return (
    <Section
      title={report.dryRun ? 'Last dry run' : 'Last push'}
      description={
        <>
          <RelativeTime date={report.at} />
          {' · '}
          {report.dryRun
            ? `${plural(planned, 'change')} would be made. Nothing was changed in Jira.`
            : `${plural(done, 'issue or sprint', 'issues or sprints')} created or updated${failed.length ? `, ${failed.length} failed` : ''}.`}
        </>
      }
      aside={
        failed.length && !report.dryRun ? (
          <Button variant="outline" size="sm" onClick={() => retry(failed.map((f) => `${f.localType}:${f.localId}`))} loading={push.isPending} disabled={running}>
            <ArrowRotateRight className="size-4" />
            Retry {failed.length === 1 ? 'it' : `all ${failed.length}`}
          </Button>
        ) : null
      }
    >
      {report.checks.length ? (
        <ul className="flex flex-col gap-1.5 text-[13px]">
          {report.checks.map((c) => (
            <li key={c.label} className="flex gap-2">
              {c.ok ? <TickCircle className="mt-0.5 size-4 shrink-0 text-success-muted" /> : <Warning2 className="mt-0.5 size-4 shrink-0 text-danger-muted" />}
              <span className="min-w-0">
                <span className="text-foreground">{c.label}</span> <span className={c.ok ? 'text-muted-foreground' : 'text-danger-muted'}>{c.detail}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {rows.length ? (
        <ul className="relative flex max-h-112 flex-col divide-y overflow-y-auto rounded-xl border bg-fill" aria-label={showAll ? 'Every result' : 'Failures'}>
          {rows.map((r) => (
            <li key={`${r.localType}:${r.localId}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5 text-[13px]">
              <span className="w-12 shrink-0 text-xs text-subtle-foreground">{TYPE[r.localType]}</span>
              <span className="min-w-36 flex-1 truncate text-foreground">{r.title}</span>
              <span className={cn('shrink-0 text-xs', r.status === 'FAILED' ? 'text-danger-muted' : 'text-subtle-foreground')}>
                {ACTION[r.action]}
                {r.status === 'FAILED' ? ' failed' : r.status === 'PLANNED' ? ' (planned)' : ''}
              </span>
              {r.jiraKey && r.localType !== 'SPRINT' ? (
                <a href={`${conn.siteUrl}/browse/${r.jiraKey}`} target="_blank" rel="noreferrer" className="flex shrink-0 items-center gap-1 font-mono text-xs text-brand-muted hover:underline">
                  {r.jiraKey}
                  <ExportSquare className="size-3" />
                </a>
              ) : null}
              {r.status === 'FAILED' && !report.dryRun ? (
                <Button variant="ghost" size="sm" className="h-7 shrink-0" onClick={() => retry([`${r.localType}:${r.localId}`])} disabled={running || push.isPending}>
                  Retry
                </Button>
              ) : null}
              {r.error ? <p className={cn('basis-full pl-15 text-xs', r.status === 'FAILED' ? 'text-danger-muted' : 'text-subtle-foreground')}>{r.error}</p> : null}
            </li>
          ))}
        </ul>
      ) : !report.dryRun ? (
        <p className="flex gap-2 text-[13px] text-success-muted">
          <TickCircle className="mt-0.5 size-4 shrink-0" />
          Everything went through.
        </p>
      ) : null}
      <Button variant="ghost" size="sm" className="w-fit" onClick={() => setShowAll((v) => !v)}>
        {showAll ? (failed.length ? 'Show failures only' : 'Hide the list') : `Show all ${report.results.length} lines`}
      </Button>
    </Section>
  );
}
