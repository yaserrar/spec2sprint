'use client';

import * as React from 'react';
import { format } from 'date-fns';
import { ArrowDown2, ArrowUp2, Trash, Warning2 } from 'iconsax-react';
import { toast } from 'sonner';
import { FormError } from '~/components/forms/form-field';
import { confirm } from '~/components/shared/confirm-dialog';
import { MultiCombobox } from '~/components/shared/multi-combobox';
import { Button } from '~/components/ui/button';
import { Field, FieldDescription, FieldError, FieldLabel } from '~/components/ui/field';
import { Input } from '~/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '~/components/ui/sheet';
import { Switch } from '~/components/ui/switch';
import { Textarea } from '~/components/ui/textarea';
import { useCreateRisk, useProject, useRemoveRisk, useSpec, useUpdateRisk } from '~/hooks/data';
import { RISK_CATEGORIES, RISK_CATEGORY_LABEL, RISK_STRATEGIES, RISK_STRATEGY_LABEL, type RiskCategory, type RiskStrategy } from '~/lib/ai-schemas';
import { getErrorMessage } from '~/lib/api-errors';
import { CLIENT_OWNER, PROJECT_LEAD } from '~/lib/risk/risk-labels';
import { IMPACT_ANCHORS, levelOf, PROBABILITY_ANCHORS, RISK_SCALE } from '~/lib/risk/risk-matrix';
import { cn } from '~/lib/utils';
import { RISK_STATUS_LABEL, RISK_STATUSES, riskBody, riskPatch, type RiskPatch, type RiskScore, type RiskStatus } from '~/schemas/risks';
import type { RiskDto } from '~/types';
import { RiskActions } from './risk-actions';
import { LevelPill, ownerText, SourceIcon, StatusPill } from './risk-ui';
import { useReturnFocus } from '~/hooks/use-return-focus';

type Draft = {
  title: string;
  category: RiskCategory;
  cause: string;
  consequence: string;
  probability: RiskScore;
  impact: RiskScore;
  residual: { probability: RiskScore; impact: RiskScore } | null;
  strategy: RiskStrategy;
  owner: string;
  ownerName: string;
  indicator: string;
  contingency: string;
  clientVisible: boolean;
  relatedCodes: string[];
  status: RiskStatus;
};

const NEW_RISK: Draft = {
  title: '',
  category: 'TECHNICAL',
  cause: '',
  consequence: '',
  probability: 2,
  impact: 2,
  residual: null,
  strategy: 'REDUCE',
  owner: PROJECT_LEAD,
  ownerName: '',
  indicator: '',
  contingency: '',
  clientVisible: true,
  relatedCodes: [],
  status: 'OPEN',
};

const draftOf = (r: RiskDto): Draft => ({
  title: r.title,
  category: r.category,
  cause: r.cause,
  consequence: r.consequence,
  probability: r.probability,
  impact: r.impact,
  residual: r.residualProbability !== null && r.residualImpact !== null ? { probability: r.residualProbability, impact: r.residualImpact } : null,
  strategy: r.strategy,
  owner: r.owner,
  ownerName: r.ownerName,
  indicator: r.indicator,
  contingency: r.contingency,
  clientVisible: r.clientVisible,
  relatedCodes: r.relatedCodes,
  status: r.status,
});

/** The fields a draft gives the API (risk-wide, without the status). */
const fieldsOf = (d: Draft) => ({
  category: d.category,
  title: d.title,
  cause: d.cause,
  consequence: d.consequence,
  probability: d.probability,
  impact: d.impact,
  residualProbability: d.residual?.probability ?? null,
  residualImpact: d.residual?.impact ?? null,
  strategy: d.strategy,
  contingency: d.contingency,
  owner: d.owner,
  ownerName: d.ownerName,
  indicator: d.indicator,
  clientVisible: d.clientVisible,
  relatedCodes: d.relatedCodes,
});

