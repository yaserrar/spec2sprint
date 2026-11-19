'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Add, ArrowRight2, DocumentUpload } from 'iconsax-react';
import { toast } from 'sonner';
import { EmptyState } from '~/components/shared/empty-state';
import { RelativeTime } from '~/components/shared/relative-time';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '~/components/ui/dialog';
import { Skeleton } from '~/components/ui/skeleton';
import { nextStep, STEPS } from '~/constants/steps';
import { useCreateProject, useProjects } from '~/hooks/data';
import { formatDay, plural } from '~/lib/format';
import { cn } from '~/lib/utils';
import type { ProjectDto } from '~/types';
import { ProjectForm } from './project-form';

/** All projects, newest change first, with where each one stands. */
export function ProjectsHome() {
  const projects = useProjects();
  const [creating, setCreating] = React.useState(false);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-8 sm:py-10">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <h1 className="text-2xl tracking-tight">Projects</h1>
          <p className="text-[15px] font-medium text-muted-foreground">From a client’s spec to a planned backlog, and the impact of every change.</p>
        </div>
        <Button onClick={() => setCreating(true)}>
          <Add className="size-4" />
          New project
        </Button>
      </header>

      {projects.isPending ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Skeleton className="h-44 rounded-2xl" />
          <Skeleton className="h-44 rounded-2xl" />
        </div>
      ) : projects.data?.length ? (
        <ul className="grid gap-3 sm:grid-cols-2">
          {projects.data.map((p) => (
            <li key={p.id}>
              <ProjectCard project={p} />
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          icon={DocumentUpload}
          size="lg"
          title="No project yet"
          description="Create a project, upload the client’s spec, and get a reviewed backlog and a sprint plan."
          action={
            <Button onClick={() => setCreating(true)}>
              <Add className="size-4" />
              New project
            </Button>
          }
        />
      )}

      <NewProjectDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}

function ProjectCard({ project }: { project: ProjectDto }) {
  const next = nextStep(project);
  const done = STEPS.filter((s) => project.steps[s.key] === 'done').length;
  return (
    <Link
      href={next ? `/projects/${project.id}/${next.path}` : `/projects/${project.id}`}
      className="group flex h-full flex-col gap-4 rounded-2xl border bg-fill-faint p-5 outline-none transition-colors hover:border-border-strong hover:bg-fill focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="truncate text-[15px] font-medium tracking-tight text-foreground">{project.name}</h2>
          <p className="truncate text-[13px] text-muted-foreground">
            {project.clientName ? `${project.clientName} · ` : ''}
            {project.activeSpec ? `${project.activeSpec.fileName} (v${project.activeSpec.version})` : 'No spec yet'}
          </p>
        </div>
        <ArrowRight2 className="mt-1 size-4 shrink-0 text-subtle-foreground transition-transform group-hover:translate-x-0.5" />
      </div>
      <dl className="grid grid-cols-3 gap-3 text-[13px]">
        <Stat label="Requirements" value={project.stats.requirements} />
        <Stat label="Points" value={project.stats.points} />
        <Stat label="Ends" value={project.stats.endDate ? formatDay(project.stats.endDate, 'd MMM yy') : '—'} />
      </dl>
      <div className="mt-auto flex flex-col gap-2">
        <div className="flex gap-1" aria-label={`${done} of ${STEPS.length} steps done`}>
          {STEPS.map((s) => (
            <span
              key={s.key}
              title={`${s.label}: ${project.steps[s.key]}`}
              className={cn(
                'h-1 flex-1 rounded-full',
                project.steps[s.key] === 'done' ? 'bg-brand' : project.steps[s.key] === 'attention' ? 'bg-warning' : project.steps[s.key] === 'ready' ? 'bg-brand/35' : 'bg-fill-raised',
              )}
            />
          ))}
        </div>
        <p className="flex items-center justify-between gap-2 text-xs text-subtle-foreground">
          <span className="truncate">{next ? `Next: ${next.hint.charAt(0).toLowerCase()}${next.hint.slice(1)}` : `${plural(project.stats.items, 'item')} planned`}</span>
          <span className="shrink-0">
            Updated <RelativeTime date={project.updatedAt} />
          </span>
        </p>
      </div>
    </Link>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-subtle-foreground">{label}</dt>
      <dd className="font-mono text-[15px] tabular-nums text-foreground">{value}</dd>
    </div>
  );
}

function NewProjectDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const create = useCreateProject();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="window rounded-2xl! sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
          <DialogDescription>Then upload the client’s spec: Claude reads it and lists every requirement.</DialogDescription>
        </DialogHeader>
        {open ? (
          <ProjectForm
            submitLabel="Create project"
            pending={create.isPending}
            onSubmit={async (values) => {
              const project = await create.mutateAsync(values);
              toast.success('Project created');
              onOpenChange(false);
              router.push(`/projects/${project.id}/spec`);
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
