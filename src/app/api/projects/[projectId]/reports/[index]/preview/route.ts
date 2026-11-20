import { route } from '~/server/http/route';
import { reportParams } from '~/schemas/report';
import { reportsService } from '~/server/modules/reports/reports.service';

/** The report as HTML, exactly as it would print now (shown in a sandboxed srcdoc frame). */
export const GET = route({ params: reportParams }, async ({ params }) => {
  const html = await reportsService.previewHtml(params.projectId, params.index);
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
});
