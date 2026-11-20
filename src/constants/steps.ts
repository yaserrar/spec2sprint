import { Calendar2, ClipboardText, DocumentText, DocumentUpload, Layer, People, Repeat, Send2, TickSquare } from 'iconsax-react';
import type { ProjectDto } from '~/types';

export type StepKey = keyof ProjectDto['steps'];

/** The flow (spec §2), in order. Each step is a page under /projects/[id]/. */
export const STEPS: { key: StepKey; label: string; path: string; icon: typeof Layer; hint: string }[] = [
  { key: 'spec', label: 'Spec', path: 'spec', icon: DocumentUpload, hint: 'Upload the client’s PDF' },
  { key: 'requirements', label: 'Requirements', path: 'requirements', icon: ClipboardText, hint: 'Check what Claude found' },
  { key: 'backlog', label: 'Backlog', path: 'backlog', icon: Layer, hint: 'Epics, stories and tasks' },
  { key: 'team', label: 'Team', path: 'team', icon: People, hint: 'Roles, people and calendar' },
  { key: 'plan', label: 'Plan', path: 'plan', icon: Calendar2, hint: 'Sprints and the end date' },
  { key: 'coverage', label: 'Coverage', path: 'coverage', icon: TickSquare, hint: 'Every requirement planned' },
  { key: 'jira', label: 'Jira', path: 'jira', icon: Send2, hint: 'Push the backlog and sprints' },
  { key: 'reports', label: 'Reports', path: 'reports', icon: DocumentText, hint: 'A report for the client after each sprint' },
  { key: 'changes', label: 'Changes', path: 'changes', icon: Repeat, hint: 'Spec v2 and its impact' },
];

/** The first step that still needs the user. */
export function nextStep(project: ProjectDto) {
  return STEPS.find((s) => project.steps[s.key] === 'ready' || project.steps[s.key] === 'attention') ?? null;
}
