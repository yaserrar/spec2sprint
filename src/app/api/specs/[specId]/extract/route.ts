import { route } from '~/server/http/route';
import { specParams } from '~/schemas/spec';
import { specsService } from '~/server/modules/specs/specs.service';
import { presentJob } from '~/server/presenters';

/** Read the PDF (again) with the AI. */
export const POST = route({ params: specParams, status: 202 }, async ({ params }) => presentJob(await specsService.extract(params.specId)));
