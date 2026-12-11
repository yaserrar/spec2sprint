import type { Metadata } from 'next';
import { TestPlanView } from '~/components/tests/test-plan-view';

export const metadata: Metadata = { title: 'Test plan' };

export default async function TestPlanPage({ params }: PageProps<'/projects/[projectId]/tests'>) {
  const { projectId } = await params;
  return <TestPlanView projectId={projectId} />;
}
