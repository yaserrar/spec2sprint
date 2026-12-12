import { route } from '~/server/http/route';
import { projectParams } from '~/schemas/project';
import { dodBody } from '~/schemas/tests';
import { testsService } from '~/server/modules/tests/tests.service';

/** The project's Definition of Done; `criteria: null` resets it to the defaults (test-plan spec §3.2). */
export const PUT = route({ params: projectParams, body: dodBody }, ({ params, body }) => testsService.saveDod(params.projectId, body));
