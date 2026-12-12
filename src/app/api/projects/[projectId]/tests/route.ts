import { route } from '~/server/http/route';
import { projectParams } from '~/schemas/project';
import { testsService } from '~/server/modules/tests/tests.service';

/** The test plan: cases per epic and item, DoD, exit criteria, counts (test-plan spec §4.1). */
export const GET = route({ params: projectParams }, ({ params }) => testsService.get(params.projectId));
