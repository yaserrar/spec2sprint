import 'server-only';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { query, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { z } from 'zod';
import { logger } from '~/server/config/logger';
import { checkDraft, checkRisks, checkTestCases } from './checks';
import {
  backlogDraftSchema,
  estimateSchema,
  extractionSchema,
  riskDraftSchema,
  sprintNamesSchema,
  sprintSummarySchema,
  testCaseDraftSchema,
} from '~/lib/ai-schemas';
import { claudeEnv, claudeExecutable, explainClaudeError } from './claude-code.client';
import {
  backlogPrompt,
  estimatePrompt,
  extractPrompt,
  nameSprintsPrompt,
  risksPrompt,
  sprintSummaryPrompt,
  SYSTEM,
  testCasesPrompt,
} from './prompts';
import { AiError, type AiProvider } from './types';

/**
 * Claude through Claude Code (the Agent SDK), signed in with the developer's
 * own Claude subscription: no API key (the key variables are removed from
 * the environment Claude Code starts with). Answers come back as structured
 * output against the same schemas as the API provider.
 *
 * Claude Code can't take an attached PDF: the spec is copied to a private
 * temporary folder and Claude reads it with the Read tool, its only tool.
 * Every other step runs with no tool at all.
 */
const TIMEOUT_MS = 15 * 60_000;

type Check<T> = (value: T) => string | null;

/** The JSON schema of a Zod schema, as structured output expects it. */
const jsonSchemaOf = (schema: z.ZodType) => (zodOutputFormat(schema) as unknown as { schema: Record<string, unknown> }).schema;

function resetText(resetsAt: number | undefined) {
  if (!resetsAt) return '';
  const at = new Date(resetsAt * 1000);
  return ` It resets at ${at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.`;
}

export function createClaudeCodeProvider(config: { model: string | null }): AiProvider {
  async function structured<S extends z.ZodType>(
    schema: S,
    prompt: string,
    options: { cwd?: string; tools?: string[]; maxTurns: number; check?: Check<z.infer<S>> },
  ): Promise<z.infer<S>> {
    let sessionId: string | null = null;
    let problem = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
      const stderr: string[] = [];
      let output: unknown = null;
      let failure: string | null = null;
      let limited: number | undefined | null = null;
      try {
        const stream = query({
          prompt: attempt === 0 ? prompt : `That answer can’t be used: ${problem} Answer again, in full.`,
          options: {
            cwd: options.cwd ?? os.tmpdir(),
            abortController: controller,
            resume: attempt === 0 ? undefined : (sessionId ?? undefined),
            model: config.model ?? undefined,
            maxTurns: options.maxTurns,
            systemPrompt: SYSTEM,
            // Neither the developer's personal settings nor a project's: a clean, predictable session.
            settingSources: [],
            strictMcpConfig: true,
            mcpServers: {},
            tools: options.tools ?? [],
            allowedTools: options.tools ?? [],
            canUseTool: async (toolName) => ({ behavior: 'deny', message: `${toolName} isn’t available here.` }),
            outputFormat: { type: 'json_schema', schema: jsonSchemaOf(schema) },
            env: claudeEnv(),
            pathToClaudeCodeExecutable: claudeExecutable(),
            stderr: (data) => {
              stderr.push(data);
              if (stderr.length > 20) stderr.shift();
            },
          },
        });
        for await (const message of stream as AsyncIterable<SDKMessage>) {
          if ('session_id' in message && message.session_id) sessionId = message.session_id;
          if (message.type === 'rate_limit_event' && message.rate_limit_info.status === 'rejected') limited = message.rate_limit_info.resetsAt;
          if (message.type === 'assistant' && message.error === 'rate_limit') limited ??= undefined;
          if (message.type === 'result') {
            if (message.subtype === 'success' && !message.is_error) output = message.structured_output;
            else failure = message.subtype === 'error_max_turns' ? 'Claude needed more steps than allowed.' : message.subtype === 'success' ? message.result : (message.errors?.filter(Boolean).join(' ') || 'Claude Code stopped with an error.');
          }
        }
      } catch (error) {
        if (controller.signal.aborted) throw new AiError('Claude took longer than 15 minutes and was stopped. Try again.');
        if (limited !== null) throw new AiError(`Your Claude usage limit is reached.${resetText(limited)} Try again then.`);
        const raw = [error instanceof Error ? error.message : String(error), ...stderr.slice(-5)].join('\n');
        logger.warn({ err: error, stderr: stderr.slice(-5) }, 'Claude Code failed');
        throw new AiError(explainClaudeError(raw));
      } finally {
        clearTimeout(timeout);
      }
      if (limited !== null && !output) throw new AiError(`Your Claude usage limit is reached.${resetText(limited)} Try again then.`);
      const parsed = schema.safeParse(output);
      if (parsed.success) {
        problem = options.check?.(parsed.data) ?? '';
        if (!problem) return parsed.data;
      } else {
        problem = failure ?? (parsed.error.issues.slice(0, 8).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') || 'No answer.');
      }
      if (!sessionId) break;
    }
    throw new AiError(`Claude’s answer was invalid twice (${problem}). Try again.`);
  }

  return {
    name: 'claude-code',

    async extractRequirements(input) {
      const dir = await mkdtemp(path.join(os.tmpdir(), 'spec2sprint-'));
      try {
        await writeFile(path.join(dir, 'spec.pdf'), input.spec.data);
        const pages = input.pages ? input.pages.to - input.pages.from + 1 : input.spec.pageCount;
        return await structured(extractionSchema, extractPrompt(input, 'spec.pdf'), {
          cwd: dir,
          tools: ['Read'],
          maxTurns: Math.ceil(pages / 20) + 8,
          check: (value) => {
            const bad = value.requirements.filter((r) => r.sourcePages.some((p) => p < 1 || p > input.spec.pageCount));
            return bad.length ? `sourcePages must be between 1 and ${input.spec.pageCount} (wrong for ${bad.map((r) => r.title).slice(0, 3).join(', ')}).` : null;
          },
        });
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      }
    },

    async draftBacklog(input) {
      return structured(backlogDraftSchema, backlogPrompt(input), {
        maxTurns: 4,
        check: (value) => checkDraft(value, input),
      });
    },

    async nameSprints(input) {
      return structured(sprintNamesSchema, nameSprintsPrompt(input), { maxTurns: 4 });
    },

    async estimate(input) {
      return structured(estimateSchema, estimatePrompt(input), { maxTurns: 4 });
    },

    async sprintSummary(input) {
      return structured(sprintSummarySchema, sprintSummaryPrompt(input), { maxTurns: 4 });
    },

    /** Test-plan spec §6.1: one epic, items chunked by 12; extra cases are clipped by the job, not refused. */
    async draftTestCases(input) {
      return structured(testCaseDraftSchema, testCasesPrompt(input), {
        maxTurns: 4,
        check: (value) => checkTestCases(value, input),
      });
    },

    /** Test-plan spec §6.1: probability and impact are never refused (the job clamps them to 1–4). */
    async draftRisks(input) {
      return structured(riskDraftSchema, risksPrompt(input), {
        maxTurns: 4,
        check: (value) => checkRisks(value, input),
      });
    },
  };
}
