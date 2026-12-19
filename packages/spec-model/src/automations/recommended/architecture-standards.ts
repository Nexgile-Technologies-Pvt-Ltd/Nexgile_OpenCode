/**
 * SYNC-5: the Recommended automation **Architecture standards** (#745). When a spec's design or a system design document
 * has been edited and then left alone for the quiet minutes (`document_edited`, 10 minutes), the project's agent
 * follows the built-in skill `review-design` (GRN-4), checking the edited design only against the rules of one
 * knowledge file, the team's standards, which the person picks when they add it (`knowledgeFile: 'required'`; the
 * run's first message names it). Each rule the design breaks is one comment on the passage that breaks it, labelled
 * Conflict and quoting the rule word for word; nothing else is reported, and nothing is changed. A violation an open
 * thread already raises is not commented again. Blocking an approval on a violation is not its job: approval policies
 * decide that (`docs/specs/approvals.md`). Its kill switch is `specs.architecture_standards`.
 *
 * The edit that starts a run is the document's own saved revision (`specs.document.changed`); the agent's comments are
 * threads beside the text and save no revision, so a run never starts another.
 */
import type { RecommendedAutomationEntry } from '../recommended.ts';

const INSTRUCTIONS = [
  "Review the design this run is about against the team's architecture standards, and only against them. Follow the skill \"Review design\" for how to read and how to comment, but where this automation differs from the skill, these instructions win: nobody answers questions while you work, so ask nothing.",
  '',
  '1. The standards: this message names the knowledge file that holds them. Read it whole with read_knowledge_file (call again with cursor while next is not null) and list its rules, each in its own words. When no file is named, or it is missing or cannot be read, comment nothing and say so in one sentence.',
  '2. The edited design: what started this run names it (documentId). Read it whole with read_spec_document, and its open threads with list_document_comments.',
  '3. A violation is a passage of the design that does what a rule of the standards forbids, or leaves out what a rule requires. Check every rule against every part of the design. Report nothing else: no ambiguity, gap or duplicate the skill would look for, no wording, and no rule the design keeps.',
  '4. For each violation, call comment_on_document on the design with the passage that breaks the rule, quoted exactly and as short as shows it. Start the body with "Conflict:", then quote the rule broken word for word in quotation marks, name the standards file, and say in one or two sentences what the passage does that the rule forbids and what would meet it. One comment for each passage that breaks a rule, at most 10: when one passage breaks two rules, quote both in its one comment (the platform keeps one open Conflict per passage). Never comment again on a violation an open thread already raises, and when comment_on_document answers existing: true, leave it.',
  '5. When the design breaks no rule, comment nothing and start your answer with "The design meets the architecture standards." Never change a document.',
  '',
  'End with one line for each comment: the rule, the passage and its thread. Then the rules the design keeps, and any violation already raised in an open thread that you did not repeat.',
].join('\n');

export const ARCHITECTURE_STANDARDS_ENTRY: RecommendedAutomationEntry = {
  id: 'architecture-standards',
  version: 1,
  name: 'Architecture standards',
  description:
    "When a spec's design or a system design document is edited and then left alone for 10 minutes, the agent checks it against the standards in a knowledge file you pick, and comments on each passage that breaks one of their rules, quoting the rule. It never edits a document.",
  skill: 'review-design',
  trigger: { type: 'document_edited', kinds: ['design', 'system_design'], quietMinutes: 10 },
  instructions: INSTRUCTIONS,
  tools: { comment_on_document: 'allow', suggest_spec_change: 'deny', add_comment: 'deny' },
  knowledgeFile: 'required',
  flag: 'specs.architecture_standards',
};
