/**
 * SYNC-1.2: the Recommended automation **Detect code drift** (SYNC-1, #737). On every push to the repository's default
 * branch that changes a file a document's code links point at (`linkedFilesOnly`: any other push ends skipped
 * `no_linked_documents` with no model turn), the project's agent follows the built-in skill `detect-code-drift`: it
 * reads the push and the documents that link the changed files, and reports each difference between them (DFT-2,
 * version 2), which waits for a person who says which side is right. It comments only where a difference cannot be
 * written down: on a release branch, or while differences are switched off. It never suggests a
 * change (fixing the design is SYNC-4's) nor comments on work items. When it is added, a first run (after the person
 * confirmed its estimated cost) checks every design document with code links against the code as it is. RPO-13: a month's
 * typical cost counts 20 pushes that change a linked file (about one a working day), each read with two documents.
 */
import type { RecommendedAutomationEntry } from '../recommended.ts';

export const DETECT_CODE_DRIFT_ENTRY: RecommendedAutomationEntry = {
  id: 'detect-code-drift',
  version: 2,
  name: 'Detect code drift',
  description:
    'On each push to the default branch that changes a file your documents link, the agent compares the change with those documents and writes down every place where the two now say different things. Each one waits for a person, who says which side is right. It works together with the check of pull requests in the project\'s settings: that one looks before the code is merged, this one after it, and nothing is asked twice. When you add it, a first run checks every design document with code links.',
  skill: 'detect-code-drift',
  trigger: { type: 'code_push', branches: [], linkedFilesOnly: true },
  instructions: [
    'Check whether the code this run is about still matches the project\'s documents, as the skill "Detect code drift" says.',
    'For a push: read it with get_push_changes, find the documents whose code links point at the changed files with list_linked_documents, and read them.',
    'For the first run: check every design document with code links against the code as it is now.',
    'Report each difference with report_difference as soon as you have found it, and change no document: a person decides later which side is right. Comment only where the skill says that you cannot report.',
    'End with the summary the skill describes, saying how many documents you checked.',
  ].join('\n'),
  tools: { report_difference: 'allow', comment_on_document: 'allow', suggest_spec_change: 'deny', add_comment: 'deny' },
  firstRun: { scope: 'design_documents_with_code_links', usdPerDocument: 0.05, typicalMonth: { runs: 20, documentsPerRun: 2 } },
  flag: 'specs.code_drift',
};
