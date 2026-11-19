import { route } from '~/server/http/route';
import { mergeRequirementsBody } from '~/schemas/spec';
import { specsService } from '~/server/modules/specs/specs.service';

export const POST = route({ body: mergeRequirementsBody }, ({ body }) => specsService.merge(body.ids));
