import { route } from '~/server/http/route';
import { reviewRisksBody } from '~/schemas/risks';
import { risksService } from '~/server/modules/risks/risks.service';

/** "Mark reviewed": drafts become open, and all are stamped reviewed now. */
export const POST = route({ body: reviewRisksBody }, ({ body }) => risksService.review(body.ids));
