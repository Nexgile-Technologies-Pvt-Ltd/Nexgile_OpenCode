/** What an approval says on the code host (PRQ-9). English, as all that the review writes there. Pure. */
import type { ApprovalConditions, ApprovalWhy } from '@nexgile/platform-client'
import { APPROVAL_MARK } from '../host.ts'
import type { HostWords } from '../hosts/words.ts'

const many = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more}`
/** A name in code signs: nothing in it is read as Markdown, or as a command. */
export function code(text: string): string {
  const plain = text.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim()
  const longest = Math.max(0, ...[...plain.matchAll(/`+/g)].map((m) => m[0].length))
  const fence = '`'.repeat(longest + 1)
  return longest === 0 ? `\`${plain}\`` : `${fence} ${plain} ${fence}`
}

const PATHS_SHOWN = 5
/** The rule in one line. */
export function ruleLine(rule: ApprovalConditions): string {
  const paths = rule.paths.slice(0, PATHS_SHOWN).map(code).join(', ') + (rule.paths.length > PATHS_SHOWN ? ` and ${rule.paths.length - PATHS_SHOWN} more` : '')
  return `only ${paths}, at most ${many(rule.maxLines, 'line', 'lines')}, checks green`
}

export interface GivenText {
  rule: ApprovalConditions
  files: number
  lines: number | null
  url: string
}

/** Why an approval does not hold any more, for people who only see the code host. */
const TAKEN: Partial<Record<ApprovalWhy, string>> = {
  new_commit: 'there is a newer commit, which is looked at anew',
  taken_back: 'somebody took it back in Nexgile',
  locked: 'an owner or admin locked approvals by rules',
  rule_off: 'the rule is switched off',
  rule_changed: 'the rule was changed',
  switched_off: 'approvals by rules are switched off',
  not_by_rule: 'no rule gave it: only a rule of the organisation approves with this account',
  check_failed: 'a check is not green any more',
  finding: 'the review found something that must or should be fixed',
  finding_closed: 'the review found something that a person has to decide',
  changes_requested: 'somebody asks for changes',
  draft: 'the pull request is a draft again',
}

export const givenText = (g: GivenText, h: HostWords): string =>
  h.safe(
    [
      h.hidden(APPROVAL_MARK),
      `**Approved by a rule of the organisation, not by a person**: ${ruleLine(g.rule)}. This ${h.request} changes ${many(g.lines ?? 0, 'line', 'lines')} in ${many(g.files, 'file', 'files')}, and the automatic review found nothing that must or should be fixed.`,
      '',
      `A new commit takes the approval away. [See the record or take it back in Nexgile](${g.url})`,
    ].join('\n'),
  )

export const takenText = (why: ApprovalWhy | null, url: string, h: HostWords): string =>
  h.safe([h.hidden(APPROVAL_MARK), `**The approval by a rule was taken back**: ${(why && TAKEN[why]) ?? 'the rule does not fit any more'}. [See the record in Nexgile](${url})`].join('\n'))
