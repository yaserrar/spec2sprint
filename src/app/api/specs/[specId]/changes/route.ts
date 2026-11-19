import { route } from '~/server/http/route';
import { specParams } from '~/schemas/spec';
import { changesService } from '~/server/modules/changes/changes.service';

/** What changed against the active version, and the impact. */
export const GET = route({ params: specParams }, ({ params }) => changesService.impact(params.specId));
