import { route } from '~/server/http/route';
import { projectParams } from '~/schemas/project';
import { risksService } from '~/server/modules/risks/risks.service';

/** "Freeze the kickoff baseline" (test-plan spec §3.8). */
export const POST = route({ params: projectParams }, ({ params }) => risksService.baseline(params.projectId));
