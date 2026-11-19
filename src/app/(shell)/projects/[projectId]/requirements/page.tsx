import type { Metadata } from 'next';
import { RequirementsView } from '~/components/requirements/requirements-view';

export const metadata: Metadata = { title: 'Requirements' };

export default async function RequirementsPage({ params }: PageProps<'/projects/[projectId]/requirements'>) {
  const { projectId } = await params;
  return <RequirementsView projectId={projectId} />;
}
