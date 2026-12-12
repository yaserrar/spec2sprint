import { route } from '~/server/http/route';
import { projectParams } from '~/schemas/project';
import { riskPdfBody } from '~/schemas/risks';
import { riskDocumentService } from '~/server/modules/risks/risk-document.service';

/** Generates the client document, stores it with its KICKOFF or COPIL snapshot, and returns the PDF (test-plan spec §3.8). */
export const POST = route({ params: projectParams, body: riskPdfBody }, async ({ params, body }) => {
  const { pdf, fileName } = await riskDocumentService.generatePdf(params.projectId, body);
  return new Response(new Uint8Array(pdf), {
    headers: { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="${fileName}"`, 'cache-control': 'no-store' },
  });
});
