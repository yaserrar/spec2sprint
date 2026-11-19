'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Edit2, Warning2 } from 'iconsax-react';
import { EmptyState } from '~/components/shared/empty-state';
import { Button } from '~/components/ui/button';
import { Skeleton } from '~/components/ui/skeleton';
import { STEPS } from '~/constants/steps';
import { useProject } from '~/hooks/data';
import { getErrorMessage, isApiError } from '~/lib/api-errors';
import { cn } from '~/lib/utils';
import type { StepState } from '~/types';
import { EditProjectDialog } from './edit-project-dialog';

const DOT: Record<StepState, string> = {
  done: 'bg-brand',
  ready: 'bg-brand/40 ring-2 ring-brand/20',
  attention: 'bg-warning',
  todo: 'bg-fill-raised',
};

/** A project's frame: the steps of the flow on the left (tabs on small screens), the step on the right. */
export function ProjectShell({ projectId, children }: { projectId: string; children: React.ReactNode }) {
  const project = useProject(projectId);
  const pathname = usePathname();
  const [editing, setEditing] = React.useState(false);
  const nav = React.useRef<HTMLElement>(null);

  // Small screens: the step tabs scroll sideways; keep the current one in view.
  React.useEffect(() => {
    const strip = nav.current;
    const active = strip?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!strip || !active || strip.scrollWidth <= strip.clientWidth) return;
    strip.scrollTo({ left: active.offsetLeft - strip.clientWidth / 2 + active.offsetWidth / 2 });
  }, [pathname]);

  if (project.error) {
    const missing = isApiError(project.error) && project.error.status === 404;
    return (
      <div className="px-4 py-16">
        <EmptyState
          icon={Warning2}
          title={missing ? 'This project doesn’t exist' : 'The project could not be loaded'}
          description={missing ? 'It may have been deleted.' : getErrorMessage(project.error)}
          action={
            <Button asChild>
              <Link href="/">All projects</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const p = project.data;
  const base = `/projects/${projectId}`;
  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4 px-3 py-4 sm:px-4 lg:flex-row lg:gap-6 lg:py-6">
      <aside className="min-w-0 overflow-hidden lg:sticky lg:top-0 lg:w-56 lg:shrink-0 lg:self-start lg:overflow-visible">
        <div className="hidden flex-col gap-1 px-2 pb-4 lg:flex">
          {p ? (
            <>
              <div className="flex items-start justify-between gap-2">
                <Link href={base} className="text-[15px] leading-snug font-medium tracking-tight text-foreground hover:underline">
                  {p.name}
                </Link>
                <Button variant="ghost" size="icon-xs" aria-label="Edit the project" onClick={() => setEditing(true)}>
                  <Edit2 />
                </Button>
              </div>
              {p.clientName ? <p className="text-[13px] text-muted-foreground">{p.clientName}</p> : null}
            </>
          ) : (
            <Skeleton className="h-10 w-40" />
          )}
        </div>
        <nav ref={nav} aria-label="Steps" className="-mx-3 overflow-x-auto px-3 scrollbar-none lg:mx-0 lg:overflow-visible lg:px-0">
          <ol className="flex gap-1 lg:flex-col">
            {STEPS.map((step, n) => {
              const href = `${base}/${step.path}`;
              const active = pathname === href || pathname.startsWith(`${href}/`);
              const state = p?.steps[step.key] ?? 'todo';
              return (
                <li key={step.key} className="shrink-0">
                  <Link
                    href={href}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13.5px] outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50',
                      active ? 'bg-fill-raised text-foreground' : 'text-muted-foreground hover:bg-fill hover:text-foreground',
                    )}
                  >
                    <span className="relative flex size-5 items-center justify-center">
                      <step.icon className={cn('size-[18px]', active ? 'text-brand' : '')} />
                      <span aria-hidden className={cn('absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-background', DOT[state])} />
                    </span>
                    <span className="whitespace-nowrap">
                      <span className="mr-1.5 hidden font-mono text-[11px] text-subtle-foreground lg:inline">{n + 1}</span>
                      {step.label}
                    </span>
                    <span className="sr-only">({state === 'todo' ? 'not yet' : state === 'ready' ? 'to do now' : state})</span>
                  </Link>
                </li>
              );
            })}
          </ol>
        </nav>
      </aside>
      <div className="min-w-0 flex-1">{children}</div>
      {p ? <EditProjectDialog project={p} open={editing} onOpenChange={setEditing} /> : null}
    </div>
  );
}
