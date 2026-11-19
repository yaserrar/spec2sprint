import { route } from '~/server/http/route';
import { specParams } from '~/schemas/spec';
import { specsService } from '~/server/modules/specs/specs.service';

/** The PDF itself, for the page viewer. */
export const GET = route({ params: specParams }, async ({ params }) => {
  const { data, fileName } = await specsService.file(params.specId);
  return new Response(new Uint8Array(data), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${encodeURIComponent(fileName)}"`,
      'Cache-Control': 'private, max-age=3600',
    },
  });
});
