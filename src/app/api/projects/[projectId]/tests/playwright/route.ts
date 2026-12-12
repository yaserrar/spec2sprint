import { route } from '~/server/http/route';
import { projectParams } from '~/schemas/project';
import { testsService } from '~/server/modules/tests/tests.service';

/** Playwright skeletons of the reviewed automated E2E cases, one file per epic, zipped (test-plan spec §3.4). */
export const GET = route({ params: projectParams }, async ({ params }) => {
  const { body, fileName } = await testsService.playwright(params.projectId);
  return new Response(new Uint8Array(body), {
    headers: { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${fileName}"`, 'Cache-Control': 'no-store' },
  });
});
