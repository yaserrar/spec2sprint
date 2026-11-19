import { route } from '~/server/http/route';
import { requirementParams, requirementPatch } from '~/schemas/spec';
import { specsService } from '~/server/modules/specs/specs.service';

export const PATCH = route({ params: requirementParams, body: requirementPatch }, ({ params, body }) => specsService.updateRequirement(params.requirementId, body));
export const DELETE = route({ params: requirementParams }, ({ params }) => specsService.removeRequirement(params.requirementId));
