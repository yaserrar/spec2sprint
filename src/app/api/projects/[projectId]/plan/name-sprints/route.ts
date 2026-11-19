import { route } from '~/server/http/route';
import { projectParams } from '~/schemas/project';
import { planService } from '~/server/modules/plan/plan.service';
import { presentJob } from '~/server/presenters';

export const POST = route({ params: projectParams, status: 202 }, async ({ params }) => presentJob(await planService.nameSprints(params.projectId)));
