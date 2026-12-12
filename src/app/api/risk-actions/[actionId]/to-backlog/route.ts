import { route } from '~/server/http/route';
import { actionToBacklogBody, riskActionParams } from '~/schemas/risks';
import { risksService } from '~/server/modules/risks/risks.service';

/** "Add to backlog" on a spike, buffer or task (test-plan spec §3.8). */
export const POST = route({ params: riskActionParams, body: actionToBacklogBody }, ({ params, body }) => risksService.toBacklog(params.actionId, body));
