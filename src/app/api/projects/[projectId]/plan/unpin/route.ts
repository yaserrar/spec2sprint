import { route } from '~/server/http/route';
import { projectParams } from '~/schemas/project';
import { planService } from '~/server/modules/plan/plan.service';

/** Give every item moved by hand back to the planner. */
export const POST = route({ params: projectParams }, ({ params }) => planService.unpinAll(params.projectId));
