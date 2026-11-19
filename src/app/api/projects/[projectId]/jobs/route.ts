import { z } from 'zod';
import { route } from '~/server/http/route';
import { projectParams } from '~/schemas/project';
import { JOB_KINDS, jobsService } from '~/server/modules/jobs/jobs.service';
import { presentJob } from '~/server/presenters';

/** The latest job of a kind, for progress. */
export const GET = route({ params: projectParams, query: z.object({ kind: z.enum(JOB_KINDS) }) }, async ({ params, query }) => {
  const job = await jobsService.latest(params.projectId, query.kind);
  return { job: job ? presentJob(job) : null };
});
