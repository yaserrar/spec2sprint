import { route } from '~/server/http/route';
import { createTestCaseBody } from '~/schemas/tests';
import { testsService } from '~/server/modules/tests/tests.service';

/** A test case written by hand (test-plan spec §3.1). */
export const POST = route({ body: createTestCaseBody, status: 201 }, ({ body }) => testsService.createCase(body));
