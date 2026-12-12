import { route } from '~/server/http/route';
import { projectParams } from '~/schemas/project';
import { dismissSignalBody } from '~/schemas/risks';
import { risksService } from '~/server/modules/risks/risks.service';

/** "Ignore this signal" and its undo (test-plan spec §3.7). */
export const PUT = route({ params: projectParams, body: dismissSignalBody }, ({ params, body }) => risksService.dismiss(params.projectId, body));
