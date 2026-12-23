/**
 * The section "Other projects" of a work item's brief (SGN-5): the requests it waits for, and those it answers, by key,
 * title and dates, with the other project's name. An agent reads it as it reads "Waits for": what is not there yet.
 */
import { WORK_ITEM_LIMITS, type WorkItemRequest } from '@nexgile/platform-client'
import { briefSectionIds, registerBriefSection } from '../work-items/brief.ts'
import { requestsOfItem } from './links.ts'

export const REQUESTS_BRIEF_SECTION = 'sgn-5.requests'

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, WORK_ITEM_LIMITS.titleChars)
const other = (r: WorkItemRequest): string => `${oneLine(r.projectName)}${r.otherItemKey ? `, ${r.otherItemKey}` : ''}`

export function requestsBrief(requests: { asked: readonly WorkItemRequest[]; answers: readonly WorkItemRequest[] } | null | undefined): string | null {
  const open = (r: WorkItemRequest) => r.state === 'sent' || r.state === 'accepted'
  const asked = (requests?.asked ?? []).filter(open)
  const answers = (requests?.answers ?? []).filter(open)
  if (asked.length + answers.length === 0) return null
  const out = ['## Other projects', '']
  for (const r of asked) out.push(`- Waits for ${r.key} ${oneLine(r.title)} (${other(r)}): needed by ${r.neededBy}, ${r.state === 'accepted' ? `promised for ${r.acceptedFor}` : 'not answered yet'}`)
  for (const r of answers) out.push(`- Answers ${r.key} ${oneLine(r.title)} (${other(r)}): needed by ${r.neededBy}, promised for ${r.acceptedFor}`)
  return out.join('\n')
}

export function registerRequestsBriefSection(now: () => number): void {
  if (!briefSectionIds().includes(REQUESTS_BRIEF_SECTION)) registerBriefSection(REQUESTS_BRIEF_SECTION, async (tx, item) => requestsBrief(await requestsOfItem(tx, item.id, now())))
}
