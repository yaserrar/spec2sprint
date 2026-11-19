import { route } from '~/server/http/route';
import { projectParams } from '~/schemas/project';
import { jiraService } from '~/server/modules/jira/jira.service';

export const GET = route({ params: projectParams }, ({ params }) => jiraService.projects(params.projectId));
