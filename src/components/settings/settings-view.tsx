'use client';

import * as React from 'react';
import { InfoCircle, TickCircle } from 'iconsax-react';
import { toast } from 'sonner';
import { AppPage, PageHeader, SettingsSection } from '~/components/layout/app-page';
import { SecretInput } from '~/components/forms/secret-input';
import { Button } from '~/components/ui/button';
import { Field, FieldDescription, FieldLabel } from '~/components/ui/field';
import { Input } from '~/components/ui/input';
import { Skeleton } from '~/components/ui/skeleton';
import { useRecheckClaude, useSettings, useUpdateSettings } from '~/hooks/data';
import { Kbd } from '~/components/shared/kbd';
import { getErrorMessage } from '~/lib/api-errors';

/** The Anthropic key and model. Everything else lives in each project. */
export function SettingsView() {
  const settings = useSettings();
  const update = useUpdateSettings();
  const [key, setKey] = React.useState('');
  const [model, setModel] = React.useState<string | null>(null);
  const s = settings.data;

  return (
    <AppPage>
      <PageHeader
        eyebrow="Settings"
        title="Claude"
        description={s?.provider === 'anthropic' ? 'Spec2Sprint reads specs and drafts backlogs with Claude, through your Anthropic API key.' : 'Spec2Sprint reads specs and drafts backlogs with Claude, through the Claude Code login on this machine: your Claude subscription, no API key.'}
      />
      {!s ? (
        <Skeleton className="h-56 rounded-2xl" />
      ) : s.provider === 'claude-code' ? (
        <ClaudeCodeSettings />
      ) : s.provider === 'fake' ? (
        <SettingsSection title="Offline AI" description="AI_PROVIDER is set to “fake” in .env: every AI step gives deterministic offline output, at no cost. Remove it to use Claude.">
          <p className="flex gap-2 text-[13px] text-muted-foreground">
            <InfoCircle className="mt-0.5 size-4 shrink-0" />
            Good for demos and trying the flow. The offline reader picks up requirements written as “F-10 Title: text” under numbered headings.
          </p>
        </SettingsSection>
      ) : (
        <>
          <SettingsSection
            title="API key"
            description={s.keySource === 'env' ? 'Set in .env (ANTHROPIC_API_KEY): it wins over a key saved here.' : 'Saved in the local database (data/app.db), on this machine only.'}
            aside={s.ready ? <span className="inline-flex shrink-0 items-center gap-1 text-xs whitespace-nowrap text-success-muted"><TickCircle className="size-4" />Ready</span> : null}
          >
            {s.maskedKey ? <p className="font-mono text-[13px] text-muted-foreground">{s.maskedKey}</p> : null}
            {s.keySource !== 'env' ? (
              <form
                className="flex flex-col gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  update.mutate({ anthropicApiKey: key.trim() }, { onSuccess: () => (setKey(''), toast.success(key.trim() ? 'Key saved' : 'Key removed')), onError: (err) => toast.error(getErrorMessage(err)) });
                }}
              >
                <Field>
                  <FieldLabel htmlFor="api-key">{s.maskedKey ? 'Replace the key' : 'Anthropic API key'}</FieldLabel>
                  <SecretInput id="api-key" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-ant-…" autoComplete="off" />
                  <FieldDescription>Create one in the Anthropic Console. Specs are client data: they are sent to Anthropic only, never logged.</FieldDescription>
                </Field>
                <div className="flex gap-2">
                  <Button type="submit" loading={update.isPending} disabled={!key.trim()}>
                    Save key
                  </Button>
                  {s.keySource === 'settings' ? (
                    <Button type="button" variant="ghost" onClick={() => update.mutate({ anthropicApiKey: '' }, { onSuccess: () => toast.success('Key removed') })}>
                      Remove
                    </Button>
                  ) : null}
                </div>
              </form>
            ) : null}
          </SettingsSection>
          <SettingsSection title="Model" description={`Default: ${s.defaultModel}. Change it only if your account needs another one.`}>
            <form
              className="flex flex-col gap-3 sm:flex-row sm:items-end"
              onSubmit={(e) => {
                e.preventDefault();
                update.mutate({ model: (model ?? s.model).trim() || null }, { onSuccess: () => toast.success('Model saved'), onError: (err) => toast.error(getErrorMessage(err)) });
              }}
            >
              <Field className="flex-1">
                <FieldLabel htmlFor="model">Model id</FieldLabel>
                <Input id="model" className="font-mono text-[13px]" value={model ?? s.model} onChange={(e) => setModel(e.target.value)} spellCheck={false} />
              </Field>
              <Button type="submit" variant="outline" loading={update.isPending}>
                Save
              </Button>
            </form>
          </SettingsSection>
        </>
      )}
    </AppPage>
  );
}

