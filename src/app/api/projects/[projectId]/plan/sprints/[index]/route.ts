import { route } from '~/server/http/route';
import { sprintNameBody, sprintParams } from '~/schemas/plan';
import { planService } from '~/server/modules/plan/plan.service';

export const PUT = route({ params: sprintParams, body: sprintNameBody }, ({ params, body }) => planService.renameSprint(params.projectId, params.index, body));
