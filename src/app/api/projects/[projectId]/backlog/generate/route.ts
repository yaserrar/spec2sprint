import { route } from '~/server/http/route';
import { projectParams } from '~/schemas/project';
import { backlogService } from '~/server/modules/backlog/backlog.service';
import { presentJob } from '~/server/presenters';

/** Draft the backlog from the reviewed requirements (replaces the current one). */
export const POST = route({ params: projectParams, status: 202 }, async ({ params }) => presentJob(await backlogService.generate(params.projectId)));
