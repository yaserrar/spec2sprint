import { route } from '~/server/http/route';
import { itemParams, moveItemBody } from '~/schemas/backlog';
import { backlogService } from '~/server/modules/backlog/backlog.service';

export const POST = route({ params: itemParams, body: moveItemBody }, ({ params, body }) => backlogService.moveItem(params.itemId, body));
