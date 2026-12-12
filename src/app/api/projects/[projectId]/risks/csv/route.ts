import { route } from '~/server/http/route';
import { projectParams } from '~/schemas/project';
import { riskCsvQuery } from '~/schemas/risks';
import { risksService } from '~/server/modules/risks/risks.service';

/** The risk register as CSV for the team (test-plan spec §3.8). */
export const GET = route({ params: projectParams, query: riskCsvQuery }, async ({ params, query }) => {
  const { body, fileName } = await risksService.csv(params.projectId, query.lang, query.drafts);
  return new Response(body, {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${fileName}"` },
  });
});
