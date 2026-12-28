/**
 * HLP-2: a new change begins with one or two sentences and one card. **Draft it with me** sends them with the task `new_change`; the
 * agent answers with a proposed spec that has a `change`: its name, place, kind and template, why it chose them, or the spec that is
 * about it already. Nothing is made before the person agrees.
 *
 * - `newChangeProposal`: what the agent's tool (`propose_document`) makes of its choice, with the person's rights checked. A name that
 *   people would take for a page that is there is refused, and the agent is told of that page.
 * - `agreedChange`: the card as the person changed it before they pressed the button.
 * - `openChange`: what the button does: the new spec with its title only (or its template), or the spec that is there.
 * - `newChangeLines`: how the agent works, from the skill **Get started** of the project (the section "A new change"), or from the one
 *   that Nexgile ships while the project's copy is older than that section.
 */
import type { OrgTx } from '@nexgile/db'
import type { AgentChatApplied, AgentChatNewChange, ApplyAgentChatProposalBody, SpecStarterTemplate } from '@nexgile/platform-client'
import { sectionsOf } from '@nexgile/spec-model/markdown-sections'
import { isNearlySameName } from '@nexgile/spec-model/new-change'
import { builtinSkillOf } from '@nexgile/spec-model/skills/builtin'
import { starterTitleOnly } from '@nexgile/spec-model/starter-documents'
import { ApiError } from '../../http/errors.ts'
import { placeAtPath } from '../folders/for-agent.ts'
import { createSpec, type SpecsChangeActor } from '../store.ts'
import { projectWritingStandard } from '../templates.ts'
import type { AgentChatMessageRow } from './store.ts'
import { firstDocumentKind, type DocumentProposal, type ProposalServices } from './proposals.ts'

const SKILL = 'builtin/get-started'
const SECTION = 'A new change'

/** A spec of the project by its name, for the check that no second page of it is made. */
export interface NamedSpec {
  id: string
  slug: string
  title: string
}

/** The project's live specs by name, the one that changed last first. */
export const namedSpecs = (tx: OrgTx, projectId: string): Promise<NamedSpec[]> =>
  tx.named('specs.agent_chat.named_specs')<NamedSpec>`
    select id, slug, title from specs where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null order by updated_at desc, id`

/** The spec that people would take for one called `title`. */
export const nearlySame = (specs: readonly NamedSpec[], title: string): NamedSpec | undefined => specs.find((spec) => isNearlySameName(spec.title, title))

/** The card of a new change is the only one a person changes; the card of a page that is there has nothing to change. */
export const notChangeable = () => new ApiError('validation_failed', 'Only the card of a new page can be changed before it is applied.', { details: [{ path: 'body.change', message: 'the proposal is no card of a new page' }] })

/** The card as the person agreed to it. */
export function agreedChange(proposal: DocumentProposal, change: NonNullable<ApplyAgentChatProposalBody['change']>): DocumentProposal {
  if (!proposal.change || proposal.change.existing) throw notChangeable()
  const { folder: _before, ...rest } = proposal
  return {
    ...rest,
    title: change.title,
    specType: change.specType,
    flow: change.specType === 'bugfix' ? null : change.flow,
    ...(change.folder ? { folder: change.folder } : {}),
    change: { ...proposal.change, template: change.specType === 'bugfix' ? null : change.template },
  }
}

/** What the switches of the organisation leave of a template: the usual one when it is turned off. */
export const templateOn = (services: Pick<ProposalServices, 'templateOn'>, who: { orgId: string; userId: string }, template: SpecStarterTemplate | null): SpecStarterTemplate | null =>
  template && services.templateOn?.(who, template) !== false ? template : null

/**
 * Agreed: the spec that is there, which only opens, or the new one. Its first document holds its title and nothing else, since the agent
 * writes the rest as suggestions; with a template it begins with that template's text, which the agent fills in.
 */
