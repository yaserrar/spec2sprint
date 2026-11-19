import type { Metadata } from 'next';
import { ChangesView } from '~/components/changes/changes-view';

export const metadata: Metadata = { title: 'Changes' };

export default async function ChangesPage({ params }: PageProps<'/projects/[projectId]/changes'>) {
  const { projectId } = await params;
  return <ChangesView projectId={projectId} />;
}
