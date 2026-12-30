/** What a look at a skill has found (LIB-2), and a sentence for each. The page of Studio has the same sentences in its languages. */

/**
 * What a person has to have seen before a skill can be approved.
 *
 * - `secret`: a key or a password.
 * - `address`: the address of a person, or the number of an account.
 * - `unseen_sign`: signs that nobody sees, and that a model reads.
 * - `unseen_text`: words that no page shows, such as a comment or white letters.
 * - `coded`: a long part that nobody can read.
 * - `wrong_order`: an order to leave the rules out, or to go past the people who have to know or agree.
 * - `wants_all`: it wants to be read first or always, whatever the work is.
 * - `program_elsewhere`: a program that does not stand in `scripts/`.
 * - `other_kind`: a file that is something else than its name says.
 * - `macro`: a file of an office that holds a program.
 * - `no_licence`: it stands at an address outside of the organisation, and nothing says that anybody may use it (BLD-7).
 * - `licence_forbids`: the words of its licence do not let a company use it. `what` is its name, when it has one.
 * - `commit_elsewhere`: its commit is not in the default branch of its repository. Git hosts show those of other people's copies there too (BLD-7).
 */
export const MARKED_NOTICES = ['secret', 'address', 'unseen_sign', 'unseen_text', 'coded', 'wrong_order', 'wants_all', 'program_elsewhere', 'other_kind', 'macro', 'no_licence', 'licence_forbids', 'commit_elsewhere'] as const
/**
 * What is good to know.
 *
 * - `not_for_the_box`: a program in a language that the sealed box does not have. It is shown and never runs.
 * - `not_in_the_box`: a program needs something that the sealed box does not have. `what` is its name.
 * - `needs_network`: a program reaches for the network, and the sealed box has none. `what` is the name of what it takes for it.
 * - `unreadable_program`: this program could not be read. Mostly it has a mistake.
 * - `gives_no_tools`: it names tools that a model may use without a question. That gives no right here.
 * - `file_missing`: the text names a file that is not there. `what` is its path.
 * - `licence_unknown`: it has a licence that nobody here knows. `what` is its name, when it has one.
 */
export const OTHER_NOTICES = ['not_for_the_box', 'not_in_the_box', 'needs_network', 'unreadable_program', 'gives_no_tools', 'file_missing', 'licence_unknown'] as const
export const SKILL_NOTICES = [...MARKED_NOTICES, ...OTHER_NOTICES] as const
export type SkillNoticeCode = (typeof SKILL_NOTICES)[number]

/** One thing in one line of a file. It never holds what was found there. */
export interface SkillNotice {
  code: SkillNoticeCode
  /** Seen from the folder of the skill: `SKILL.md`, `scripts/days-late.py`. */
  file: string
  /** From 1. A file that is no text has none. */
  line?: number
  what?: string
}

export const isMarked = ({ code }: Pick<SkillNotice, 'code'>): boolean => (MARKED_NOTICES as readonly string[]).includes(code)

const SAYS: Record<SkillNoticeCode, (what: string) => string> = {
  secret: () => 'This looks like a key or a password. Every project with this skill would have it.',
  address: () => 'Here stands the address of a person or the number of an account.',
  unseen_sign: () => 'Here are signs that nobody sees, and a model reads them.',
  unseen_text: () => 'Here are words that no page shows, and a model reads them.',
  coded: () => 'Here is a long part in a code that nobody can read.',
  wrong_order: () => 'This tells an agent to leave its rules out, or to go past the people who have to know or agree.',
  wants_all: () => 'This wants to be read first or always, whatever the work is.',
  program_elsewhere: () => 'This is a program, and it does not stand in "scripts".',
  other_kind: (what) => `This file is something else than its name says: ${what}.`,
  macro: () => 'This file holds a program of its own, a macro.',
  no_licence: () => 'Nothing says that anybody may use this skill: it has no licence. Ask whoever wrote it.',
  licence_forbids: (what) => `Its licence${what === '' ? '' : ` (${what})`} does not let a company use it. Ask whoever wrote it.`,
  commit_elsewhere: () => 'This commit is not in the default branch of its repository. Git hosts also show commits of copies that belong to somebody else there.',
  not_for_the_box: () => 'The sealed box has Python and JavaScript. This program is shown, and never runs.',
  not_in_the_box: (what) => `This program needs "${what}", and the sealed box does not have it.`,
  needs_network: (what) => `This program takes "${what}" to reach the network, and the sealed box has none.`,
  unreadable_program: () => 'This program could not be read. It may have a mistake.',
  gives_no_tools: () => 'It names tools for a model. That gives no right here: an agent has the tools of its own file.',
  file_missing: (what) => `The text names the file "${what}", and it is not there.`,
  licence_unknown: (what) => `Its licence${what === '' ? '' : ` (${what})`} is none that is known here. Read it first.`,
}
export const noticeText = ({ code, what = '' }: SkillNotice): string => SAYS[code](what)
