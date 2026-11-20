import { route } from '~/server/http/route';
import { reportParams } from '~/schemas/report';
import { reportsService } from '~/server/modules/reports/reports.service';

const pdfResponse = ({ pdf, fileName }: { pdf: Buffer; fileName: string }) =>
  new Response(new Uint8Array(pdf), {
    headers: { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="${fileName}"`, 'cache-control': 'no-store' },
  });

/** Generates the report now (freezing its data) and returns the PDF. */
export const POST = route({ params: reportParams }, async ({ params }) => pdfResponse(await reportsService.generatePdf(params.projectId, params.index)));

/** The last generated report, as it was sent. */
export const GET = route({ params: reportParams }, async ({ params }) => pdfResponse(await reportsService.lastPdf(params.projectId, params.index)));
