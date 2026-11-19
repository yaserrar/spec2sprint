import { route } from '~/server/http/route';
import { projectParams } from '~/schemas/project';
import { backlogService } from '~/server/modules/backlog/backlog.service';

export const GET = route({ params: projectParams }, ({ params }) => backlogService.get(params.projectId));
