import { route } from '~/server/http/route';
import { itemParams, itemPatch } from '~/schemas/backlog';
import { backlogService } from '~/server/modules/backlog/backlog.service';

export const PATCH = route({ params: itemParams, body: itemPatch }, ({ params, body }) => backlogService.updateItem(params.itemId, body));
export const DELETE = route({ params: itemParams }, ({ params }) => backlogService.removeItem(params.itemId));
