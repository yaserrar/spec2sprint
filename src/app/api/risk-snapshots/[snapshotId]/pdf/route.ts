import { route } from '~/server/http/route';
import { riskSnapshotParams } from '~/schemas/risks';
import { riskDocumentService } from '~/server/modules/risks/risk-document.service';

/** A kickoff or COPIL document printed again from its snapshot; 404 for a sprint snapshot (test-plan spec §3.8). */
export const GET = route({ params: riskSnapshotParams }, async ({ params }) => {
  const { pdf, fileName } = await riskDocumentService.snapshotPdf(params.snapshotId);
  return new Response(new Uint8Array(pdf), {
    headers: { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="${fileName}"`, 'cache-control': 'no-store' },
  });
});
