import 'server-only';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import QRCode from 'qrcode';
import type { ReportAssets } from '~/lib/report/report-html';
import { safeUrl } from '~/lib/report/report-html';

/** Fonts embedded in every report (base64 woff2, read once), QR codes and the logo as a data URL. */
let fonts: ReportAssets['fonts'] | null = null;

async function loadFonts(): Promise<ReportAssets['fonts']> {
  if (fonts) return fonts;
  const file = (pkg: string, name: string) => readFile(path.join(process.cwd(), 'node_modules', '@fontsource', pkg, 'files', name)).then((b) => b.toString('base64'));
  const [inter400, inter500, inter600, inter700, mono400, mono500] = await Promise.all([
    file('inter', 'inter-latin-400-normal.woff2'),
    file('inter', 'inter-latin-500-normal.woff2'),
    file('inter', 'inter-latin-600-normal.woff2'),
    file('inter', 'inter-latin-700-normal.woff2'),
    file('geist-mono', 'geist-mono-latin-400-normal.woff2'),
    file('geist-mono', 'geist-mono-latin-500-normal.woff2'),
  ]);
  fonts = { inter400, inter500, inter600, inter700, mono400, mono500 };
  return fonts;
}

const qr = async (value: string | null) => {
  const url = safeUrl(value);
  if (!url) return null;
  return QRCode.toString(url, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#08090bff', light: '#ffffffff' } });
};

export async function reportAssets(input: { logo: { data: Buffer; mime: string } | null; demoUrl: string | null; stagingUrl: string | null }): Promise<ReportAssets> {
  const [f, demo, staging] = await Promise.all([loadFonts(), qr(input.demoUrl), qr(input.stagingUrl)]);
  return {
    fonts: f,
    logo: input.logo ? `data:${input.logo.mime};base64,${input.logo.data.toString('base64')}` : null,
    qr: { demo, staging },
  };
}

/** Fonts and the logo: a document with no links to print as QR codes (the risk map, test-plan spec §3.8). */
export async function documentAssets(logo: { data: Buffer; mime: string } | null): Promise<Pick<ReportAssets, 'fonts' | 'logo'>> {
  return { fonts: await loadFonts(), logo: logo ? `data:${logo.mime};base64,${logo.data.toString('base64')}` : null };
}
