import { route } from '~/server/http/route';
import { testCaseParams, testCasePatch } from '~/schemas/tests';
import { testsService } from '~/server/modules/tests/tests.service';

export const PATCH = route({ params: testCaseParams, body: testCasePatch }, ({ params, body }) => testsService.updateCase(params.caseId, body));

export const DELETE = route({ params: testCaseParams }, async ({ params }) => {
  await testsService.removeCase(params.caseId);
  return new Response(null, { status: 204 });
});
