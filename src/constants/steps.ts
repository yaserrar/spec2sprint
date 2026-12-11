import { Calendar2, ClipboardText, ClipboardTick, Danger, DocumentText, DocumentUpload, Layer, People, Repeat, Send2, TickSquare } from 'iconsax-react';
import type { ProjectDto } from '~/types';

export type StepKey = keyof ProjectDto['steps'];

export type Step = {
  key: StepKey;
  label: string;
  path: string;
  icon: typeof Layer;
  hint: string;
  /** Shown with its state, but "what's next" never sends the user there (test-plan spec §3.9). */
  optional?: boolean;
};

/** The flow (spec §2, test-plan spec §2), in order. Each step is a page under /projects/[id]/. */
export const STEPS: Step[] = [
  { key: 'spec', label: 'Spec', path: 'spec', icon: DocumentUpload, hint: 'Upload the client’s PDF' },
  { key: 'requirements', label: 'Requirements', path: 'requirements', icon: ClipboardText, hint: 'Check what Claude found' },
  { key: 'backlog', label: 'Backlog', path: 'backlog', icon: Layer, hint: 'Epics, stories and tasks' },
  { key: 'tests', label: 'Test plan', path: 'tests', icon: ClipboardTick, hint: 'Test cases for each acceptance criterion', optional: true },
  { key: 'team', label: 'Team', path: 'team', icon: People, hint: 'Roles, people and calendar' },
  { key: 'plan', label: 'Plan', path: 'plan', icon: Calendar2, hint: 'Sprints and the end date' },
  { key: 'coverage', label: 'Coverage', path: 'coverage', icon: TickSquare, hint: 'Every requirement planned' },
  { key: 'risks', label: 'Risk map', path: 'risks', icon: Danger, hint: 'What could go wrong, and who acts', optional: true },
  { key: 'jira', label: 'Jira', path: 'jira', icon: Send2, hint: 'Push the backlog and sprints' },
  { key: 'reports', label: 'Reports', path: 'reports', icon: DocumentText, hint: 'A report for the client after each sprint' },
  { key: 'changes', label: 'Changes', path: 'changes', icon: Repeat, hint: 'Spec v2 and its impact' },
];

/** "Step 4 · Test plan": numbered from STEPS, so inserting a step renumbers every page. */
export function stepLabel(key: StepKey) {
  const index = STEPS.findIndex((s) => s.key === key);
  return `Step ${index + 1} · ${STEPS[index]!.label}`;
}

/** The first required step that still needs the user; optional steps are skipped. */
export function nextStep(project: ProjectDto) {
  return STEPS.find((s) => !s.optional && (project.steps[s.key] === 'ready' || project.steps[s.key] === 'attention')) ?? null;
}
