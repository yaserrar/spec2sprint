/**
 * Atlassian Document Format (spec §7): Jira Cloud's v3 API takes rich text
 * as an ADF document, not plain text or Markdown.
 */
export type AdfNode = { type: string; text?: string; attrs?: Record<string, unknown>; content?: AdfNode[]; marks?: { type: string }[] };
export type AdfDoc = { type: 'doc'; version: 1; content: AdfNode[] };

const text = (value: string, marks?: { type: string }[]): AdfNode => ({ type: 'text', text: value, ...(marks ? { marks } : {}) });
const paragraph = (...content: AdfNode[]): AdfNode => ({ type: 'paragraph', content });

/** Paragraphs from blank-line separated text (ADF text nodes can't be empty). */
function paragraphs(value: string): AdfNode[] {
  return value
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s*\n\s*/g, ' ').trim())
    .filter(Boolean)
    .map((p) => paragraph(text(p)));
}

/** An item's description, its acceptance criteria as a list, and the requirements it covers. */
export function itemDescription(input: { description: string; acceptanceCriteria: string[]; requirementCodes: string[] }): AdfDoc {
  const content: AdfNode[] = [...paragraphs(input.description)];
  const criteria = input.acceptanceCriteria.map((c) => c.trim()).filter(Boolean);
  if (criteria.length) {
    content.push({ type: 'heading', attrs: { level: 3 }, content: [text('Acceptance criteria')] });
    content.push({ type: 'bulletList', content: criteria.map((c) => ({ type: 'listItem', content: [paragraph(text(c))] })) });
  }
  if (input.requirementCodes.length) {
    content.push(paragraph(text('Requirements: ', [{ type: 'strong' }]), text(input.requirementCodes.join(', '))));
  }
  return { type: 'doc', version: 1, content };
}

/** Plain text as an ADF document (epics). */
export function plainDescription(value: string): AdfDoc {
  return { type: 'doc', version: 1, content: paragraphs(value) };
}
