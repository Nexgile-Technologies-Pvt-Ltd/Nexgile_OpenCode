/**
 * KB-5: **Release notes each Friday**, a Recommended automation (AUTO-2) that runs the built-in skill Release notes
 * (KB-4) every Friday and suggests the week's notes at the end of the project's knowledge note "Release notes".
 *
 * An automation cannot propose a new note (AUTO-1: the chat's proposal tools wait for a person reading the chat), so it
 * adds to the running note the team keeps, as one suggestion a person accepts (`suggest_spec_change` with `at: end`,
 * set to Allow: a suggestion is itself what a person reviews). The range is the seven whole days before the run, so one
 * run a week covers every day once whatever time it runs, and a suggestion nobody accepted yet (which the agent cannot
 * see) is never covered again by the next run. Its kill switch, with Weekly decision log's, is
 * `specs.knowledge_automations`.
 */
import type { RecommendedAutomationEntry } from '../recommended.ts';

const INSTRUCTIONS = [
  'Write the release notes of the last seven days and suggest them at the end of this project\'s knowledge note "Release notes". Follow the skill Release notes for what goes in the notes and how each line reads. Where this automation differs from the skill, these instructions win: nobody answers questions while you work, so ask nothing; and an automation cannot propose a new note, so you add to the note the team keeps.',
  '',
  '1. The range: the seven days before today, from the day 7 days before today to yesterday, both included (when today is 2026-12-18, from 2026-12-11 to 2026-12-17). Today is the date your prompt gives. The next run starts where this one ends, so no day is covered twice.',
  '2. The note: call search_knowledge in this project with "Release notes" and take the project\'s own note named Release notes (not an organisation\'s file, and not a note of one range such as "Release notes 2026-12-01 to 2026-12-14"). read_knowledge_file gives its documentId; read its text as it is now with read_spec_document. When it already has a section for this range (a heading "## <from> to <to>" with these two days), suggest nothing and say so.',
  '3. The items: call list_done_work_items with the project, and `from` and `to` as the two days; read on with `cursor` while `nextCursor` is not null. When you do not have list_done_work_items, use the skill\'s fallback and say so in the section.',
  '4. The section: the heading "## <from> to <to>", one sentence with the number of items done, then the groups "### New", "### Fixed" and "### Other changes" (leave out a group with no item), one line for each item as the skill says, with its key and its pull requests ("no pull request" when it has none, and the state of one that is not merged). Every item the tool listed is in it, and nothing else. When no item was done in the range, suggest nothing and say so.',
  '5. Suggest it: call suggest_spec_change on the note\'s document with `kind: insert`, `at: end`, no quote, the section as `text`, and the note "Release notes from <from> to <to>". A text holds at most 20,000 characters: a longer section goes in several calls, each of whole lines, in order. The team accepts or rejects it in the note.',
  '6. When the project has no note named Release notes, its documentId is null, or the suggestion is refused (for example because the note is full), suggest nothing else: put the section in your answer and say what the team should do: make a note named Release notes on the Knowledge page, open the note once, or rename the full note and make a new one.',
  '',
  'End with the range, the number of items in each group, the items with no pull request and the pull requests that are not merged.',
].join('\n');

export const RELEASE_NOTES_EACH_FRIDAY: RecommendedAutomationEntry = {
  id: 'release-notes-each-friday',
  version: 1,
  name: 'Release notes each Friday',
  description:
    'Every Friday, lists the work items done in the last seven days with their pull requests and suggests them as a new section at the end of the project\'s knowledge note "Release notes", for the team to accept. Make that note on the Knowledge page first.',
  skill: 'release-notes',
  trigger: { type: 'schedule', cron: '0 16 * * 5', timezone: 'UTC' },
  instructions: INSTRUCTIONS,
  tools: { suggest_spec_change: 'allow', comment_on_document: 'deny', add_comment: 'deny' },
  restrictions: { maxCostUsdPerRun: 1, maxRunsPerDay: 2 },
  flag: 'specs.knowledge_automations',
};
