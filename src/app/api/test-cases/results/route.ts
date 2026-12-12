import { route } from '~/server/http/route';
import { recordResultsBody } from '~/schemas/tests';
import { testsService } from '~/server/modules/tests/tests.service';

/** Results of a sprint's run; 422 for a case still in draft (test-plan spec §3.5). */
export const POST = route({ body: recordResultsBody }, ({ body }) => testsService.recordResults(body));
