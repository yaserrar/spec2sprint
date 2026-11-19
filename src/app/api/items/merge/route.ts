import { route } from '~/server/http/route';
import { mergeItemsBody } from '~/schemas/backlog';
import { backlogService } from '~/server/modules/backlog/backlog.service';

export const POST = route({ body: mergeItemsBody }, ({ body }) => backlogService.mergeItems(body.ids));
