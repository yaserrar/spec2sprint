import { ProjectOverview } from '~/components/project/project-overview';

export default async function ProjectPage({ params }: PageProps<'/projects/[projectId]'>) {
  const { projectId } = await params;
  return <ProjectOverview projectId={projectId} />;
}