/** Only what changed, so code keeps suggesting scores the user never touched. */
function patchOf(risk: RiskDto, d: Draft): RiskPatch {
  const before = fieldsOf(draftOf(risk));
  const after = fieldsOf(d);
  const patch: Record<string, unknown> = {};
  for (const key of Object.keys(after) as (keyof typeof after)[]) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) patch[key] = after[key];
  }
  if (d.status !== risk.status) patch.status = d.status;
  return patch as RiskPatch;
}

/**
 * One risk (test-plan spec §8.2), essentials first: title, cause and
 * consequence, probability and impact with their anchors, strategy, porteur
 * and the actions. The rest is folded under "More". `risk` null with
 * `creating` = a risk written by hand.
 */
export function RiskSheet({
  projectId,
  risk,
  creating,
  onOpenChange,
  onCreated,
}: {
  projectId: string;
  risk: RiskDto | null;
  creating: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (risk: RiskDto) => void;
}) {
  const open = Boolean(risk) || creating;
  const focus = useReturnFocus({ focusFirst: !risk });
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" {...focus} className="window w-full gap-0 p-0 sm:m-3 sm:h-[calc(100%-1.5rem)] sm:max-w-[min(640px,calc(100vw-1.5rem))] sm:rounded-2xl">
        {open ? <Body key={risk ? `${risk.id}:${risk.updatedAt}` : 'new'} projectId={projectId} risk={risk} onDone={() => onOpenChange(false)} onCreated={onCreated} /> : null}
      </SheetContent>
    </Sheet>
  );
}

