import { route } from '~/server/http/route';
import { jiraTargetBody } from '~/schemas/jira';
import { projectParams } from '~/schemas/project';
import { jiraService } from '~/server/modules/jira/jira.service';

export const PUT = route({ params: projectParams, body: jiraTargetBody }, ({ params, body }) => jiraService.setTarget(params.projectId, body));
