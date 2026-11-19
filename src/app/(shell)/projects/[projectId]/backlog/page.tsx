import type { Metadata } from 'next';
import { BacklogView } from '~/components/backlog/backlog-view';

export const metadata: Metadata = { title: 'Backlog' };

export default async function BacklogPage({ params }: PageProps<'/projects/[projectId]/backlog'>) {
  const { projectId } = await params;
  return <BacklogView projectId={projectId} />;
}