function Body({ projectId, risk, onDone, onCreated }: { projectId: string; risk: RiskDto | null; onDone: () => void; onCreated: (risk: RiskDto) => void }) {
  const project = useProject(projectId).data;
  const spec = useSpec(project?.activeSpec?.id);
  const create = useCreateRisk(projectId);
  const update = useUpdateRisk(projectId);
  const remove = useRemoveRisk(projectId);
  const [draft, setDraft] = React.useState<Draft>(() => (risk ? draftOf(risk) : NEW_RISK));
  const [more, setMore] = React.useState(false);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [error, setError] = React.useState<string | null>(null);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  const owners = [PROJECT_LEAD, CLIENT_OWNER, ...(project?.roles ?? [])];
  if (!owners.includes(draft.owner)) owners.push(draft.owner);
  const requirements = spec.data?.requirements ?? [];
  const known = new Set(requirements.map((r) => r.code));
  const codeOptions = [
    ...requirements.filter((r) => r.type !== 'OUT_OF_SCOPE').map((r) => ({ value: r.code, label: `${r.code} ${r.title}`, group: r.module })),
    ...draft.relatedCodes.filter((c) => !known.has(c)).map((c) => ({ value: c, label: `${c} (not in the current spec)`, group: 'Removed' })),
  ];
  const statuses = RISK_STATUSES.filter((s) => s !== 'DRAFT' || risk?.status === 'DRAFT');

  const showIssues = (issues: { path: PropertyKey[]; message: string }[]) => {
    const next: Record<string, string> = {};
    for (const i of issues) next[String(i.path[0] ?? 'form')] ??= i.message;
    setErrors(next);
    if (next.residualImpact || next.residualProbability) setMore(true);
  };

  /** Saves the edits; `reviewed` also stamps "last reviewed" (and opens a draft). */
  const save = async (reviewed: boolean) => {
    setError(null);
    if (!risk) {
      const parsed = riskBody.safeParse({ ...fieldsOf(draft), relatedItemIds: [] });
      if (!parsed.success) return showIssues(parsed.error.issues);
      setErrors({});
      try {
        const created = await create.mutateAsync(parsed.data);
        toast.success(`${created.code} added to the register`);
        onCreated(created);
      } catch (e) {
        setError(getErrorMessage(e));
      }
      return;
    }
    const body: RiskPatch = { ...patchOf(risk, draft), ...(reviewed ? { reviewedToday: true as const } : {}), ...(risk.needsReview ? { needsReview: false } : {}) };
    const parsed = riskPatch.safeParse(body);
    if (!parsed.success) return showIssues(parsed.error.issues);
    setErrors({});
    if (!Object.keys(parsed.data).length) return onDone();
    try {
      await update.mutateAsync({ id: risk.id, body: parsed.data });
      toast.success(reviewed ? `${risk.code} marked reviewed today` : `${risk.code} saved`);
      onDone();
    } catch (e) {
      setError(getErrorMessage(e));
    }
  };

  const level = levelOf(draft.probability, draft.impact);
  const saving = create.isPending || update.isPending;

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save(false);
      }}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="flex flex-col gap-1.5 border-b px-5 pt-5 pr-14 pb-4">
        <SheetTitle className="flex min-w-0 items-center gap-2 text-lg font-semibold tracking-tight">
          {risk ? <span className="shrink-0 font-mono text-sm text-brand-muted">{risk.code}</span> : null}
          <span className="truncate">{risk ? risk.title : 'New risk'}</span>
        </SheetTitle>
        <SheetDescription asChild>
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
            <LevelPill level={level} />
            {risk ? (
              <>
                <StatusPill status={risk.status} />
                <SourceIcon source={risk.source} />
                <span>{risk.reviewedAt ? `Last reviewed ${format(new Date(risk.reviewedAt), 'd MMM yyyy')}` : 'Never reviewed'}</span>
              </>
            ) : (
              <span>Written by hand, open from the start.</span>
            )}
          </div>
        </SheetDescription>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-5 scrollbar-thin">
        {risk?.needsReview ? (
          <p className="flex gap-2 rounded-xl border border-warning/30 bg-warning-subtle px-3 py-2.5 text-[13px] text-warning-muted">
            <Warning2 className="mt-0.5 size-4 shrink-0" />
            {risk.reviewNote ?? 'Check this risk.'} Saving marks it as checked.
          </p>
        ) : null}
        {risk?.status === 'DRAFT' ? (
          <p className="rounded-xl border border-dashed px-3 py-2.5 text-[13px] text-muted-foreground">A draft: the client never sees it until you mark it reviewed.</p>
        ) : null}

        <TextField id="risk-title" label="Title" value={draft.title} onChange={(v) => set('title', v)} error={errors.title} placeholder="Payment provider sandbox not available" />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField id="risk-cause" label="Cause" multiline value={draft.cause} onChange={(v) => set('cause', v)} error={errors.cause} placeholder="Because the payment API sandbox is undocumented…" />
          <TextField id="risk-consequence" label="Consequence" multiline value={draft.consequence} onChange={(v) => set('consequence', v)} error={errors.consequence} placeholder="…integration may slip, delaying go-live by 2 weeks." />
        </div>

        <ScoreField
          name="probability"
          label="Probability"
          value={draft.probability}
          onChange={(v) => set('probability', v)}
          hint={(s) => `${PROBABILITY_ANCHORS.en[s].label}, ${PROBABILITY_ANCHORS.en[s].range}`}
          short={(s) => PROBABILITY_ANCHORS.en[s].label}
        />
        <ScoreField name="impact" label="Impact" value={draft.impact} onChange={(v) => set('impact', v)} hint={impactHint} short={(s) => IMPACT_ANCHORS.en[s].label} />
        {risk?.source === 'COMPUTED' && !risk.userScored ? <p className="-mt-2 text-xs text-subtle-foreground">Code scored this risk. Change a score and code stops suggesting new ones.</p> : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField id="risk-category" label="Category" value={draft.category} onChange={(v) => set('category', v as RiskCategory)} options={RISK_CATEGORIES.map((c) => [c, RISK_CATEGORY_LABEL[c]])} />
          <SelectField id="risk-strategy" label="Strategy" value={draft.strategy} onChange={(v) => set('strategy', v as RiskStrategy)} options={RISK_STRATEGIES.map((s) => [s, RISK_STRATEGY_LABEL[s]])} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField id="risk-owner" label="Owner (porteur)" value={draft.owner} onChange={(v) => set('owner', v)} options={owners.map((o) => [o, ownerText(o, '')])} error={errors.owner} />
          <TextField id="risk-owner-name" label="Name" value={draft.ownerName} onChange={(v) => set('ownerName', v)} error={errors.ownerName} placeholder="Karim B. (optional)" />
        </div>
        {draft.owner === CLIENT_OWNER ? <p className="-mt-2 text-xs text-subtle-foreground">Owned by the client: listed under “Actions expected from the client” in the client document.</p> : null}
        {risk ? <SelectField id="risk-status" label="Status" value={draft.status} onChange={(v) => set('status', v as RiskStatus)} options={statuses.map((s) => [s, RISK_STATUS_LABEL[s]])} /> : null}

        {risk ? (
          <RiskActions projectId={projectId} risk={risk} />
        ) : (
          <p className="rounded-xl border border-dashed px-3 py-2.5 text-[13px] text-subtle-foreground">Add the risk first, then its actions.</p>
        )}

        <div className="flex flex-col gap-4 border-t pt-3">
          <button
            type="button"
            aria-expanded={more}
            onClick={() => setMore((m) => !m)}
            className="flex w-fit items-center gap-1 rounded-md text-[13px] font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            More
            {more ? <ArrowUp2 className="size-3.5" /> : <ArrowDown2 className="size-3.5" />}
          </button>
          {more ? (
            <>
              <TextField id="risk-indicator" label="Early-warning sign" value={draft.indicator} onChange={(v) => set('indicator', v)} error={errors.indicator} placeholder="No sandbox credentials by sprint 2" />
              <TextField id="risk-contingency" label="Fallback plan" multiline value={draft.contingency} onChange={(v) => set('contingency', v)} error={errors.contingency} placeholder="What the team does if it happens" />
              <div className="flex flex-col gap-3">
                <label className="flex items-center justify-between gap-3 rounded-md border bg-fill-faint px-3 py-2 text-[13px] text-muted-foreground">
                  Target position after the actions (residual)
                  <Switch checked={Boolean(draft.residual)} onCheckedChange={(on) => set('residual', on ? { probability: draft.probability, impact: draft.impact } : null)} aria-label="Set a residual position" />
                </label>
                {draft.residual ? (
                  <>
                    <ScoreField name="residual-probability" label="Residual probability" value={draft.residual.probability} onChange={(v) => set('residual', { ...draft.residual!, probability: v })} hint={(s) => PROBABILITY_ANCHORS.en[s].label} short={(s) => PROBABILITY_ANCHORS.en[s].label} />
                    <ScoreField name="residual-impact" label="Residual impact" value={draft.residual.impact} onChange={(v) => set('residual', { ...draft.residual!, impact: v })} hint={(s) => IMPACT_ANCHORS.en[s].label} short={(s) => IMPACT_ANCHORS.en[s].label} />
                  </>
                ) : null}
                {errors.residualImpact ? <p className="text-xs text-danger-muted">{errors.residualImpact}</p> : null}
              </div>
              <label className="flex items-center justify-between gap-3 rounded-md border bg-fill-faint px-3 py-2 text-[13px] text-muted-foreground">
                <span className="flex flex-col">
                  Shown to the client
                  <span className="text-xs text-subtle-foreground">Off: kept for the team (CSV), never in the client document.</span>
                </span>
                <Switch checked={draft.clientVisible} onCheckedChange={(v) => set('clientVisible', v)} aria-label="Shown to the client" />
              </label>
              <Field>
                <FieldLabel htmlFor="risk-codes">Related requirements</FieldLabel>
                <MultiCombobox id="risk-codes" options={codeOptions} value={draft.relatedCodes} onChange={(v) => set('relatedCodes', v)} placeholder="Search requirements…" addLabel="Link a requirement" />
                <FieldDescription>Spec v2 re-maps these codes and flags the risk when one changes.</FieldDescription>
              </Field>
              {risk?.evidence ? (
                <div className="flex flex-col gap-1">
                  <span className="text-[13px] font-medium text-foreground">Evidence</span>
                  <p className="rounded-md bg-fill px-3 py-2 text-[13px] text-muted-foreground">{risk.evidence}</p>
                </div>
              ) : null}
              {risk ? (
                <p className="text-[13px] text-muted-foreground">
                  {risk.coveringCases ? `${risk.coveringCases} test ${risk.coveringCases === 1 ? 'case covers' : 'cases cover'} this risk (its related and mitigation items).` : 'No test case covers this risk yet.'}
                </p>
              ) : null}
            </>
          ) : null}
        </div>
        <FormError message={error ?? errors.form ?? null} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-fill-faint px-4 py-3">
        <div className="flex gap-1">
          {risk ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              loading={remove.isPending}
              onClick={async () => {
                if (await confirm({ title: `Delete ${risk.code}?`, description: 'Its actions go with it; backlog items made from them stay.', confirmLabel: 'Delete', destructive: true })) {
                  remove.mutate(risk.id, { onSuccess: onDone, onError: (e) => toast.error(getErrorMessage(e)) });
                }
              }}
            >
              <Trash className="size-4" />
              Delete
            </Button>
          ) : null}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          {risk && risk.status !== 'CLOSED' ? (
            <Button type="button" variant="outline" disabled={saving} onClick={() => void save(true)}>
              {risk.status === 'DRAFT' ? 'Mark reviewed' : 'Reviewed today'}
            </Button>
          ) : null}
          <Button type="submit" loading={saving}>
            {risk ? 'Save' : 'Add risk'}
          </Button>
        </div>
      </div>
    </form>
  );
}

