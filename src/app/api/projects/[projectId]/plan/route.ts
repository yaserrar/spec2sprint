import { route } from '~/server/http/route';
import { projectParams } from '~/schemas/project';
import { planService } from '~/server/modules/plan/plan.service';

export const GET = route({ params: projectParams }, ({ params }) => planService.plan(params.projectId));
