/** Runs once when the Next.js server boots: AI jobs left running by a previous process are marked failed. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { jobsService } = await import('./server/modules/jobs/jobs.service');
  await jobsService.recover().catch((error) => console.error('[spec2sprint] Job recovery failed', error));
}
