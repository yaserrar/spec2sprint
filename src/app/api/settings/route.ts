import { route } from '~/server/http/route';
import { settingsBody } from '~/schemas/project';
import { settingsService } from '~/server/modules/settings/settings.service';

export const GET = route({}, () => settingsService.get());
export const PUT = route({ body: settingsBody }, ({ body }) => settingsService.update(body));
