import { route } from '~/server/http/route';
import { projectParams } from '~/schemas/project';
import { generateRisksBody } from '~/schemas/risks';
import { risksService } from '~/server/modules/risks/risks.service';
import { presentJob } from '~/server/presenters';

/** "Draft the risk map": job RISKS (test-plan spec §3.7 b). */
export const POST = route({ params: projectParams, body: generateRisksBody, status: 202 }, async ({ params, body }) =>
  presentJob(await risksService.generate(params.projectId, body.language)),
);
