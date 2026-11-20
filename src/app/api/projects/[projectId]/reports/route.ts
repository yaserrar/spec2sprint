import { route } from '~/server/http/route';
import { projectParams } from '~/schemas/project';
import { reportsService } from '~/server/modules/reports/reports.service';

export const GET = route({ params: projectParams }, ({ params }) => reportsService.overview(params.projectId));
