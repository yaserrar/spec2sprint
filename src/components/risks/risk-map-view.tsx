'use client';

import Link from 'next/link';
import { ClipboardText, Danger } from 'iconsax-react';
import { StepHeader } from '~/components/project/step-header';
import { EmptyState } from '~/components/shared/empty-state';
import { Button } from '~/components/ui/button';
import { Skeleton } from '~/components/ui/skeleton';
import { stepLabel } from '~/constants/steps';
import { useProject } from '~/hooks/data';

const DESCRIPTION = 'The risk register for kickoff and each steering committee: probability and impact, who owns each risk, and the actions that reduce it.';

/** The risk map step (test-plan spec §8.2): the register, the heat map, mitigation actions and the client document. */
export function RiskMapView({ projectId }: { projectId: string }) {
  const project = useProject(projectId).data;
  if (!project) return <Skeleton className="h-96 rounded-2xl" />;
  return (
    <div className="flex flex-col gap-5">
      <StepHeader step={stepLabel('risks')} title="Risk map" description={DESCRIPTION} />
      {project.activeSpec ? (
        <EmptyState
          icon={Danger}
          title="No risks in the register yet"
          description="Code checks the plan, the team and coverage; Claude reads the spec for integrations, data protection, security and ambiguities. You review everything before the client sees it."
        />
      ) : (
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
      )}
    </div>
  );
}
