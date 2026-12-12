import { route } from '~/server/http/route';
import { riskActionBody, riskParams } from '~/schemas/risks';
import { risksService } from '~/server/modules/risks/risks.service';

export const POST = route({ params: riskParams, body: riskActionBody }, ({ params, body }) => risksService.createAction(params.riskId, body));
