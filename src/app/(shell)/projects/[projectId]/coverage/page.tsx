import type { Metadata } from 'next';
import { CoverageView } from '~/components/coverage/coverage-view';

export const metadata: Metadata = { title: 'Coverage' };

export default async function CoveragePage({ params }: PageProps<'/projects/[projectId]/coverage'>) {
  const { projectId } = await params;
  return <CoverageView projectId={projectId} />;
}