function ClaudeCodeSettings() {
  const settings = useSettings();
  const recheck = useRecheckClaude();
  const update = useUpdateSettings();
  const [model, setModel] = React.useState<string | null>(null);
  const s = settings.data!;
  const c = s.claude;
  return (
    <>
      <SettingsSection
        title="Claude Code"
        description="Runs use your Claude Pro or Max plan through Claude Code, like in the terminal. Checking the login uses nothing from your plan."
        aside={c?.ok ? <span className="inline-flex shrink-0 items-center gap-1 text-xs whitespace-nowrap text-success-muted"><TickCircle className="size-4" />Signed in</span> : null}
      >
        {c?.ok ? (
          <dl className="grid gap-x-6 gap-y-2 text-[13px] sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">Account</dt>
            <dd className="text-foreground">{c.email ?? 'Signed in'}</dd>
            <dt className="text-muted-foreground">Plan</dt>
            <dd className="text-foreground">{c.subscriptionType ? (/^claude/i.test(c.subscriptionType) ? c.subscriptionType : `Claude ${c.subscriptionType.charAt(0).toUpperCase()}${c.subscriptionType.slice(1)}`) : 'Claude subscription'}{c.usingSubscription ? '' : ' (through an API key)'}</dd>
            {c.claudeCodeVersion ? (
              <>
                <dt className="text-muted-foreground">Claude Code</dt>
                <dd className="font-mono text-foreground">{c.claudeCodeVersion}</dd>
              </>
            ) : null}
          </dl>
        ) : (
          <div className="flex flex-col gap-2 text-[13px] text-muted-foreground">
            <p className="text-warning-muted">{c?.error ?? 'Claude Code is not signed in.'}</p>
            <p>
              In a terminal: run <Kbd>claude</Kbd>, type <Kbd>/login</Kbd> and sign in with the account that has your plan. Then check again.
            </p>
          </div>
        )}
        <div>
          <Button variant="outline" size="sm" loading={recheck.isPending} onClick={() => recheck.mutate(undefined, { onSuccess: (d) => (d.claude?.ok ? toast.success('Claude Code is ready') : toast.error('Still not signed in')) })}>
            Check again
          </Button>
        </div>
      </SettingsSection>
      <SettingsSection title="Model" description="Leave it empty to use Claude Code’s default model, or name one (for example opus or sonnet).">
        <form
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            update.mutate({ model: (model ?? s.model).trim() || null }, { onSuccess: () => toast.success('Model saved'), onError: (err) => toast.error(getErrorMessage(err)) });
          }}
        >
          <Field className="flex-1">
            <FieldLabel htmlFor="model">Model</FieldLabel>
            <Input id="model" className="font-mono text-[13px]" value={model ?? s.model} onChange={(e) => setModel(e.target.value)} placeholder="Claude Code’s default" spellCheck={false} />
          </Field>
          <Button type="submit" variant="outline" loading={update.isPending}>
            Save
          </Button>
        </form>
      </SettingsSection>
    </>
  );
}
