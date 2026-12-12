import { route } from '~/server/http/route';
import { generateBacklogBody } from '~/schemas/backlog';
import { projectParams } from '~/schemas/project';
import { backlogService } from '~/server/modules/backlog/backlog.service';
import { presentJob } from '~/server/presenters';

/** Draft the backlog from the reviewed requirements (replaces the current one; 409 CONFIRMATION_REQUIRED before deleting reviewed work). */
export const POST = route({ params: projectParams, body: generateBacklogBody, status: 202 }, async ({ params, body }) =>
  presentJob(await backlogService.generate(params.projectId, body)),
);
