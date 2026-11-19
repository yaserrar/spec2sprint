import { route } from '~/server/http/route';
import { itemParams, pinItemBody } from '~/schemas/backlog';
import { planService } from '~/server/modules/plan/plan.service';

/** Move an item to a sprint by hand (null: back to the planner). */
export const POST = route({ params: itemParams, body: pinItemBody }, ({ params, body }) => planService.pin(params.itemId, body.sprint));
