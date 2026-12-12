import { route } from '~/server/http/route';
import { projectParams } from '~/schemas/project';
import { generateTestCasesBody } from '~/schemas/tests';
import { testsService } from '~/server/modules/tests/tests.service';
import { presentJob } from '~/server/presenters';

/** Draft test cases from the acceptance criteria (job TEST_CASES, test-plan spec §3.1). */
export const POST = route({ params: projectParams, body: generateTestCasesBody, status: 202 }, async ({ params, body }) =>
  presentJob(await testsService.generate(params.projectId, body)),
);
