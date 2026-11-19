'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowRight2, Setting2 } from 'iconsax-react';
import { Logo } from '~/components/brand/logo';
import { Button } from '~/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '~/components/ui/tooltip';
import { ThemeToggle } from './theme-toggle';
import { useProject, useSettings } from '~/hooks/data';

/** Floating glass bar: logo · current project on the left, AI status and settings on the right. */
export function AppHeader() {
  const params = useParams<{ projectId?: string }>();
  const settings = useSettings();

  return (
    <header className="sticky top-0 z-40 px-3 pt-3">
      <div className="glass flex h-12 items-center gap-1.5 rounded-xl border px-2 shadow-md">
        <Link href="/" aria-label="Spec2Sprint: all projects" className="flex items-center gap-2 rounded-md p-1 outline-none hover:bg-fill focus-visible:ring-3 focus-visible:ring-ring/50">
          <Logo />
        </Link>
        {params.projectId ? <ProjectCrumb projectId={params.projectId} /> : null}
        <div className="flex-1" />
        {settings.data && !settings.data.ready ? (
          <Button size="xs" variant="outline" asChild className="border-warning/30 text-warning-muted">
            <Link href="/settings">{settings.data.provider === 'claude-code' ? 'Sign in to Claude Code' : 'Add your API key'}</Link>
          </Button>
        ) : settings.data?.provider === 'fake' ? (
          <span className="hidden rounded-full border px-2 py-0.5 text-[11px] text-subtle-foreground sm:inline" title="AI_PROVIDER=fake: deterministic offline output">
            Offline AI
          </span>
        ) : null}
        <ThemeToggle />
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" asChild>
              <Link href="/settings" aria-label="Settings">
                <Setting2 className="size-[18px]" />
              </Link>
            </Button>
          </TooltipTrigger>
          <TooltipContent>Settings</TooltipContent>
        </Tooltip>
      </div>
    </header>
  );
}

function ProjectCrumb({ projectId }: { projectId: string }) {
  const project = useProject(projectId);
  return (
    <>
      <ArrowRight2 aria-hidden className="size-3.5 text-subtle-foreground" />
      <Link
        href={`/projects/${projectId}`}
        className="min-w-0 truncate rounded-md px-1.5 py-1 text-[13.5px] font-medium text-foreground outline-none hover:bg-fill focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {project.data?.name ?? '…'}
      </Link>
    </>
  );
}
