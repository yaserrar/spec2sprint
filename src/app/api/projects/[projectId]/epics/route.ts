import { route } from '~/server/http/route';
import { epicBody } from '~/schemas/backlog';
import { projectParams } from '~/schemas/project';
import { backlogService } from '~/server/modules/backlog/backlog.service';

export const POST = route({ params: projectParams, body: epicBody, status: 201 }, ({ params, body }) => backlogService.createEpic(params.projectId, body));
