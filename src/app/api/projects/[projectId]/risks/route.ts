import { route } from '~/server/http/route';
import { projectParams } from '~/schemas/project';
import { createRiskBody, riskMapQuery } from '~/schemas/risks';
import { risksService } from '~/server/modules/risks/risks.service';

/** The risk map: register, live signals (text in `?lang=`), heat map, evolution, documents (test-plan spec §3.6–3.8). */
export const GET = route({ params: projectParams, query: riskMapQuery }, ({ params, query }) => risksService.get(params.projectId, query.lang));

/** A risk written by hand, one computed signal (`{ signalKey }`), or every NEW one (`{ signalKeys: 'all-new' }`). */
export const POST = route({ params: projectParams, body: createRiskBody }, ({ params, body }) => risksService.add(params.projectId, body));
