/**
 * SYNC-1.2: the Recommended automation **Detect code drift** (SYNC-1, #737). On every push to the repository's default
 * branch that changes a file a document's code links point at (`linkedFilesOnly`: any other push ends skipped
 * `no_linked_documents` with no model turn), the project's agent follows the built-in skill `detect-code-drift`: it
 * reads the push and the documents that link the changed files, and comments on each passage the code now contradicts
 * (technical words on design documents, product words on feature documents). It may comment; it never suggests a
 * change (fixing the design is SYNC-4's) nor comments on work items. When it is added, a first run (after the person
 * confirmed its estimated cost) checks every design document with code links against the code as it is. RPO-13: a month's
 * typical cost counts 20 pushes that change a linked file (about one a working day), each read with two documents.
 */
import type { RecommendedAutomationEntry } from '../recommended.ts';

export const DETECT_CODE_DRIFT_ENTRY: RecommendedAutomationEntry = {
  id: 'detect-code-drift',
  version: 1,
  name: 'Detect code drift',
  description:
    'On each push to the default branch that changes a file your documents link, the agent compares the change with those documents and comments on every passage the code now contradicts. When you add it, a first run checks every design document with code links.',
  skill: 'detect-code-drift',
  trigger: { type: 'code_push', branches: [], linkedFilesOnly: true },
  instructions: [
    'Check whether the code this run is about still matches the project\'s documents, as the skill "Detect code drift" says.',
    'For a push: read it with get_push_changes, find the documents whose code links point at the changed files with list_linked_documents, and read them.',
    'For the first run: check every design document with code links against the code as it is now.',
    'Leave one comment on each passage the code now contradicts, and change no document.',
    'End with the summary the skill describes, saying how many documents you checked.',
  ].join('\n'),
  tools: { comment_on_document: 'allow', suggest_spec_change: 'deny', add_comment: 'deny' },
  firstRun: { scope: 'design_documents_with_code_links', usdPerDocument: 0.05, typicalMonth: { runs: 20, documentsPerRun: 2 } },
  flag: 'specs.code_drift',
};
