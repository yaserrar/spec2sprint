import { route } from '~/server/http/route';
import { jiraBoardsQuery } from '~/schemas/jira';
import { projectParams } from '~/schemas/project';
import { jiraService } from '~/server/modules/jira/jira.service';

export const GET = route({ params: projectParams, query: jiraBoardsQuery }, ({ params, query }) => jiraService.boards(params.projectId, query.projectKey));
