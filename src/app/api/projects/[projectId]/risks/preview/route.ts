import { route } from '~/server/http/route';
import { projectParams } from '~/schemas/project';
import { riskPreviewQuery } from '~/schemas/risks';
import { riskDocumentService } from '~/server/modules/risks/risk-document.service';

/** The client document as HTML, exactly as it would print now, not stored (test-plan spec §3.8). */
export const GET = route({ params: projectParams, query: riskPreviewQuery }, async ({ params, query }) => {
  const html = await riskDocumentService.previewHtml(params.projectId, query);
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
});
