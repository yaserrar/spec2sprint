import { route } from '~/server/http/route';
import { riskActionParams, riskActionPatch } from '~/schemas/risks';
import { risksService } from '~/server/modules/risks/risks.service';

export const PATCH = route({ params: riskActionParams, body: riskActionPatch }, ({ params, body }) => risksService.updateAction(params.actionId, body));

export const DELETE = route({ params: riskActionParams }, async ({ params }) => {
  await risksService.removeAction(params.actionId);
  return new Response(null, { status: 204 });
});
