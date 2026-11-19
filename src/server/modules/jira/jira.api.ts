import 'server-only';
import type { JiraClient } from './jira.client';

/**
 * The Jira calls Spec2Sprint makes, typed after Atlassian's OpenAPI specs
 * (platform v3 and Agile 1.0). Response shapes keep only what is used.
 */
export type JiraUser = { accountId: string; displayName: string; emailAddress?: string };
export type JiraProject = { id: string; key: string; name: string; style?: string };
export type JiraBoard = { id: number; name: string; type: string };
export type JiraIssueType = { id: string; name: string; hierarchyLevel?: number; subtask?: boolean };
export type JiraCreateField = { fieldId: string; key?: string; name: string; required?: boolean; hasDefaultValue?: boolean; schema?: { type?: string; custom?: string } };
export type JiraSprint = { id: number; name: string; state: string };
export type BulkResult = {
  issues: { id: string; key: string }[];
  errors: { status?: number; failedElementNumber: number; elementErrors?: { errorMessages?: string[]; errors?: Record<string, string> } }[];
};

const q = encodeURIComponent;

export function jiraApi(client: JiraClient) {
  return {
    myself: () => client.get<JiraUser>('/rest/api/3/myself'),

    async projects(): Promise<JiraProject[]> {
      const all: JiraProject[] = [];
      for (let startAt = 0; startAt < 1000; startAt += 50) {
        const page = await client.get<{ values: JiraProject[]; isLast?: boolean }>(`/rest/api/3/project/search?maxResults=50&startAt=${startAt}&orderBy=name`);
        all.push(...page.values);
        if (page.isLast !== false || !page.values.length) break;
      }
      return all;
    },

    async boards(projectKey: string): Promise<JiraBoard[]> {
      const page = await client.get<{ values: JiraBoard[] }>(`/rest/agile/1.0/board?projectKeyOrId=${q(projectKey)}&maxResults=50`);
      return page.values;
    },

    /** The project's issue types with their hierarchy level (1 = epic, 0 = standard, -1 = subtask). */
    async issueTypes(projectKey: string): Promise<JiraIssueType[]> {
      const page = await client.get<{ issueTypes?: JiraIssueType[]; createMetaIssueType?: JiraIssueType[] }>(`/rest/api/3/issue/createmeta/${q(projectKey)}/issuetypes?maxResults=50`);
      return page.issueTypes ?? page.createMetaIssueType ?? [];
    },

    /** The fields on the create screen of an issue type. */
    async createFields(projectKey: string, issueTypeId: string): Promise<JiraCreateField[]> {
      const page = await client.get<{ fields?: JiraCreateField[]; results?: JiraCreateField[] }>(`/rest/api/3/issue/createmeta/${q(projectKey)}/issuetypes/${q(issueTypeId)}?maxResults=200`);
      return page.fields ?? page.results ?? [];
    },

    /** Up to 50 issues per call. */
    bulkCreate: (issueUpdates: { fields: Record<string, unknown> }[]) => client.post<BulkResult>('/rest/api/3/issue/bulk', { issueUpdates }),

    updateIssue: (key: string, fields: Record<string, unknown>) => client.put<null>(`/rest/api/3/issue/${q(key)}`, { fields }),

    /** Keys of the issues matching a JQL query (the new /search/jql endpoint, paged by token). */
    async searchKeys(jql: string): Promise<Set<string>> {
      const keys = new Set<string>();
      let nextPageToken: string | undefined;
      for (let page = 0; page < 100; page++) {
        const res = await client.post<{ issues: { key: string }[]; nextPageToken?: string; isLast?: boolean }>('/rest/api/3/search/jql', {
          jql,
          fields: ['summary'],
          maxResults: 100,
          ...(nextPageToken ? { nextPageToken } : {}),
        });
        for (const i of res.issues) keys.add(i.key);
        nextPageToken = res.nextPageToken;
        if (!nextPageToken || res.isLast) break;
      }
      return keys;
    },

    async boardSprints(boardId: number): Promise<JiraSprint[]> {
      const all: JiraSprint[] = [];
      for (let startAt = 0; startAt < 2000; startAt += 50) {
        const page = await client.get<{ values: JiraSprint[]; isLast?: boolean }>(`/rest/agile/1.0/board/${boardId}/sprint?maxResults=50&startAt=${startAt}`);
        all.push(...page.values);
        if (page.isLast !== false || !page.values.length) break;
      }
      return all;
    },

    /**
     * Whether a board takes sprints. Scrum boards do; team-managed projects report
     * their board as "simple" whether sprints are on or not, and Jira refuses the
     * sprint list of a board without them: so ask.
     */
    async supportsSprints(board: JiraBoard): Promise<boolean> {
      if (board.type === 'scrum') return true;
      if (board.type === 'kanban') return false;
      try {
        await client.get(`/rest/agile/1.0/board/${board.id}/sprint?maxResults=1`);
        return true;
      } catch {
        return false;
      }
    },

    createSprint: (body: { name: string; goal: string; startDate: string; endDate: string; originBoardId: number }) => client.post<JiraSprint>('/rest/agile/1.0/sprint', body),

    /** Partial update: only the fields sent change (closed sprints keep their dates). */
    updateSprint: (id: string, body: { name: string; goal: string; startDate: string; endDate: string }) => client.post<JiraSprint>(`/rest/agile/1.0/sprint/${q(id)}`, body),

    /** Up to 50 issues per call; only into future or active sprints. */
    moveToSprint: (id: string, issueKeys: string[]) => client.post<null>(`/rest/agile/1.0/sprint/${q(id)}/issue`, { issues: issueKeys }),
  };
}

export type JiraApi = ReturnType<typeof jiraApi>;

/** Epic = hierarchy level 1; story and task by name (English or French sites), else any standard type. */
export function pickIssueTypes(types: JiraIssueType[]) {
  const standard = types.filter((t) => !t.subtask && (t.hierarchyLevel ?? 0) === 0);
  const named = (re: RegExp) => standard.find((t) => re.test(t.name));
  const epic = types.find((t) => t.hierarchyLevel === 1) ?? types.find((t) => /^(epic|épopée)$/i.test(t.name)) ?? null;
  const story = named(/^(story|récit|histoire)$/i) ?? null;
  const task = named(/^(task|tâche)$/i) ?? null;
  return { epic, story: story ?? task ?? standard[0] ?? null, task: task ?? story ?? standard[0] ?? null };
}

/** The story points field on a create screen: "Story point estimate" (team-managed) or "Story Points" (company-managed). */
export function pickStoryPointsField(fields: JiraCreateField[]): JiraCreateField | null {
  return (
    fields.find((f) => f.schema?.custom === 'com.pyxis.greenhopper.jira:jsw-story-points') ??
    fields.find((f) => /^story points?( estimate)?$/i.test(f.name) || /^story point estimate$/i.test(f.name)) ??
    null
  );
}
