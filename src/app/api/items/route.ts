import { route } from '~/server/http/route';
import { itemBody } from '~/schemas/backlog';
import { backlogService } from '~/server/modules/backlog/backlog.service';

export const POST = route({ body: itemBody, status: 201 }, ({ body }) => backlogService.createItem(body));
