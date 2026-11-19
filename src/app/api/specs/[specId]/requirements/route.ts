import { route } from '~/server/http/route';
import { requirementBody, specParams } from '~/schemas/spec';
import { specsService } from '~/server/modules/specs/specs.service';

export const POST = route({ params: specParams, body: requirementBody, status: 201 }, ({ params, body }) => specsService.addRequirement(params.specId, body));
