/**
 * From the cases of a page to the agent (DPH-6): one press sends the request, and what comes back are suggestions in the text and questions, which
 * people decide. The request names requirements and cases; the page itself goes along as what the chat is about.
 */
import type { TFunction } from 'i18next'
import type { FlagKey } from '@nexgile/platform-client'
import { flagsStore } from '../../shell/flags'
import type { ChatClient } from '../agent/chat/store'
import type { SpecDocumentContext } from '../editor/registries'
import { askNow } from '../new-change/ask-agent'
import { isOpenCase, type PageCase, type RequirementCases } from './model'
import { inOneLine } from './words'

const FLAGS = ['specs.agent_chat', 'specs.agent_writes'] as const satisfies readonly FlagKey[]

export const mayAskAgent = (ctx: Pick<SpecDocumentContext, 'orgId' | 'allowed' | 'shared' | 'withoutAgent'>, isOn: (orgId: string, key: FlagKey) => boolean = (o, k) => flagsStore.isOn(o, k)): boolean =>
  !ctx.shared && !ctx.withoutAgent && ctx.allowed.includes('document.suggest') && FLAGS.every((key) => isOn(ctx.orgId, key))

/** More than these are not written out: the agent reads the others itself. */
const NAMED = 40

const line = (words: string): string => words.replace(/\s+/g, ' ').trim()

/** `what`: one case, the gaps of some requirements, or a first look at requirements that nobody looked at. */
export type CaseRequest = { kind: 'fill'; requirement: RequirementCases; one: PageCase } | { kind: 'fill-all'; requirements: readonly RequirementCases[] } | { kind: 'check'; requirements: readonly RequirementCases[]; isWholePage: boolean }

export function requestWords(request: CaseRequest, t: TFunction): string {
  if (request.kind === 'fill') return t('specs.depth.agent.fillOne', { requirement: inOneLine(request.requirement), name: line(request.one.name), question: line(request.one.question) })
  if (request.kind === 'check')
    return request.isWholePage || request.requirements.length !== 1 ? t('specs.depth.agent.checkPage') : t('specs.depth.agent.check', { requirement: inOneLine(request.requirements[0]!) })
  const gaps = request.requirements.flatMap((requirement) => requirement.cases.filter(isOpenCase).map((one) => `- ${inOneLine(requirement)}: ${line(one.name)}. ${line(one.question)}`))
  const more = gaps.length - NAMED
  return t('specs.depth.agent.fillAll', { gaps: [...gaps.slice(0, NAMED), ...(more > 0 ? [t('specs.depth.agent.more', { count: more })] : [])].join('\n') })
}

/** False when the request waits in the box, because the person has words of their own there, or could not be sent. */
export function askAboutCases(client: ChatClient, ctx: Pick<SpecDocumentContext, 'orgId' | 'projectId' | 'documentId'>, request: CaseRequest, t: TFunction, from: Element | null): Promise<boolean> {
  return askNow({ client, orgId: ctx.orgId, projectId: ctx.projectId }, { request: requestWords(request, t), source: null, context: { kind: 'document', documentId: ctx.documentId }, from })
}
