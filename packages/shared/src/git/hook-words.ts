/**
 * What a repository does by itself around a commit, a merge, a push or a change of branch (Git's hooks: husky, lefthook, pre-commit, or a
 * script of its own), as a person is told about it (#2305). Git says nothing itself when such a check refuses, and what the check wrote reads
 * like an error of the app. The server puts it into one text, and every client, also one of another version, can show that text as it is.
 */

/** `refused`: it said no. `time`: it took too long and was ended. `stopped`: somebody ended it. `after`: the work was done, and what comes after it failed. */
export const HOOK_ENDS = ['refused', 'time', 'stopped', 'after'] as const
export type HookEnd = (typeof HOOK_ENDS)[number]

export interface HookStop {
  end: HookEnd
  /** `pre-commit`; undefined where nobody can tell which. */
  hook?: string
  /** The end of what it wrote. */
  output: string
}

const WORDS: Record<HookEnd, string> = {
  refused: 'A check of this repository ({hook}) said no.',
  time: 'A check of this repository ({hook}) took too long and was ended.',
  stopped: 'A check of this repository ({hook}) was stopped.',
  after: 'It was done. What this repository does afterwards ({hook}) failed.',
}
const NO_NAME = 'Git hook'
const FIRST_LINES = HOOK_ENDS.map(end => ({ end, line: new RegExp(`^${WORDS[end].replace(/[.()]/g, '\\$&').replace('{hook}', '([\\w -]+)')}(?:\\n\\n([\\s\\S]*))?$`) }))

export function hookStopText({ end, hook, output }: HookStop): string {
  const first = WORDS[end].replace('{hook}', hook ?? NO_NAME)
  return output ? `${first}\n\n${output}` : first
}

/** The same again from the text; null: it is another text. */
export function hookStopOf(text: string): HookStop | null {
  for (const { end, line } of FIRST_LINES) {
    const found = line.exec(text)
    if (found) return { end, ...(found[1] !== NO_NAME ? { hook: found[1]! } : {}), output: found[2] ?? '' }
  }
  return null
}

const MAX_LINES = 60
const MAX_LETTERS = 6_000
// eslint-disable-next-line no-control-regex
const SIGNS_OF_A_TERMINAL = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g

/** What a program wrote for a terminal, as text: without colours, of a line that it wrote over again only the last, and of much only the end. */
export function hookOutput(text: string): string {
  const lines = text.replace(SIGNS_OF_A_TERMINAL, '').replaceAll('\r\n', '\n').split('\n').map(line => line.slice(line.replace(/\r+$/, '').lastIndexOf('\r') + 1).trimEnd())
  const end = lines.join('\n').trim().split('\n').slice(-MAX_LINES).join('\n')
  if (end.length <= MAX_LETTERS) return end
  const cut = end.slice(-MAX_LETTERS)
  // from the start of a line, where there is one
  return cut.slice(cut.indexOf('\n') + 1).trim()
}
