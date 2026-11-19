import { route } from '~/server/http/route';
import { projectParams } from '~/schemas/project';
import { coverageService } from '~/server/modules/coverage/coverage.service';

export const GET = route({ params: projectParams }, ({ params }) => coverageService.get(params.projectId));
