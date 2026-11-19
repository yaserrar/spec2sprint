import { route } from '~/server/http/route';
import { specParams } from '~/schemas/spec';
import { specsService } from '~/server/modules/specs/specs.service';

/** Mark the requirement list as reviewed (the gate before the backlog). */
export const POST = route({ params: specParams }, ({ params }) => specsService.markReviewed(params.specId));
