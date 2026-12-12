'use client';

import * as React from 'react';
import Link from 'next/link';
import { ArrowDown2, ClipboardText, Danger, DocumentDownload, DocumentText, InfoCircle, MagicStar, Lock, TickCircle } from 'iconsax-react';
import { toast } from 'sonner';
import { JobProgress } from '~/components/project/job-progress';
import { StepHeader } from '~/components/project/step-header';
import { confirm } from '~/components/shared/confirm-dialog';
import { EmptyState } from '~/components/shared/empty-state';
import { RelativeTime } from '~/components/shared/relative-time';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '~/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '~/components/ui/dropdown-menu';
import { Skeleton } from '~/components/ui/skeleton';
import { stepLabel } from '~/constants/steps';
import { isRunning, useGenerateRisks, useJob, useProject, useReviewRisks, useRiskBaseline, useRiskMap } from '~/hooks/data';
import { getErrorMessage, isApiError } from '~/lib/api-errors';
import { formatDay } from '~/lib/format';
import { cn } from '~/lib/utils';
import type { Language } from '~/schemas/tests';
import { apiClient } from '~/services/api';
import type { RiskDto, RiskMapDto } from '~/types';
import { ClientDocumentSheet } from './client-document-sheet';
import { cellCodes, HeatMap, type CellFilter, type HeatView } from './heat-map';
import { RiskDocuments, RiskEvolution } from './risk-history';
import { useReturnFocus } from '~/hooks/use-return-focus';
import { RiskRegister } from './risk-register';
import { RiskSheet } from './risk-sheet';
import { SignalsStrip } from './signals-strip';

const DESCRIPTION = 'The risk register for kickoff and each steering committee: probability and impact, who owns each risk, and the actions that reduce it.';

const languageKey = (projectId: string) => `spec2sprint:risk-language:${projectId}`;
const subscribeStorage = (onChange: () => void) => {
  window.addEventListener('storage', onChange);
  return () => window.removeEventListener('storage', onChange);
};

/**
 * The language of the computed text (test-plan spec §13, open question 1):
 * French by default, set by the draft dialog. Remembered in this browser per
 * project, so the signals added after a reload match the drafted risks.
 */
function useRiskLanguage(projectId: string) {
  const key = languageKey(projectId);
  const stored = React.useSyncExternalStore(subscribeStorage, () => window.localStorage.getItem(key), () => null);
  const language: Language = stored === 'en' ? 'en' : 'fr';
  const setLanguage = (next: Language) => {
    window.localStorage.setItem(key, next);
    // `storage` only fires in other tabs: tell this one too.
    window.dispatchEvent(new StorageEvent('storage', { key }));
  };
  return [language, setLanguage] as const;
}

/**
 * The risk map step (test-plan spec §8.2): what code finds, the heat map, the
 * register with its sheet, mitigation actions, the evolution across snapshots,
 * and the client document for kickoff and each COPIL.
 */
export function RiskMapView({ projectId }: { projectId: string }) {
  const project = useProject(projectId).data;
  const [language, setLanguage] = useRiskLanguage(projectId);
  const map = useRiskMap(projectId, language);
  const job = useJob(projectId, 'RISKS');
  const generate = useGenerateRisks(projectId);
  const [aiError, setAiError] = React.useState<string | null>(null);
  const [drafting, setDrafting] = React.useState(false);

  const start = (lang: Language) => {
    setLanguage(lang);
    setAiError(null);
    generate.mutate(
      { language: lang },
      {
        onSuccess: () => setDrafting(false),
        onError: (e) => {
          setDrafting(false);
          if (isApiError(e, 'AI_NOT_CONFIGURED')) setAiError(getErrorMessage(e));
          else toast.error(getErrorMessage(e));
        },
      },
    );
  };

  if (!project) return <LoadingState />;
  const reviewed = Boolean(project.activeSpec);
  const data = map.data;
  const running = isRunning(job);

  return (
    <div className="flex flex-col gap-5">
      <StepHeader
        step={stepLabel('risks')}
        title="Risk map"
        description={DESCRIPTION}
        actions={reviewed && data ? <HeaderActions projectId={projectId} data={data} running={running} drafting={generate.isPending} onDraft={() => setDrafting(true)} /> : null}
      />
      {!reviewed ? (
        <EmptyState
          icon={ClipboardText}
          title="Review the requirements first"
          description="Risks are drawn from the reviewed requirements, the backlog and the plan."
          action={
            <Button asChild>
              <Link href={`/projects/${projectId}/requirements`}>Requirements</Link>
            </Button>
          }
        />
      ) : map.isError ? (
        <p role="alert" className="rounded-xl border border-danger/25 bg-danger-subtle px-3.5 py-3 text-[13px] text-danger-muted">
          {getErrorMessage(map.error)}
        </p>
      ) : !data ? (
        <LoadingBody />
      ) : (
        <Page projectId={projectId} data={data} language={language} job={job} aiError={aiError} running={running} drafting={generate.isPending} onDraft={() => setDrafting(true)} onRetry={() => start(language)} />
      )}
      <DraftDialog open={drafting} onOpenChange={setDrafting} language={language} pending={generate.isPending} replaces={Boolean(data?.risks.some((r) => r.source === 'AI' && r.status === 'DRAFT'))} onDraft={start} />
    </div>
  );
}

