import { route } from '~/server/http/route';
import { jiraOptionsBody } from '~/schemas/jira';
import { projectParams } from '~/schemas/project';
import { jiraService } from '~/server/modules/jira/jira.service';

/** "Push test cases in descriptions" (test-plan spec §7.1). */
export const PATCH = route({ params: projectParams, body: jiraOptionsBody }, ({ params, body }) => jiraService.setOptions(params.projectId, body));
