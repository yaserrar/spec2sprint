import 'server-only';
import { prisma } from '~/server/config/prisma';
import { logger } from '~/server/config/logger';
import { HttpError } from '~/server/http/errors';
import { AiError } from '~/server/modules/ai';

/**
 * Long AI steps run in the background (spec §4): the request starts the job
 * and returns at once, the UI polls its progress. One job per kind and
 * project at a time. A server restart marks running jobs as failed.
 */
export const JOB_KINDS = ['EXTRACT', 'BACKLOG', 'NAME_SPRINTS', 'CHANGE_IMPACT', 'JIRA_PUSH', 'REPORT_SUMMARY', 'TEST_CASES', 'RISKS'] as const;
export type JobKind = (typeof JOB_KINDS)[number];

export type JobContext = {
  jobId: string;
  progress: (step: string, done?: number, total?: number) => Promise<void>;
};

export const jobsService = {
  /** `work` may return a closing message, left as the finished job's `step` for the UI (e.g. "Claude found no additional risk"). */
  async start(input: { projectId: string; kind: JobKind; targetId?: string | null }, work: (ctx: JobContext) => Promise<string | void>) {
    const running = await prisma.job.findFirst({
      where: { projectId: input.projectId, kind: input.kind, status: { in: ['QUEUED', 'RUNNING'] } },
    });
    if (running) throw new HttpError(409, 'This step is already running. Wait for it to finish.', 'JOB_RUNNING');
    const job = await prisma.job.create({
      data: { projectId: input.projectId, kind: input.kind, targetId: input.targetId ?? null, status: 'RUNNING', step: 'Starting…' },
    });
    const ctx: JobContext = {
      jobId: job.id,
      progress: async (step, done, total) => {
        await prisma.job.update({ where: { id: job.id }, data: { step, ...(done !== undefined ? { done } : {}), ...(total !== undefined ? { total } : {}) } });
      },
    };
    void (async () => {
      try {
        const result = await work(ctx);
        await prisma.job.update({ where: { id: job.id }, data: { status: 'SUCCEEDED', step: result || null, finishedAt: new Date() } });
      } catch (error) {
        const message = error instanceof AiError || error instanceof HttpError ? error.message : 'Something went wrong. Try again.';
        if (!(error instanceof AiError || error instanceof HttpError)) logger.error({ err: error, jobId: job.id, kind: input.kind }, 'Job failed');
        await prisma.job.update({ where: { id: job.id }, data: { status: 'FAILED', error: message, finishedAt: new Date() } }).catch(() => undefined);
      }
    })();
    return job;
  },

  latest(projectId: string, kind: JobKind) {
    return prisma.job.findFirst({ where: { projectId, kind }, orderBy: { createdAt: 'desc' } });
  },

  /** On server start: jobs left running by a previous process can't finish. */
  async recover() {
    const { count } = await prisma.job.updateMany({
      where: { status: { in: ['QUEUED', 'RUNNING'] } },
      data: { status: 'FAILED', error: 'The server stopped during this step. Run it again.', finishedAt: new Date() },
    });
    await prisma.specVersion.updateMany({
      where: { status: 'EXTRACTING' },
      data: { status: 'FAILED', error: 'The server stopped while reading the spec. Read it again.' },
    });
    if (count) logger.warn({ count }, 'Marked interrupted jobs as failed');
  },
};
