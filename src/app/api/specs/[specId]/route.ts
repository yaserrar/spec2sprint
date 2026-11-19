import { route } from '~/server/http/route';
import { specParams } from '~/schemas/spec';
import { specsService } from '~/server/modules/specs/specs.service';

export const GET = route({ params: specParams }, ({ params }) => specsService.detail(params.specId));
export const DELETE = route({ params: specParams }, ({ params }) => specsService.remove(params.specId));
