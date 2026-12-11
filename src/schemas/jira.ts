import { z } from 'zod';

export const jiraCredentialsBody = z.object({
  siteUrl: z.string().trim().min(1, 'Your Jira site, like https://acme.atlassian.net').max(200),
  email: z.string().trim().email('The email of your Atlassian account').max(200),
  /** Empty = keep the saved token. */
  apiToken: z.string().trim().max(500),
});
export type JiraCredentialsInput = z.input<typeof jiraCredentialsBody>;

export const jiraTargetBody = z.object({
  projectKey: z.string().trim().min(1, 'Choose a Jira project').max(20),
  boardId: z.number().int().positive('Choose a board'),
});
export type JiraTargetInput = z.input<typeof jiraTargetBody>;

export const jiraBoardsQuery = z.object({ projectKey: z.string().trim().min(1).max(20) });

export const jiraPushBody = z.object({
  dryRun: z.boolean(),
  /** Push even though some requirements are not covered (left out on purpose). */
  confirmUncovered: z.boolean().default(false),
  /** Retry only these ("ITEM:<id>", "EPIC:<id>", "SPRINT:<index>"). Empty = everything that changed. */
  only: z.array(z.string().max(80)).max(500).default([]),
});
export type JiraPushInput = z.input<typeof jiraPushBody>;

/** Options of the push (test-plan spec §7.1). */
export const jiraOptionsBody = z.object({
  /** Add the "Test cases" section (reviewed cases) to item descriptions. */
  pushTestCases: z.boolean(),
});
export type JiraOptionsInput = z.input<typeof jiraOptionsBody>;
