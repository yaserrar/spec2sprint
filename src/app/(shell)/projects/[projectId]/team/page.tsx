import type { Metadata } from 'next';
import { TeamView } from '~/components/team/team-view';

export const metadata: Metadata = { title: 'Team' };

export default async function TeamPage({ params }: PageProps<'/projects/[projectId]/team'>) {
  const { projectId } = await params;
  return <TeamView projectId={projectId} />;
}
