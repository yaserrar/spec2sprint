import { route } from '~/server/http/route';
import { projectParams } from '~/schemas/project';
import { accentBody } from '~/schemas/report';
import { brandingService } from '~/server/modules/reports/branding';

export const PUT = route({ params: projectParams, body: accentBody }, ({ params, body }) => brandingService.setAccent(params.projectId, body.accentColor));