export async function openChange(tx: OrgTx, s: ProposalServices, person: SpecsChangeActor, projectId: string, proposal: DocumentProposal & { change: AgentChatNewChange }): Promise<NonNullable<AgentChatApplied['created']>> {
  const kind = firstDocumentKind(proposal)
  if (proposal.change.existing) {
    const [there] = await tx.named('specs.agent_chat.change_existing')<{ id: string; specId: string; slug: string }>`
      select d.id, s.id as "specId", s.slug from specs s
      join spec_documents d on d.org_id = s.org_id and d.spec_id = s.id and d.deleted_at is null and d.kind in ('requirements', 'bugfix', 'design')
      where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.id = ${proposal.change.existing.specId}::uuid and s.deleted_at is null
      order by array_position(array['requirements', 'bugfix', 'design'], d.kind::text) limit 1`
    if (!there) throw new ApiError('conflict', 'This page was deleted since the agent proposed to change it.', { details: { reason: 'spec_gone' } })
    await s.checkSpecs(tx, person, 'document.suggest', { projectId, documentId: there.id })
    return { type: 'spec', id: there.id, specId: there.specId, specSlug: there.slug, name: null }
  }
  await s.checkSpecs(tx, person, 'spec.create', { projectId })
  const same = nearlySame(await namedSpecs(tx, projectId), proposal.title)
  if (same) throw new ApiError('conflict', 'The project has a page of this name, or nearly.', { details: { reason: 'spec_exists', slug: same.slug, title: same.title } })
  const type = proposal.specType ?? 'feature'
  const template = type === 'feature' ? templateOn(s, { orgId: tx.orgId, userId: person.userId }, proposal.change.template) : null
  const { language } = await projectWritingStandard(tx, projectId)
  // as in the dialog of a new spec: the project's one repository is the one that it is for
  const code = await tx.named('specs.agent_chat.change_repository')<{ id: string }>`
    select c.id from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and r.removed_at is null and r.provider <> 'import' limit 2`
  const { spec, documents } = await createSpec(tx, s.specs, person, projectId, {
    name: proposal.title,
    type,
    ...(proposal.flow ? { flow: proposal.flow } : {}),
    ...(code.length === 1 ? { repositoryId: code[0]!.id } : {}),
    ...(template ? { template } : { markdown: { [kind]: starterTitleOnly(kind, proposal.title, type, language) } }),
  })
  if (proposal.folder && s.foldersEnabled?.({ orgId: tx.orgId, userId: person.userId })) await placeAtPath(tx, s.specs, person, projectId, proposal.folder, { kind: 'spec', id: spec.id })
  const doc = documents.find((d) => d.kind === kind) ?? documents[0]!
  return { type: 'spec', id: doc.id, specId: spec.id, specSlug: spec.slug, name: null }
}

/** The section "A new change" of a copy of the skill, with its heading; null for a copy that has none. */
export function changeSectionOf(markdown: string | null | undefined): string | null {
  if (!markdown) return null
  const text = sectionsOf(markdown)
    .filter((section) => section.path.includes(SECTION))
    .map(({ path, lines }) => [...(path.at(-1) === SECTION ? [] : [`### ${path.at(-1)}`]), ...lines].join('\n'))
    .join('\n')
    .trim()
  return text || null
}

type Asked = Pick<AgentChatMessageRow, 'id' | 'role' | 'task' | 'answers'>

/** Whether a question is one of a new change: sent as one, or the answers to a card that the agent showed to such a question. */
export function isAboutNewChange(messages: readonly Asked[], question: Asked): boolean {
  if (question.answers === null) return question.task === 'new_change'
  const card = messages.findIndex((m) => m.id === question.answers!.messageId)
  const before = messages.slice(0, Math.max(card, 0)).findLast((m) => m.role === 'person')
  return before !== undefined && isAboutNewChange(messages, before)
}

/** What the prompt says of a new change; `agreed`: the person pressed the button of the card, and the question is about the page now. */
export async function newChangeLines(tx: OrgTx, projectId: string, { agreed, canAsk }: { agreed: boolean; canAsk: boolean }): Promise<{ lines: string[]; skillId: string | null }> {
  const [copy] = await tx.named('specs.agent_chat.change_skill')<{ id: string; markdown: string }>`
    select id, markdown from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'skill' and skill_source = ${SKILL} and deleted_at is null limit 1`
  return { lines: changeLines(copy?.markdown ?? null, { agreed, canAsk }), skillId: copy && changeSectionOf(copy.markdown) ? copy.id : null }
}

/** `skill`: the project's copy of the skill; null: it has none. */
export function changeLines(skill: string | null, { agreed, canAsk }: { agreed: boolean; canAsk: boolean }): string[] {
  const section = changeSectionOf(skill) ?? changeSectionOf(builtinSkillOf(SKILL)?.markdown)
  return [
    '## A new change',
    '',
    agreed
      ? `The person agreed to the card of a new change in this chat. You are at step 6 of the instructions below: ${canAsk ? 'ask at most once, with one card of at most three questions, then write the first draft' : 'you cannot ask with a card in this chat, so write the first draft now'} as suggestions with suggest_spec_change. Propose no card again.`
      : 'The person wrote below, in their own words, what they want to build or to have repaired. Follow steps 1 to 5 of the instructions below: answer with the one card of propose_document, and with nothing else. Nothing is made before they agree.',
    '',
    ...(section ?? '').split('\n'),
    '',
  ]
}
