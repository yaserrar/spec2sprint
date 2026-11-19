import { route } from '~/server/http/route';
import { teamBody } from '~/schemas/plan';
import { projectParams } from '~/schemas/project';
import { planService } from '~/server/modules/plan/plan.service';

export const GET = route({ params: projectParams }, ({ params }) => planService.team(params.projectId));
export const PUT = route({ params: projectParams, body: teamBody }, ({ params, body }) => planService.saveTeam(params.projectId, body));
