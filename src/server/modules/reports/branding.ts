import 'server-only';
import path from 'node:path';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { prisma } from '~/server/config/prisma';
import { notFound, unprocessable } from '~/server/http/errors';

/**
 * The project's logo and accent colour for its sprint reports. The logo
 * lives in data/brand/<project>.<ext>, next to the database.
 */
const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg' };
const MIME: Record<string, string> = Object.fromEntries(Object.entries(TYPES).map(([mime, ext]) => [ext, mime]));
const brandDir = () => path.join(process.cwd(), 'data', 'brand');

export const brandingService = {
  async uploadLogo(projectId: string, file: File) {
    const project = await prisma.project.findUnique({ where: { id: projectId } });
    if (!project) throw notFound('Project');
    const ext = TYPES[file.type];
    if (!ext) throw unprocessable('Use a PNG, JPG, WebP or SVG image.');
    if (file.size > MAX_LOGO_BYTES) throw unprocessable('The logo is over 2 MB.');
    const data = Buffer.from(await file.arrayBuffer());
    if (ext === 'svg' && /<script|on\w+=|javascript:/i.test(data.toString('utf8'))) throw unprocessable('This SVG contains scripts: export it again without them.');
    await mkdir(brandDir(), { recursive: true });
    if (project.logoFile) await rm(path.join(brandDir(), project.logoFile), { force: true });
    const name = `${projectId}.${ext}`;
    await writeFile(path.join(brandDir(), name), data);
    await prisma.project.update({ where: { id: projectId }, data: { logoFile: name } });
  },

  async removeLogo(projectId: string) {
    const project = await prisma.project.findUnique({ where: { id: projectId } });
    if (!project) throw notFound('Project');
    if (project.logoFile) await rm(path.join(brandDir(), project.logoFile), { force: true });
    await prisma.project.update({ where: { id: projectId }, data: { logoFile: null } });
  },

  async setAccent(projectId: string, accentColor: string | null) {
    await prisma.project.update({ where: { id: projectId }, data: { accentColor } });
  },

  /** The logo file, or null when the project has none (or it went missing). */
  async logo(projectId: string): Promise<{ data: Buffer; mime: string } | null> {
    const project = await prisma.project.findUnique({ where: { id: projectId }, select: { logoFile: true } });
    if (!project?.logoFile) return null;
    const data = await readFile(path.join(brandDir(), project.logoFile)).catch(() => null);
    if (!data) return null;
    return { data, mime: MIME[project.logoFile.split('.').pop() ?? ''] ?? 'application/octet-stream' };
  },
};
