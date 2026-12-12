import { route } from '~/server/http/route';
import { riskParams, riskPatch } from '~/schemas/risks';
import { risksService } from '~/server/modules/risks/risks.service';

export const PATCH = route({ params: riskParams, body: riskPatch }, ({ params, body }) => risksService.update(params.riskId, body));

export const DELETE = route({ params: riskParams }, async ({ params }) => {
  await risksService.remove(params.riskId);
  return new Response(null, { status: 204 });
});
