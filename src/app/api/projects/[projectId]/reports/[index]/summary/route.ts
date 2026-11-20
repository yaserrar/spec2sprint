import { route } from '~/server/http/route';
import { reportParams } from '~/schemas/report';
import { presentJob } from '~/server/presenters';
import { reportsService } from '~/server/modules/reports/reports.service';

/** Claude drafts the summary (a REPORT_SUMMARY job). */
export const POST = route({ params: reportParams, status: 202 }, async ({ params }) => presentJob(await reportsService.summarize(params.projectId, params.index)));
