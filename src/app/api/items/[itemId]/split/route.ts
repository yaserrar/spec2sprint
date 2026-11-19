import { route } from '~/server/http/route';
import { itemParams, splitItemBody } from '~/schemas/backlog';
import { backlogService } from '~/server/modules/backlog/backlog.service';

export const POST = route({ params: itemParams, body: splitItemBody }, ({ params, body }) => backlogService.splitItem(params.itemId, body.parts));