function Page({
  projectId,
  data,
  language,
  job,
  aiError,
  running,
  drafting,
  onDraft,
  onRetry,
}: {
  projectId: string;
  data: RiskMapDto;
  language: Language;
  job: ReturnType<typeof useJob>;
  aiError: string | null;
  running: boolean;
  drafting: boolean;
  onDraft: () => void;
  onRetry: () => void;
}) {
  const [view, setView] = React.useState<HeatView>('current');
  const [cell, setCell] = React.useState<CellFilter | null>(null);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [creating, setCreating] = React.useState(false);
  const open = openId ? (data.risks.find((r) => r.id === openId) ?? null) : null;
  const openRisk = (r: RiskDto) => (setCreating(false), setOpenId(r.id));
  const occurred = data.risks.filter((r) => r.status === 'OCCURRED');

  return (
    <>
      <JobProgress job={job} label="Drafting the risk map" onRetry={onRetry} retrying={drafting} />
      {aiError ? (
        <p role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-danger/25 bg-danger-subtle px-3.5 py-3 text-[13px] text-danger-muted">
          <Danger className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">{aiError}</span>
          <Button size="xs" variant="outline" asChild>
            <Link href="/settings">Settings</Link>
          </Button>
        </p>
      ) : null}
      {job?.status === 'SUCCEEDED' && job.step && job.finishedAt ? (
        <p className="flex items-center gap-2 text-[13px] text-muted-foreground">
          <InfoCircle className="size-4 shrink-0 text-brand-muted" />
          <span>
            {job.step}. Last draft <RelativeTime date={job.finishedAt} />.
          </span>
        </p>
      ) : null}

      <SignalsStrip projectId={projectId} map={data} language={language} />

      {data.risks.length ? (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
          <div className="lg:sticky lg:top-2">
            <HeatMap cells={data.heatMap} view={view} onViewChange={setView} filter={cell} onFilter={setCell} occurred={occurred} onOpen={openRisk} />
          </div>
          <RiskRegister risks={data.risks} trend={data.trend} cell={cell ? cellCodes(data.heatMap, cell) : null} onClearCell={() => setCell(null)} onOpen={openRisk} onAdd={() => (setOpenId(null), setCreating(true))} />
        </div>
      ) : running ? null : (
        <EmptyState
          icon={Danger}
          title="No risks in the register yet"
          description="Code checks the plan, the team and coverage; Claude reads the spec for integrations, data protection, security and ambiguities. You review everything before the client sees it."
          action={
            <Button onClick={onDraft} loading={drafting}>
              <MagicStar className="size-4" />
              Draft the risk map
            </Button>
          }
          secondaryAction={
            <Button variant="outline" onClick={() => (setOpenId(null), setCreating(true))}>
              Write one by hand
            </Button>
          }
        />
      )}

      <RiskEvolution snapshots={data.snapshots} />
      <RiskDocuments documents={data.documents} />

      <RiskSheet
        projectId={projectId}
        risk={open}
        creating={creating}
        onOpenChange={(o) => !o && (setOpenId(null), setCreating(false))}
        onCreated={(r) => (setCreating(false), setOpenId(r.id))}
      />
    </>
  );
}

