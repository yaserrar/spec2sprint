import type { Metadata } from 'next';
import { RiskMapView } from '~/components/risks/risk-map-view';

export const metadata: Metadata = { title: 'Risk map' };

export default async function RiskMapPage({ params }: PageProps<'/projects/[projectId]/risks'>) {
  const { projectId } = await params;
  return <RiskMapView projectId={projectId} />;
}
