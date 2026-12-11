'use client';

import Link from 'next/link';
import { ClipboardTick, Layer } from 'iconsax-react';
import { StepHeader } from '~/components/project/step-header';
import { EmptyState } from '~/components/shared/empty-state';
import { Button } from '~/components/ui/button';
import { Skeleton } from '~/components/ui/skeleton';
import { stepLabel } from '~/constants/steps';
import { useProject } from '~/hooks/data';

const DESCRIPTION = 'Every acceptance criterion gets its test cases, traced back to the requirement, so at recette you can show what was tested and what is still open.';

/** The test plan step (test-plan spec §8.1): test cases per acceptance criterion, results per sprint, the Definition of Done. */
export function TestPlanView({ projectId }: { projectId: string }) {
  const project = useProject(projectId).data;
  if (!project) return <Skeleton className="h-96 rounded-2xl" />;
  return (
    <div className="flex flex-col gap-5">
      <StepHeader step={stepLabel('tests')} title="Test plan" description={DESCRIPTION} />
      {project.stats.items ? (
        <EmptyState
          icon={ClipboardTick}
          title="No test cases yet"
          description="Each acceptance criterion gets a main-path case, an edge or error case where it has limits, and permission checks where the feature is restricted. You review every case before it reaches Jira or QA."
        />
      ) : (
        <EmptyState
          icon={Layer}
          title="Generate the backlog first"
          description="Test cases are written from the acceptance criteria of the backlog’s items."
          action={
            <Button asChild>
              <Link href={`/projects/${projectId}/backlog`}>Backlog</Link>
            </Button>
          }
        />
      )}
    </div>
  );
}
