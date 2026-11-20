import 'server-only';
import { HttpError } from '~/server/http/errors';

/**
 * Prints the report's HTML to PDF with Chrome: Google Chrome when installed,
 * else Playwright's Chromium (`npx playwright-core install chromium`). The
 * page size comes from the document (@page: landscape A4).
 */
export async function htmlToPdf(html: string): Promise<Buffer> {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true })).catch(() => {
    throw new HttpError(503, 'Printing the report needs Google Chrome on this machine (or run `npx playwright-core install chromium`).', 'INTERNAL');
  });
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load', timeout: 30_000 });
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    return await page.pdf({ preferCSSPageSize: true, printBackground: true, margin: { top: '0', right: '0', bottom: '0', left: '0' } });
  } finally {
    await browser.close().catch(() => undefined);
  }
}
