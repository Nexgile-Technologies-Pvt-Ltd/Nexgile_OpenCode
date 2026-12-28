/**
 * SYNC-2.2: the Recommended automation **Requirements and design in step** (SYNC-2, #740). When a spec's requirements,
 * bugfix or design document, or a feature document, has been edited and then left alone for the quiet minutes
 * (`document_edited`, 10 minutes), the project's agent follows the built-in skill `requirements-and-design-in-step`
 * (SYNC-2.1): it finds the design the edited document goes with and compares it with the requirements. A contradiction
 * becomes a difference that waits for a person (DFT-2, version 2); on a requirement with no design, and on an addition no
 * requirement asks for and the design gives no reason for, it comments. It never suggests a change nor comments on work
 * items, and a disagreement an open thread already raises is not commented again. Its kill switch is `specs.design_in_step`.
 *
 * The edit that starts a run is the document's own saved revision (`specs.document.changed`); the agent's comments
 * and the marks of its differences are threads beside the text and save no revision, so a run never starts another.
 */
import type { RecommendedAutomationEntry } from '../recommended.ts';

const INSTRUCTIONS = [
  'Check whether the requirements and the design of the document this run is about still agree, as the skill "Requirements and design in step" says. Where this automation differs from the skill, these instructions win: nobody answers questions while you work, so ask nothing.',
  '',
  '1. The edited document: what started this run names it (documentId). Read it with read_spec_document: its kind, and its spec when it belongs to one.',
  "2. The two sides: for a spec's requirements, bugfix or design document, compare the spec's requirements (requirements.md, or bugfix.md for a bugfix spec) with its design (design.md); list_spec_documents with the spec gives their ids. For a feature document, compare it with each design you find for it, as the skill says.",
  '3. When there is no design yet, no requirement yet, or the feature has no design you can find, comment nothing and say so in one sentence.',
  '4. Read the open threads of each design with list_document_comments first, and never comment again on a disagreement an open thread already raises, whoever started it.',
  '5. Report each contradiction once with report_difference, with the sentence of both documents: a person decides later which one is right.',
  '6. Leave one comment_on_document on the design for each other disagreement, quoting the requirement it concerns, at most 20 in one run. Never comment on the requirements, and never change a document.',
  '',
  'End with the summary the skill describes: each difference and each comment, the disagreements already raised that you did not repeat, and how many requirements you found in step.',
].join('\n');

export const REQUIREMENTS_AND_DESIGN_IN_STEP_ENTRY: RecommendedAutomationEntry = {
  id: 'requirements-and-design-in-step',
  version: 2,
  name: 'Requirements and design in step',
  description:
    "When a spec's requirements, bugfix or design, or a feature document, is edited and then left alone for 10 minutes, the agent compares the requirements with the design. Where the two contradict each other, a person is asked which one is right; where one of them says nothing, it comments on the design. It never edits either document, and never repeats a disagreement an open thread already raises.",
  skill: 'requirements-and-design-in-step',
  trigger: { type: 'document_edited', kinds: ['requirements', 'bugfix', 'design', 'feature'], quietMinutes: 10 },
  instructions: INSTRUCTIONS,
  tools: { report_difference: 'allow', comment_on_document: 'allow', suggest_spec_change: 'deny', add_comment: 'deny' },
  flag: 'specs.design_in_step',
};
