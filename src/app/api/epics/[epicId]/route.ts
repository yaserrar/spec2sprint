import { z } from 'zod';
import { route } from '~/server/http/route';
import { epicBody, epicParams } from '~/schemas/backlog';
import { backlogService } from '~/server/modules/backlog/backlog.service';

export const PATCH = route({ params: epicParams, body: epicBody.partial().extend({ position: z.number().finite().optional() }) }, ({ params, body }) =>
  backlogService.updateEpic(params.epicId, body),
);
export const DELETE = route({ params: epicParams }, ({ params }) => backlogService.removeEpic(params.epicId));
