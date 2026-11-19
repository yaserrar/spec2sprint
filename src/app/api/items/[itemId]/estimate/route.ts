import { route } from '~/server/http/route';
import { itemParams } from '~/schemas/backlog';
import { backlogService } from '~/server/modules/backlog/backlog.service';

/** A new estimate from the AI (not saved). */
export const POST = route({ params: itemParams }, ({ params }) => backlogService.estimate(params.itemId));
