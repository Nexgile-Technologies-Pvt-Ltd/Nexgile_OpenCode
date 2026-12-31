/**
 * DPH-7 for the agent (docs/specs/features.md#one-page-for-each-feature): what it is told of a project whose features have one page each,
 * the refusal of a spec that would be the second page of a feature, and which page the card of a new change offers.
 *
 * The lines go before what a skill says, so that a team's own copy of an older skill writes one page too. The refusal is for a model that
 * read them and wrote both all the same.
 */
import type { OrgTx } from '@nexgile/db'
import { titleKey } from '../work-items/extract.ts'
import { pairsOf } from './pairs.ts'
import { draftFeatures } from './work.ts'

export interface FeaturePage {
  id: string
  title: string
}

/** A feature that is there (`id`), or that waits on a card of the chat (`id` null). */
export interface CalledFeature {
  id: string | null
  name: string
  title: string
}

/** The features of a project that a person may write into directly, and how many there are of all. */
export interface OnePageFacts {
  features: number
  drafts: FeaturePage[]
  /** The features whose requirements stand in a spec of the same name until a person joins the two. */
  paired: Array<{ title: string; spec: string }>
}

/** What `agentChatOnePageLines` says of the project; `mayOpen` leaves out what the person cannot open. */
export async function onePageFacts(tx: OrgTx, projectId: string, mayOpen: (id: string) => boolean = () => true): Promise<OnePageFacts> {
  const features = (
    await tx.named('specs.one_page.features')<FeaturePage>`
      select id, title from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'feature' and spec_id is null and deleted_at is null and retired_at is null
      order by updated_at desc, id`
  ).filter((f) => mayOpen(f.id))
  const drafts = await draftFeatures(tx, projectId, features.map((f) => f.id))
  const pairs = new Map((await pairsOf(tx, projectId)).map((p) => [p.featureId, p.specSlug]))
  return {
    features: features.length,
    drafts: features.filter((f) => drafts.has(f.id) && !pairs.has(f.id)),
    paired: features.flatMap((f) => (pairs.has(f.id) ? [{ title: f.title, spec: pairs.get(f.id)! }] : [])),
  }
}

/** The first feature that is meant: a live one of the project before one that waits on a card of the chat. */
export async function featureCalled(tx: OrgTx, projectId: string, chatId: string, isMeant: (feature: CalledFeature) => boolean): Promise<CalledFeature | null> {
  const there = await tx.named('specs.one_page.called')<CalledFeature>`
    select id, name, title from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'feature' and spec_id is null and deleted_at is null and retired_at is null
    order by updated_at desc, id`
  const proposed = await tx.named('specs.one_page.proposed')<CalledFeature>`
    select null::uuid as id, coalesce(card ->> 'name', '') as name, card ->> 'title' as title
    from spec_agent_chat_messages m cross join lateral jsonb_array_elements(case when jsonb_typeof(m.proposals) = 'array' then m.proposals else '[]' end) card
    where m.org_id = ${tx.orgId} and m.chat_id = ${chatId} and card ->> 'kind' = 'document' and card ->> 'documentType' = 'feature' and jsonb_typeof(card -> 'applied') = 'null'`
  return [...there, ...proposed].find(isMeant) ?? null
}

const titled = (title: string) => {
  const key = titleKey(title)
  return (feature: CalledFeature) => titleKey(feature.title) === key
}

/**
 * Where it is written what a feature should do: on its `page` while nothing of it is built, in the `spec` of the same name until a person
 * joins the two, else in a `change` of its own.
 */
export type WhereToWrite = { in: 'page' } | { in: 'spec'; slug: string } | { in: 'change' }

export async function whereToWrite(tx: OrgTx, projectId: string, featureId: string): Promise<WhereToWrite> {
  const pair = (await pairsOf(tx, projectId)).find((p) => p.featureId === featureId)
  if (pair) return { in: 'spec', slug: pair.specSlug }
  return { in: (await draftFeatures(tx, projectId, [featureId])).size > 0 ? 'page' : 'change' }
}

