import { route } from '~/server/http/route';
import { badRequest, notFound } from '~/server/http/errors';
import { projectParams } from '~/schemas/project';
import { brandingService } from '~/server/modules/reports/branding';

export const GET = route({ params: projectParams }, async ({ params }) => {
  const logo = await brandingService.logo(params.projectId);
  if (!logo) throw notFound('Logo');
  return new Response(new Uint8Array(logo.data), { headers: { 'content-type': logo.mime, 'cache-control': 'private, max-age=31536000, immutable', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" } });
});

/** Upload the logo (multipart, field "file"): PNG, JPG, WebP or SVG, 2 MB at most. */
export const POST = route({ params: projectParams }, async ({ params, req }) => {
  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) throw badRequest('Attach the logo as an image file.');
  await brandingService.uploadLogo(params.projectId, file);
});

export const DELETE = route({ params: projectParams }, ({ params }) => brandingService.removeLogo(params.projectId));
