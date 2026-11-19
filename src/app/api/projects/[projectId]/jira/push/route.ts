import { route } from '~/server/http/route';
import { jiraPushBody } from '~/schemas/jira';
import { projectParams } from '~/schemas/project';
import { jiraService } from '~/server/modules/jira/jira.service';
import { presentJob } from '~/server/presenters';

/** Starts a background job (dry run or push): follow it with the JIRA_PUSH job. */
export const POST = route({ params: projectParams, body: jiraPushBody, status: 202 }, async ({ params, body }) => presentJob(await jiraService.push(params.projectId, body)));
