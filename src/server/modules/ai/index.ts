import 'server-only';
import { env } from '~/server/config/env';
import { prisma } from '~/server/config/prisma';
import { createAnthropicProvider, DEFAULT_MODEL } from './anthropic.provider';
import { claudeStatus } from './claude-code.client';
import { createClaudeCodeProvider } from './claude-code.provider';
import { fakeProvider } from './fake.provider';
import { AiError, type AiProvider } from './types';

export { AiError } from './types';
export { DEFAULT_MODEL } from './anthropic.provider';
export { claudeStatus } from './claude-code.client';

/**
 * Which Claude runs the AI steps (AI_PROVIDER): the local Claude Code login
 * by default, an API key, or the offline fake.
 */
export async function aiStatus() {
  if (env.AI_PROVIDER === 'fake') return { provider: 'fake' as const, ready: true, keySource: null, claude: null };
  if (env.AI_PROVIDER === 'claude-code') {
    const claude = await claudeStatus();
    return { provider: 'claude-code' as const, ready: claude.ok, keySource: null, claude };
  }
  const settings = await prisma.settings.findUnique({ where: { id: 1 } });
  const keySource = env.ANTHROPIC_API_KEY ? ('env' as const) : settings?.anthropicApiKey ? ('settings' as const) : null;
  return { provider: 'anthropic' as const, ready: Boolean(keySource), keySource, claude: null };
}

export async function getAi(): Promise<AiProvider> {
  if (env.AI_PROVIDER === 'fake') return fakeProvider;
  const settings = await prisma.settings.findUnique({ where: { id: 1 } });
  if (env.AI_PROVIDER === 'claude-code') {
    const status = await claudeStatus();
    if (!status.ok) throw new AiError(status.error ?? 'Claude Code is not signed in. Run `claude`, then /login, in a terminal.');
    return createClaudeCodeProvider({ model: settings?.model ?? null });
  }
  const apiKey = env.ANTHROPIC_API_KEY ?? settings?.anthropicApiKey;
  if (!apiKey) throw new AiError('Add your Anthropic API key in Settings first.');
  return createAnthropicProvider({ apiKey, model: settings?.model ?? DEFAULT_MODEL });
}
