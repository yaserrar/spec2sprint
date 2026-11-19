import { route } from '~/server/http/route';
import { specParams } from '~/schemas/spec';
import { changesService } from '~/server/modules/changes/changes.service';
import { presentJob } from '~/server/presenters';

export const POST = route({ params: specParams, status: 202 }, async ({ params }) => presentJob(await changesService.prepare(params.specId)));
