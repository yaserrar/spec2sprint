import { route } from '~/server/http/route';
import { reportBody, reportParams } from '~/schemas/report';
import { reportsService } from '~/server/modules/reports/reports.service';

export const GET = route({ params: reportParams }, ({ params }) => reportsService.get(params.projectId, params.index));
export const PUT = route({ params: reportParams, body: reportBody }, ({ params, body }) => reportsService.save(params.projectId, params.index, body));
