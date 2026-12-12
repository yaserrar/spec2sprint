import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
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
 * Claude through the Anthropic API (spec §6): structured outputs validated
 * with Zod, one retry with the validation error, streaming (long answers),
 * the spec PDF sent as a cached document block so the following calls on the
 * same spec don't pay for it again.
 */
export const DEFAULT_MODEL = 'claude-opus-5-5';

type Effort = 'low' | 'medium' | 'high';
type Content = Anthropic.Beta.Messages.BetaContentBlockParam[];

/** A check the schema can't express. Returns what's wrong, or null. */
export type OutputCheck<T> = (value: T) => string | null;

function explain(error: unknown): AiError {
  if (error instanceof AiError) return error;
  if (error instanceof Anthropic.AuthenticationError) return new AiError('Anthropic refused the API key. Check it in Settings.');
  if (error instanceof Anthropic.PermissionDeniedError) return new AiError('This API key can’t use the model. Check your Anthropic account.');
  if (error instanceof Anthropic.RateLimitError) return new AiError('Anthropic is rate limiting this key. Try again in a minute.');
  if (error instanceof Anthropic.BadRequestError) return new AiError(`Anthropic refused the request: ${error.message}`);
  if (error instanceof Anthropic.APIConnectionError) return new AiError('Couldn’t reach Anthropic. Check your internet connection.');
  if (error instanceof Anthropic.APIError) return new AiError(`Anthropic answered with an error (${error.status ?? 'unknown'}). Try again.`);
  return new AiError(error instanceof Error ? error.message : String(error));
}

export function createAnthropicProvider(config: { apiKey: string; model: string }): AiProvider {
  const client = new Anthropic({ apiKey: config.apiKey, maxRetries: 3 });

  async function structured<S extends z.ZodType>(
    schema: S,
    content: Content,
    options: { effort: Effort; maxTokens?: number; check?: OutputCheck<z.infer<S>> },
  ): Promise<z.infer<S>> {
    const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: 'user', content }];
    let problem = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      let message: Anthropic.Beta.Messages.BetaMessage;
      try {
        const stream = client.beta.messages.stream({
          model: config.model,
          max_tokens: options.maxTokens ?? 64_000,
          system: SYSTEM,
          messages,
          output_config: { format: zodOutputFormat(schema), effort: options.effort },
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
        });
        message = await stream.finalMessage();
      } catch (error) {
        throw explain(error);
      }
      logger.debug({ usage: message.usage, stop: message.stop_reason }, 'Claude answered');
      if (message.stop_reason === 'refusal') {
        throw new AiError('Claude declined to process this part of the spec. Check the document, or edit the step by hand.');
      }
      const text = message.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
      if (message.stop_reason === 'max_tokens') {
        problem = 'The answer was cut off because it was too long. Be more concise: shorter texts, same coverage.';
      } else {
        try {
          const parsed = schema.safeParse(JSON.parse(text));
          if (parsed.success) {
            problem = options.check?.(parsed.data) ?? '';
            if (!problem) return parsed.data;
          } else {
            problem = parsed.error.issues.slice(0, 8).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
          }
        } catch {
          problem = 'The answer was not valid JSON.';
        }
      }
      messages.push({ role: 'assistant', content: message.content }, { role: 'user', content: `That answer can’t be used: ${problem} Answer again, in full.` });
    }
    throw new AiError(`Claude’s answer was invalid twice (${problem}). Try again.`);
  }

  return {
    name: 'anthropic',

    async extractRequirements(input) {
      const document: Anthropic.Beta.Messages.BetaRequestDocumentBlock = {
        type: 'document',
        title: input.spec.fileName,
        source: { type: 'base64', media_type: 'application/pdf', data: Buffer.from(input.spec.data).toString('base64') },
        // Extraction runs page range by page range on the same PDF: read it once.
        cache_control: { type: 'ephemeral', ttl: '1h' },
      };
      return structured(extractionSchema, [document, { type: 'text', text: extractPrompt(input) }], {
        effort: 'high',
        check: (value) => {
          const bad = value.requirements.filter((r) => r.sourcePages.some((p) => p < 1 || p > input.spec.pageCount));
          return bad.length ? `sourcePages must be between 1 and ${input.spec.pageCount} (wrong for ${bad.map((r) => r.title).slice(0, 3).join(', ')}).` : null;
        },
      });
    },

    async draftBacklog(input) {
      return structured(backlogDraftSchema, [{ type: 'text', text: backlogPrompt(input) }], {
        effort: 'high',
        check: (value) => checkDraft(value, input),
      });
    },

    async nameSprints(input) {
      return structured(sprintNamesSchema, [{ type: 'text', text: nameSprintsPrompt(input) }], { effort: 'low', maxTokens: 8_000 });
    },

    async estimate(input) {
      return structured(estimateSchema, [{ type: 'text', text: estimatePrompt(input) }], { effort: 'medium', maxTokens: 4_000 });
    },

    async sprintSummary(input) {
      return structured(sprintSummarySchema, [{ type: 'text', text: sprintSummaryPrompt(input) }], { effort: 'medium', maxTokens: 4_000 });
    },

    /** Test-plan spec §6.1: one epic, items chunked by 12; extra cases are clipped by the job, not refused. */
    async draftTestCases(input) {
      return structured(testCaseDraftSchema, [{ type: 'text', text: testCasesPrompt(input) }], {
        effort: 'medium',
        check: (value) => checkTestCases(value, input),
      });
    },

    /** Test-plan spec §6.1: probability and impact are never refused (the job clamps them to 1–4). */
    async draftRisks(input) {
      return structured(riskDraftSchema, [{ type: 'text', text: risksPrompt(input) }], {
        effort: 'high',
        check: (value) => checkRisks(value, input),
      });
    },
  };
}
