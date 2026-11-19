import 'server-only';
import { z } from 'zod';

/**
 * Every server environment variable, validated once at boot. Spec2Sprint is
 * single-user and local: Claude runs through the local Claude Code login by
 * default, no key needed.
 */
const optional = z
  .string()
  .optional()
  .transform((v) => (v && v.trim().length > 0 ? v : undefined));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1).default('file:./data/app.db'),
  /**
   * "claude-code" (default) = Claude Code with the developer's own login (Claude Pro or Max subscription).
   * "anthropic" = Claude through the API, with an API key. "fake" = deterministic offline output.
   */
  AI_PROVIDER: z.enum(['claude-code', 'anthropic', 'fake']).default('claude-code'),
  ANTHROPIC_API_KEY: optional,
  /** Optional: use this `claude` binary instead of the one bundled with the Agent SDK. */
  CLAUDE_CODE_PATH: optional,
  /** Where uploaded spec PDFs are kept (default ./data/specs). */
  SPECS_DIR: optional,
  LOG_LEVEL: optional,
  /** Optional: 64 hex characters to encrypt stored secrets (the Jira token). Default: a key created in data/.secret-key. */
  SECRET_KEY: optional.refine((v) => v === undefined || /^[0-9a-f]{64}$/i.test(v), 'SECRET_KEY must be 64 hex characters'),
});

export type Env = z.infer<typeof schema>;

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  throw new Error(`Invalid environment variables:\n${issues}`);
}

export const env: Env = parsed.data;

export const isProd = env.NODE_ENV === 'production';
