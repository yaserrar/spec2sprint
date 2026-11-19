import type { DraftItem } from '~/lib/ai-schemas';

/**
 * The standard work most projects need (spec §3.2), added to every generated
 * backlog as "template" items the user can remove. Roles fall back to the
 * team's first role when the preferred one isn't on the project.
 */
const TEMPLATE: { title: string; role: string[]; points: number; description: string; criteria: string[]; dependsOn: string[]; priority: DraftItem['priority'] }[] = [
  {
    title: 'Project setup and repositories',
    role: ['backend', 'devops', 'frontend'],
    points: 3,
    priority: 'MUST',
    description: 'Repositories, branching rules, code conventions and the skeleton of each app.',
    criteria: ['Every app builds from a clean clone', 'Conventions are written down in the repository'],
    dependsOn: [],
  },
  {
    title: 'Environments (development, staging, production)',
    role: ['devops', 'backend'],
    points: 3,
    priority: 'MUST',
    description: 'Hosting, databases, secrets and domains for each environment.',
    criteria: ['Staging and production are reachable', 'Secrets are not stored in the repositories'],
    dependsOn: ['Project setup and repositories'],
  },
  {
    title: 'Continuous integration and deployment',
    role: ['devops', 'backend'],
    points: 3,
    priority: 'MUST',
    description: 'Lint, tests and builds on every change; one-click deployment to staging.',
    criteria: ['Every pull request runs the checks', 'A merge to the main branch deploys to staging'],
    dependsOn: ['Project setup and repositories'],
  },
  {
    title: 'Design system and UI kit',
    // A project with a mobile role is usually a mobile app first.
    role: ['mobile', 'frontend', 'design'],
    points: 5,
    priority: 'SHOULD',
    description: 'Colours, typography and the shared components every screen uses.',
    criteria: ['Shared components are documented', 'Screens use only shared tokens'],
    dependsOn: ['Project setup and repositories'],
  },
  {
    title: 'QA strategy and test plan',
    role: ['qa'],
    points: 3,
    priority: 'SHOULD',
    description: 'What is tested how: unit, end-to-end and manual tests, devices and browsers.',
    criteria: ['The test plan covers every module', 'Bugs have a severity scale'],
    dependsOn: [],
  },
  {
    title: 'Release preparation',
    role: ['qa', 'devops', 'backend'],
    points: 3,
    priority: 'MUST',
    description: 'Go-live checklist, store listings when there is an app, monitoring and backups.',
    criteria: ['The go-live checklist is complete', 'Monitoring alerts reach the team'],
    dependsOn: ['Environments (development, staging, production)'],
  },
];

export function foundationItems(roles: string[]): DraftItem[] {
  const pick = (preferred: string[]) => preferred.find((p) => roles.includes(p)) ?? roles.find((r) => preferred.some((p) => r.includes(p))) ?? roles[0]!;
  return TEMPLATE.map((t) => ({
    type: 'TASK',
    title: t.title,
    description: t.description,
    acceptanceCriteria: t.criteria,
    points: t.points,
    pointsRationale: 'Standard estimate for this kind of work.',
    role: pick(t.role),
    priority: t.priority,
    covers: [],
    dependsOn: t.dependsOn,
  }));
}
