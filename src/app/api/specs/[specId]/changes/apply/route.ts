import { route } from '~/server/http/route';
import { specParams } from '~/schemas/spec';
import { changesService } from '~/server/modules/changes/changes.service';

export const POST = route({ params: specParams }, ({ params }) => changesService.apply(params.specId));
