/**
 * SYNC-3: the Recommended automation **Check design references** (#743). When a spec's design or a system design
 * document has been edited and then left alone for the quiet minutes (`document_edited`, 10 minutes), the project's
 * agent follows the built-in skill `check-design-references`: it reads what changed since the document's newest
 * version that differs (`get_document_changes`) and the documents that depend on it (`list_backlinks`: links, `#`
 * mentions of its components, `depends_on`), and comments on each dependent passage the change affects. It may
 * comment; it never suggests a change nor comments on work items, comments on no other document, and a passage an open
 * thread already raises is not commented again. Its kill switch is `specs.design_references`.
 *
 * The edit that starts a run is the document's own saved revision (`specs.document.changed`); the agent's comments are
 * threads beside the text of other documents and save no revision, so a run never starts another.
 */
import type { RecommendedAutomationEntry } from '../recommended.ts';

const INSTRUCTIONS = [
  'Check whether the latest edits of the document this run is about affect the documents that depend on it, as the skill "Check design references" says. Where this automation differs from the skill, these instructions win: nobody answers questions while you work, so ask nothing.',
  '',
  '1. The edited document: what started this run names it (documentId). Call get_document_changes with it and no version: it compares the text now with its newest version that differs.',
  '2. When nothing changed, or no change could affect another document (wording, the owner, its own internal details), comment nothing and say so in one sentence.',
  '3. Call list_backlinks with it: only the documents it lists depend on it. When it lists none, comment nothing and say so in one sentence.',
  '4. Read each dependant with read_spec_document and find the passages that use what changed. Read its open threads with list_document_comments before you comment on it, and never comment again on a passage an open thread already raises for this change, whoever started it.',
  '5. Leave one comment_on_document on each affected passage of a dependant, naming the change before and after, at most 20 in one run. Never comment on the edited document itself or on a document that does not depend on it, and never change a document.',
  '',
  'End with the summary the skill describes: what changed, each comment, the dependants you found unaffected and the passages already raised that you did not repeat.',
].join('\n');

export const CHECK_DESIGN_REFERENCES_ENTRY: RecommendedAutomationEntry = {
  id: 'check-design-references',
  version: 1,
  name: 'Check design references',
  description:
    "When a spec's design or a system design document is edited and then left alone for 10 minutes, the agent reads what changed and the documents that depend on it, and comments on each of their passages the change affects. It never edits a document, and never repeats a passage an open thread already raises.",
  skill: 'check-design-references',
  trigger: { type: 'document_edited', kinds: ['design', 'system_design'], quietMinutes: 10 },
  instructions: INSTRUCTIONS,
  tools: { comment_on_document: 'allow', suggest_spec_change: 'deny', add_comment: 'deny' },
  flag: 'specs.design_references',
};
