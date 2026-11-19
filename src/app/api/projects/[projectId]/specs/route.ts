import { route } from '~/server/http/route';
import { badRequest } from '~/server/http/errors';
import { projectParams } from '~/schemas/project';
import { specsService } from '~/server/modules/specs/specs.service';

export const GET = route({ params: projectParams }, ({ params }) => specsService.list(params.projectId));

/** Upload a PDF (multipart, field "file"): a new version, read in the background. */
export const POST = route({ params: projectParams, status: 201 }, async ({ params, req }) => {
  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) throw badRequest('Attach the spec as a PDF file.');
  return specsService.upload(params.projectId, file);
});
