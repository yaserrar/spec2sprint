import { route } from '~/server/http/route';
import { settingsService } from '~/server/modules/settings/settings.service';

/** Check the Claude Code login again (it is cached for 5 minutes). */
export const POST = route({}, () => settingsService.recheck());
