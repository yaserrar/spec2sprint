import type { Metadata } from 'next';
import { ReportsView } from '~/components/reports/reports-view';

export const metadata: Metadata = { title: 'Sprint reports' };

export default async function ReportsPage({ params }: PageProps<'/projects/[projectId]/reports'>) {
  const { projectId } = await params;
  return <ReportsView projectId={projectId} />;
}
