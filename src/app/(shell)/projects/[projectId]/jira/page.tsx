import type { Metadata } from 'next';
import { JiraView } from '~/components/jira/jira-view';

export const metadata: Metadata = { title: 'Jira' };

export default async function JiraPage({ params }: PageProps<'/projects/[projectId]/jira'>) {
  const { projectId } = await params;
  return <JiraView projectId={projectId} />;
}
