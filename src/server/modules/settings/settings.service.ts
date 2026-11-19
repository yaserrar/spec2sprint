import 'server-only';
import { prisma } from '~/server/config/prisma';
import { env } from '~/server/config/env';
import { aiStatus, claudeStatus, DEFAULT_MODEL } from '~/server/modules/ai';
import type { SettingsInput } from '~/schemas/project';
import type { SettingsDto } from '~/types';

const mask = (key: string) => (key.length > 12 ? `${key.slice(0, 7)}…${key.slice(-4)}` : '••••');

export const settingsService = {
  async get(): Promise<SettingsDto> {
    const [row, status] = await Promise.all([prisma.settings.findUnique({ where: { id: 1 } }), aiStatus()]);
    const key = env.ANTHROPIC_API_KEY ?? row?.anthropicApiKey ?? null;
    const claudeCode = status.provider === 'claude-code';
    return {
      provider: status.provider,
      claude: status.claude,
      ready: status.ready,
      keySource: status.keySource,
      maskedKey: key ? mask(key) : null,
      model: row?.model ?? (claudeCode ? '' : DEFAULT_MODEL),
      defaultModel: claudeCode ? 'Claude Code’s default' : DEFAULT_MODEL,
    };
  },

  /** Check the Claude Code login again (after /login in a terminal). */
  async recheck() {
    await claudeStatus({ refresh: true });
    return this.get();
  },

  async update(input: SettingsInput) {
    const data: { anthropicApiKey?: string | null; model?: string | null } = {};
    if (input.anthropicApiKey !== undefined) data.anthropicApiKey = input.anthropicApiKey || null;
    if (input.model !== undefined) data.model = input.model && input.model !== DEFAULT_MODEL ? input.model : null;
    // Claude Code: an empty model means its own default.
    await prisma.settings.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
    return this.get();
  },
};
