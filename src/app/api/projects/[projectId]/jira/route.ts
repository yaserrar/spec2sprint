import { route } from '~/server/http/route';
import { jiraCredentialsBody } from '~/schemas/jira';
import { projectParams } from '~/schemas/project';
import { jiraService } from '~/server/modules/jira/jira.service';

export const GET = route({ params: projectParams }, ({ params }) => jiraService.get(params.projectId));
export const PUT = route({ params: projectParams, body: jiraCredentialsBody }, ({ params, body }) => jiraService.connect(params.projectId, body));
export const DELETE = route({ params: projectParams }, ({ params }) => jiraService.disconnect(params.projectId));
