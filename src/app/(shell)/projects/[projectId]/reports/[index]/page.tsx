import type { Metadata } from 'next';
import { ReportEditor } from '~/components/reports/report-editor';

export const metadata: Metadata = { title: 'Sprint report' };

export default async function ReportPage({ params }: PageProps<'/projects/[projectId]/reports/[index]'>) {
  const { projectId, index } = await params;
  return <ReportEditor projectId={projectId} index={Number(index)} />;
}
