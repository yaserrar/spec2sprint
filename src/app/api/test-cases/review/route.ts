import { route } from '~/server/http/route';
import { reviewTestCasesBody } from '~/schemas/tests';
import { testsService } from '~/server/modules/tests/tests.service';

/** Mark one or many cases reviewed. */
export const POST = route({ body: reviewTestCasesBody }, ({ body }) => testsService.review(body.ids));
