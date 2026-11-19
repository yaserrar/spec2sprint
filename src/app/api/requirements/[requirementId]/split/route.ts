import { route } from '~/server/http/route';
import { requirementParams, splitRequirementBody } from '~/schemas/spec';
import { specsService } from '~/server/modules/specs/specs.service';

export const POST = route({ params: requirementParams, body: splitRequirementBody }, ({ params, body }) => specsService.split(params.requirementId, body));
