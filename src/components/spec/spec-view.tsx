'use client';

import * as React from 'react';
import Link from 'next/link';
import { ArrowRight2, DocumentText, InfoCircle, Refresh2, Trash } from 'iconsax-react';
import { toast } from 'sonner';
import { JobProgress } from '~/components/project/job-progress';
import { StepHeader } from '~/components/project/step-header';
import { stepLabel } from '~/constants/steps';
import { confirm } from '~/components/shared/confirm-dialog';
import { RelativeTime } from '~/components/shared/relative-time';
import { Button } from '~/components/ui/button';
import { Skeleton } from '~/components/ui/skeleton';
import { useDeleteSpec, useExtract, useJob, useProject, useSpecs, useUploadSpec } from '~/hooks/data';
import { getErrorMessage } from '~/lib/api-errors';
import { plural } from '~/lib/format';
import { cn } from '~/lib/utils';
import type { SpecVersionDto } from '~/types';
import { PdfDropzone } from './pdf-dropzone';
import { SpecStatusPill } from './spec-status';

/** Step 1: upload the spec; Claude reads it in the background. Later versions go through the Changes step. */
export function SpecView({ projectId }: { projectId: string }) {
  const project = useProject(projectId);
  const specs = useSpecs(projectId);
  const upload = useUploadSpec(projectId);
  const job = useJob(projectId, 'EXTRACT');
  const versions = specs.data ?? [];
  const active = versions.find((v) => v.isActive) ?? null;
  const pending = versions.find((v) => !v.isActive && !v.appliedAt && v.version > (active?.version ?? 0)) ?? null;

  const send = (file: File) =>
    upload.mutate(file, {
      onSuccess: (d) => (d.spec.status === 'FAILED' ? toast.error(d.spec.error ?? 'Reading the spec failed') : toast.success(`Version ${d.spec.version} uploaded: Claude is reading it`)),
      onError: (e) => toast.error(getErrorMessage(e)),
    });

  return (
    <div className="flex flex-col gap-6">
      <StepHeader
        step={stepLabel('spec')}
        title="The client’s spec"
        description="Upload the PDF. Claude reads it and lists every requirement, business rule and screen, each with the page it comes from."
      />
      <p className="flex gap-2 rounded-xl border bg-fill-faint px-3.5 py-3 text-[13px] text-muted-foreground">
        <InfoCircle className="mt-0.5 size-4 shrink-0" />
        <span>
          The spec is your client’s data. It stays on this machine and goes only to Claude, through your Claude Code login, to be read. It’s never logged. Use a made-up spec for public demos.
        </span>
      </p>

      <JobProgress job={job} label="Reading the spec" />

      {specs.isPending ? (
        <Skeleton className="h-56 rounded-2xl" />
      ) : !versions.length ? (
        <PdfDropzone onFile={send} pending={upload.isPending} title="Drop the client’s spec here" hint="One PDF per version. When the client sends version 2, upload it here too: the Changes step shows what it changes." />
      ) : (
        <>
          <ul className="flex flex-col gap-3">
            {versions.map((v) => (
              <li key={v.id}>
                <VersionCard projectId={projectId} spec={v} />
              </li>
            ))}
          </ul>
          {active && !pending ? (
            <PdfDropzone
              onFile={send}
              pending={upload.isPending}
              title={`New version from ${project.data?.clientName ?? 'the client'}?`}
              hint={`Upload version ${versions[0]!.version + 1}: after its review, the Changes step shows what changed, which items it affects, and the impact in points and weeks.`}
            />
          ) : null}
        </>
      )}
    </div>
  );
}

function VersionCard({ projectId, spec }: { projectId: string; spec: SpecVersionDto }) {
  const extract = useExtract(projectId, spec.id);
  const remove = useDeleteSpec(projectId);
  const next =
    spec.status === 'REVIEW'
      ? { href: `/projects/${projectId}/requirements?spec=${spec.id}`, label: 'Review the requirements' }
      : spec.status === 'REVIEWED' && !spec.isActive && !spec.appliedAt
        ? { href: `/projects/${projectId}/changes`, label: 'See the changes' }
        : spec.status === 'REVIEWED'
          ? { href: `/projects/${projectId}/requirements?spec=${spec.id}`, label: 'Requirements' }
          : null;
  return (
    <div className={cn('flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border bg-fill-faint px-4 py-4', spec.isActive && 'border-brand-border')}>
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border bg-fill-raised">
        <DocumentText className="size-5 text-muted-foreground" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs text-subtle-foreground">v{spec.version}</span>
          <span className="truncate text-[14px] font-medium text-foreground">{spec.fileName}</span>
          <SpecStatusPill status={spec.status} />
          {spec.isActive ? <span className="text-[11px] text-brand-muted">Backlog linked to this version</span> : null}
        </div>
        <p className="text-[13px] text-muted-foreground">
          {plural(spec.pageCount, 'page')} · {spec.requirementCount ? plural(spec.requirementCount, 'requirement') : 'no requirement yet'} · uploaded <RelativeTime date={spec.uploadedAt} />
        </p>
        {spec.status === 'FAILED' && spec.error ? <p className="text-[13px] text-danger-muted">{spec.error}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {spec.status === 'FAILED' || (spec.status === 'REVIEW' && !spec.reviewedAt) ? (
          <Button
            size="sm"
            variant="ghost"
            loading={extract.isPending}
            onClick={async () => {
              if (spec.status === 'REVIEW' && !(await confirm({ title: 'Read the spec again?', description: 'The requirement list is replaced, with any edits you made.', confirmLabel: 'Read again' }))) return;
              extract.mutate(undefined, { onError: (e) => toast.error(getErrorMessage(e)) });
            }}
          >
            <Refresh2 className="size-4" />
            Read again
          </Button>
        ) : null}
        {!spec.isActive && !spec.appliedAt && spec.status !== 'EXTRACTING' ? (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={`Delete version ${spec.version}`}
            onClick={async () => {
              if (await confirm({ title: `Delete version ${spec.version}?`, description: 'The PDF and its requirements are deleted.', confirmLabel: 'Delete', destructive: true })) remove.mutate(spec.id);
            }}
          >
            <Trash className="size-4" />
          </Button>
        ) : null}
        {next ? (
          <Button size="sm" variant={spec.status === 'REVIEW' || (!spec.isActive && spec.status === 'REVIEWED') ? 'default' : 'outline'} asChild>
            <Link href={next.href}>
              {next.label}
              <ArrowRight2 className="size-4" />
            </Link>
          </Button>
        ) : null}
      </div>
    </div>
  );
}
