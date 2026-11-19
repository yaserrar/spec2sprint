import type { Metadata } from 'next';
import { PlanView } from '~/components/plan/plan-view';

export const metadata: Metadata = { title: 'Plan' };

export default async function PlanPage({ params }: PageProps<'/projects/[projectId]/plan'>) {
  const { projectId } = await params;
  return <PlanView projectId={projectId} />;
}
