import 'server-only';
import { HttpError } from '~/server/http/errors';
import { logger } from '~/server/config/logger';

/**
 * A thin Jira Cloud client (spec §7): REST v3 for issues, the Agile API for
 * boards and sprints. Basic auth with the account email and an API token.
 * Retries 429 (honouring Retry-After) and 5xx with backoff.
 */
export type JiraCredentials = { siteUrl: string; email: string; apiToken: string };

/** A Jira failure the user should read: shown as is in the UI and the push results. */
export class JiraError extends HttpError {
  constructor(
    message: string,
    public readonly jiraStatus: number,
  ) {
    super(502, message, 'JIRA_ERROR');
    this.name = 'JiraError';
  }
}

const MAX_TRIES = 4;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** `https://acme.atlassian.net/` → `https://acme.atlassian.net`. Plain http only for a local test server. */
export function normalizeSite(value: string): string {
  const url = new URL(value.trim().includes('://') ? value.trim() : `https://${value.trim()}`);
  const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw new HttpError(400, 'The Jira site must start with https://', 'VALIDATION_ERROR', { field: 'siteUrl' });
  return `${url.protocol}//${url.host}`;
}

type ErrorBody = { errorMessages?: string[]; errors?: Record<string, string>; message?: string };
const messagesOf = (b: ErrorBody) => [...(b.errorMessages ?? []), ...Object.entries(b.errors ?? {}).map(([field, msg]) => `${field}: ${msg}`)];

/**
 * Jira's error body ({ errorMessages, errors }) in one sentence. A bulk create
 * where every issue failed answers 400 with `errors` as a list of element
 * errors instead: their messages, each once.
 */
export function jiraMessage(body: unknown, status: number): string {
  if (status === 401) return 'Jira refused the email and API token. Check the email is the token’s account, or create a new token.';
  const raw = (body ?? {}) as { errors?: unknown };
  const bulk = Array.isArray(raw.errors) ? (raw.errors as { elementErrors?: ErrorBody }[]) : null;
  const b: ErrorBody = bulk ? {} : (raw as ErrorBody);
  const parts = bulk ? [...new Set(bulk.flatMap((e) => messagesOf(e.elementErrors ?? {})))] : messagesOf(b);
  if (parts.length) return parts.join(' · ');
  if (b.message) return b.message;
  if (status === 403) return 'This Jira account doesn’t have permission for that.';
  if (status === 404) return 'Jira couldn’t find it (wrong site, project or board?).';
  return `Jira answered ${status}.`;
}

export function createJiraClient(creds: JiraCredentials) {
  const base = normalizeSite(creds.siteUrl);
  const auth = `Basic ${Buffer.from(`${creds.email}:${creds.apiToken}`).toString('base64')}`;

  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      let res: Response;
      try {
        res = await fetch(`${base}${path}`, {
          method,
          headers: { authorization: auth, accept: 'application/json', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(30_000),
        });
      } catch (error) {
        if (attempt < MAX_TRIES) {
          await sleep(500 * 2 ** attempt);
          continue;
        }
        throw new JiraError(`Couldn’t reach ${new URL(base).host}: ${error instanceof Error ? error.message : 'network error'}.`, 0);
      }
      if ((res.status === 429 || res.status >= 500) && attempt < MAX_TRIES) {
        const retryAfter = Number(res.headers.get('retry-after'));
        const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 30) * 1000 : 500 * 2 ** attempt;
        logger.warn({ status: res.status, path, attempt, wait }, 'Jira asked to slow down, retrying');
        await sleep(wait);
        continue;
      }
      const text = await res.text();
      const json = text ? safeJson(text) : null;
      if (!res.ok) throw new JiraError(jiraMessage(json, res.status), res.status);
      return json as T;
    }
  }

  return {
    get: <T>(path: string) => request<T>('GET', path),
    post: <T>(path: string, body: unknown) => request<T>('POST', path, body),
    put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  };
}

export type JiraClient = ReturnType<typeof createJiraClient>;

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return { message: text.slice(0, 300) };
  }
}
