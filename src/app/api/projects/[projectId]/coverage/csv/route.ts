import { route } from '~/server/http/route';
import { projectParams } from '~/schemas/project';
import { coverageService } from '~/server/modules/coverage/coverage.service';

/** The coverage matrix as CSV (to send the client). */
export const GET = route({ params: projectParams }, async ({ params }) => {
  const { body, fileName } = await coverageService.csv(params.projectId);
  return new Response(body, {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${fileName}"` },
  });
});
