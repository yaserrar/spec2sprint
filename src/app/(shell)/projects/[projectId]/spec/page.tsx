import type { Metadata } from 'next';
import { SpecView } from '~/components/spec/spec-view';

export const metadata: Metadata = { title: 'Spec' };

export default async function SpecPage({ params }: PageProps<'/projects/[projectId]/spec'>) {
  const { projectId } = await params;
  return <SpecView projectId={projectId} />;
}
