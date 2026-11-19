import 'server-only';
import pino from 'pino';

/**
 * Structured logger. Never log API keys or spec contents: pass ids instead.
 */
export const logger = pino({
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'production' ? 'info' : 'debug'),
  base: { app: 'spec2sprint' },
  redact: {
    paths: ['apiKey', '*.apiKey', 'anthropicApiKey', '*.anthropicApiKey', 'apiToken', '*.apiToken', 'authorization', '*.authorization', 'data', '*.data'],
    censor: '[redacted]',
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});