function HeaderActions({ projectId, data, running, drafting, onDraft }: { projectId: string; data: RiskMapDto; running: boolean; drafting: boolean; onDraft: () => void }) {
  const review = useReviewRisks(projectId);
  const baseline = useRiskBaseline(projectId);
  const [docOpen, setDocOpen] = React.useState(false);
  const kickoff = data.snapshots.find((s) => s.kind === 'KICKOFF') ?? null;
  const kickoffFrozen = Boolean(kickoff) && data.snapshots.some((s) => s.kind !== 'KICKOFF');
  const live = data.risks.filter((r) => r.status === 'OPEN' || r.status === 'MITIGATING');

  const freeze = async () => {
    const ok = await confirm({
      title: 'Freeze the kickoff baseline?',
      description: 'The register as it stands today becomes the reference: trends and steering committees compare against it. It is frozen once.',
      confirmLabel: 'Freeze the baseline',
    });
    if (ok) baseline.mutate(undefined, { onSuccess: (s) => toast.success(`Kickoff baseline frozen on ${formatDay(s.date)}`), onError: (e) => toast.error(getErrorMessage(e)) });
  };

  return (
    <>
      <Button variant={data.risks.length ? 'outline' : 'default'} onClick={onDraft} loading={drafting} disabled={running}>
        <MagicStar className="size-4" />
        Draft the risk map
      </Button>
      <Button variant="outline" onClick={() => setDocOpen(true)}>
        <DocumentText className="size-4" />
        Client document
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline">
            <DocumentDownload className="size-4" />
            CSV
            <ArrowDown2 className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <a href={apiClient.risks.csvUrl(projectId, 'en')} download>
              English
            </a>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <a href={apiClient.risks.csvUrl(projectId, 'fr')} download>
              Français
            </a>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {kickoff ? (
        <span className="flex h-9 items-center gap-1.5 rounded-md border border-dashed px-2.5 text-[13px] text-muted-foreground">
          <Lock className="size-4" />
          Baseline {formatDay(kickoff.date)}
        </span>
      ) : (
        <Button variant="outline" onClick={freeze} loading={baseline.isPending}>
          <Lock className="size-4" />
          Freeze the kickoff baseline
        </Button>
      )}
      <Button
        variant="outline"
        disabled={!live.length}
        loading={review.isPending}
        onClick={() =>
          review.mutate(
            live.map((r) => r.id),
            { onSuccess: ({ count }) => toast.success(`${count} open ${count === 1 ? 'risk' : 'risks'} marked reviewed today`), onError: (e) => toast.error(getErrorMessage(e)) },
          )
        }
      >
        <TickCircle className="size-4" />
        Mark all open risks reviewed today
      </Button>
      <ClientDocumentSheet projectId={projectId} open={docOpen} onOpenChange={setDocOpen} kickoffFrozen={kickoffFrozen} />
    </>
  );
}

/** "Draft the risk map": the language of the drafted text, French by default (test-plan spec §3.7 b). */
function DraftDialog({ open, onOpenChange, language, pending, replaces, onDraft }: { open: boolean; onOpenChange: (open: boolean) => void; language: Language; pending: boolean; replaces: boolean; onDraft: (language: Language) => void }) {
  const focus = useReturnFocus();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" {...focus}>
        {open ? <DraftForm language={language} pending={pending} replaces={replaces} onDraft={onDraft} onCancel={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function DraftForm({ language, pending, replaces, onDraft, onCancel }: { language: Language; pending: boolean; replaces: boolean; onDraft: (language: Language) => void; onCancel: () => void }) {
  const [lang, setLang] = React.useState<Language>(language);
  return (
    <form
      className="flex min-w-0 flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        onDraft(lang);
      }}
    >
      <DialogHeader>
        <DialogTitle>Draft the risk map</DialogTitle>
        <DialogDescription>
          Claude reads the reviewed spec for integrations, data protection, security, performance and ambiguities; code adds what it finds in the plan, the team and coverage. Everything arrives as drafts for you to review.
          {replaces ? ' Claude’s earlier drafts are replaced; reviewed, computed and hand-written risks stay.' : ''}
        </DialogDescription>
      </DialogHeader>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-[13px] font-medium text-foreground">Language of the text</legend>
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              ['fr', 'Français', 'For a French client'],
              ['en', 'English', 'For an English-speaking client'],
            ] as const
          ).map(([value, label, hint]) => (
            <label
              key={value}
              className={cn('relative flex cursor-pointer flex-col gap-0.5 rounded-lg border px-3 py-2.5 has-focus-visible:ring-2 has-focus-visible:ring-ring/50', lang === value ? 'border-brand-border bg-brand-subtle' : 'bg-fill hover:bg-fill-raised')}
            >
              <input type="radio" name="risk-language" value={value} checked={lang === value} onChange={() => setLang(value)} className="sr-only" />
              <span className="text-[13.5px] text-foreground">{label}</span>
              <span className="text-xs text-subtle-foreground">{hint}</span>
            </label>
          ))}
        </div>
        <p className="text-xs text-subtle-foreground">The text isn’t translated later: labels follow each export’s language.</p>
      </fieldset>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" loading={pending}>
          <MagicStar className="size-4" />
          Draft
        </Button>
      </DialogFooter>
    </form>
  );
}

function LoadingState() {
  return (
    <div className="flex flex-col gap-5">
      <Skeleton className="h-20 rounded-2xl" />
      <LoadingBody />
    </div>
  );
}

/** Skeleton grid and rows. */
function LoadingBody() {
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
      <Skeleton className="aspect-square rounded-2xl" />
      <div className="flex flex-col gap-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-14 rounded-xl" />
        ))}
      </div>
    </div>
  );
}
