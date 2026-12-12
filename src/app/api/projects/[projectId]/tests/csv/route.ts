import { route } from '~/server/http/route';
import { projectParams } from '~/schemas/project';
import { testsCsvQuery } from '~/schemas/tests';
import { testsService } from '~/server/modules/tests/tests.service';

/** The test cases as CSV for QA: the cahier de recette in French (test-plan spec §3.4). */
export const GET = route({ params: projectParams, query: testsCsvQuery }, async ({ params, query }) => {
  const { body, fileName } = await testsService.csv(params.projectId, query.lang, query.drafts);
  return new Response(body, {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${fileName}"` },
  });
});