const INTO_CARD = 'You proposed it in this chat: its requirements belong into that document, so propose no spec beside it. When it lacks something, propose the feature again with everything in it.'
const intoPage = (id: string) => `Nothing of it is built yet, so what it should do goes straight into it: suggest_spec_change with document "${id}". Propose no spec beside it. Its design, its work items and its tests come from that page too.`
const intoSpec = (slug: string) => `What it should do stands in the spec "${slug}": suggest_spec_change with spec "${slug}". Propose no other one beside it.`

/**
 * Why a spec of this title is not proposed, or null: the project has the page of a feature with this name, so the spec would say the same a
 * second time. The words send the agent to the page, or to a name that says what will be different.
 */
export async function specBesideFeature(tx: OrgTx, projectId: string, chatId: string, title: string): Promise<string | null> {
  const feature = await featureCalled(tx, projectId, chatId, titled(title))
  if (!feature) return null
  const say = `title: "${feature.title}" is the page of a feature, and a feature has one page.`
  if (feature.id === null) return `${say} ${INTO_CARD}`
  const where = await whereToWrite(tx, projectId, feature.id)
  if (where.in === 'change') return `${say} It says what is built or agreed. When something about it will be different, name the spec after that difference, such as "Pay later in the basket", and give parent: "${feature.name}"; when nothing will be, propose no spec.`
  return `${say} ${where.in === 'spec' ? intoSpec(where.slug) : intoPage(feature.id)}`
}

/**
 * The feature that a proposed spec changes, by the name it was given as `parent`; what is wrong with it as `problem`. A spec for the repair
 * of a bug may name a feature of which nothing is built as far as its page knows: somebody saw the bug. `isCard`: it is the one card of a
 * new change, which offers the page itself instead.
 */
export async function featureChanged(tx: OrgTx, projectId: string, chatId: string, name: string, { isBugfix, isCard }: { isBugfix: boolean; isCard: boolean }): Promise<{ feature: CalledFeature & { id: string } } | { problem: string }> {
  const feature = await featureCalled(tx, projectId, chatId, (f) => f.name === name)
  if (!feature) return { problem: `parent: the project has no feature named "${name}". Name the feature that this spec changes as list_spec_documents names it, or leave parent out for a spec about none.` }
  if (feature.id === null) return { problem: `parent: "${feature.title}" is not there yet. ${INTO_CARD}` }
  const where: WhereToWrite = isBugfix ? { in: 'change' } : await whereToWrite(tx, projectId, feature.id)
  if (where.in === 'spec') return { problem: `parent: "${feature.title}" has a spec already. ${isCard ? `Offer to change that one: type "spec" and change.existing "${where.slug}".` : intoSpec(where.slug)}` }
  if (where.in === 'page') return { problem: `parent: "${feature.title}" is a feature. ${isCard ? `Nothing of it is built yet, so offer its page: type "feature" and change.existing "${feature.name}".` : intoPage(feature.id)}` }
  return { feature: { id: feature.id, name: feature.name, title: feature.title } }
}

/** The feature whose page the card of a new change offers, by its name or id; or why it is not offered. */
export async function pageOffered(tx: OrgTx, projectId: string, nameOrId: string): Promise<{ page: CalledFeature & { id: string } } | { problem: string } | null> {
  const [feature] = await tx.named('specs.one_page.offered')<CalledFeature & { id: string }>`
    select id, name, title from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'feature' and spec_id is null and deleted_at is null and retired_at is null and (name = ${nameOrId} or id::text = ${nameOrId.toLowerCase()})`
  if (!feature) return null
  const where = await whereToWrite(tx, projectId, feature.id)
  if (where.in === 'spec') return { problem: `change.existing: the requirements of "${feature.title}" stand in the spec "${where.slug}". Offer to change that one: type "spec" and change.existing "${where.slug}".` }
  if (where.in === 'change') return { problem: `change.existing: "${feature.title}" is built or approved, so what will be different about it is a page of its own: type "spec", a title that says the difference, and parent: "${feature.name}". Leave change.existing out.` }
  return { page: feature }
}