const impactHint = (s: RiskScore) => {
  const a = IMPACT_ANCHORS.en[s];
  return `${a.label}: delay ${a.delay}; extra effort ${a.effort}; ${a.scope.toLowerCase()}; legal ${a.legal.toLowerCase()}`;
};

/** A 1–4 segmented control (radio buttons), with the anchor of the chosen score as a hint. */
function ScoreField({ name, label, value, onChange, hint, short }: { name: string; label: string; value: RiskScore; onChange: (v: RiskScore) => void; hint: (s: RiskScore) => string; short: (s: RiskScore) => string }) {
  const id = React.useId();
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5" aria-describedby={`${id}-hint`}>
      <legend className="mb-1.5 text-[13px] font-medium text-foreground">{label}</legend>
      <div className="grid grid-cols-4 gap-1 rounded-lg border bg-fill p-0.5">
        {RISK_SCALE.map((s) => (
          <label
            key={s}
            className={cn(
              'relative flex min-w-0 cursor-pointer flex-col items-center rounded-md px-1 py-1.5 text-center has-focus-visible:ring-2 has-focus-visible:ring-ring/50',
              value === s ? 'bg-fill-raised text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <input type="radio" name={`${id}-${name}`} value={s} checked={value === s} onChange={() => onChange(s)} className="sr-only" />
            <span className="font-mono text-sm">{s}</span>
            <span className="w-full truncate text-[10.5px]">{short(s)}</span>
          </label>
        ))}
      </div>
      <p id={`${id}-hint`} className="text-xs text-subtle-foreground">
        {hint(value)}
      </p>
    </fieldset>
  );
}

function TextField({ id, label, value, onChange, error, placeholder, multiline }: { id: string; label: string; value: string; onChange: (v: string) => void; error?: string; placeholder?: string; multiline?: boolean }) {
  const common = { id, value, placeholder, 'aria-invalid': Boolean(error) || undefined, 'aria-describedby': error ? `${id}-error` : undefined };
  return (
    <Field data-invalid={Boolean(error) || undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {multiline ? <Textarea {...common} onChange={(e) => onChange(e.target.value)} className="min-h-20" /> : <Input {...common} onChange={(e) => onChange(e.target.value)} />}
      <FieldError id={`${id}-error`} errors={error ? [{ message: error }] : []} />
    </Field>
  );
}

function SelectField({ id, label, value, onChange, options, error }: { id: string; label: string; value: string; onChange: (v: string) => void; options: (readonly [string, string])[]; error?: string }) {
  return (
    <Field data-invalid={Boolean(error) || undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full" aria-invalid={Boolean(error) || undefined}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper" className="max-h-72">
          {options.map(([v, l]) => (
            <SelectItem key={v} value={v}>
              {l}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <FieldError errors={error ? [{ message: error }] : []} />
    </Field>
  );
}
