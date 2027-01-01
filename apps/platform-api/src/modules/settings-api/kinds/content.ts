/** What the documents of Specs are made from and compared with, for the whole organisation, and the libraries whose files are read. */
import type { RouteResponse, Routes, TemplateTypeName } from '@nexgile/platform-client'
import type { SettingsValue } from '@nexgile/platform-client/schemas/settings-kinds'
import { REQUIREMENT_CASE_IDS } from '@nexgile/spec-model/requirement-cases'
import { QUALITY_CATALOGUE } from '@nexgile/spec-model/quality-catalogue'
import { driver, only, those, type Calls, type Found } from '../driver.ts'
import { refused, setOf } from './shared.ts'

type Term = RouteResponse<Routes['specs.orgTerms.list']>['items'][number]
const term = (t: Term): Found<SettingsValue<'spec-terms'>> => ({
  id: t.id,
  value: { term: t.term, meaning: t.meaning, allowed: t.allowed, avoid: t.avoid, exceptions: t.exceptions, codeName: t.codeName, language: t.language, state: t.state, ownerUserId: t.ownerUserId },
  about: { source: t.source, ownerName: t.ownerName, updatedAt: t.updatedAt },
  seen: t.revision,
})

type Topic = RouteResponse<Routes['specs.ownTopics.list']>['own'][number]
const topic = (t: Topic): Found<SettingsValue<'spec-topics'>> => ({ id: t.id, value: t.topic, about: { updatedAt: t.updatedAt }, seen: t.revision })

const OF_PRODUCT: ReadonlySet<string> = new Set(QUALITY_CATALOGUE.map((e) => e.id))
type Entry = RouteResponse<Routes['specs.quality.list']>['items'][number]
const quality = (e: Entry): Found<SettingsValue<'quality-entries'>> => ({
  id: e.entryId,
  value: { productEntry: OF_PRODUCT.has(e.entryId) ? e.entryId : null, isHidden: e.hidden, entry: e.entry },
  about: { updatedAt: e.updatedAt },
  seen: e.revision,
})

/** With the words of a case only where they are the organisation's own, as the page sends them. */
type Cases = RouteResponse<Routes['specs.orgRequirementCases.get']>
const requirementCases = ({ from, cases }: Cases): SettingsValue<'requirement-cases'>['cases'] =>
  from === 'organisation' ? cases.map((c) => ({ id: c.id, on: c.on, ...((c.isOwn || c.isReworded) && { name: c.name, question: c.question, example: c.example, notNeeded: c.notNeeded }) })) : null

type Source = RouteResponse<Routes['specs.knowledge.org.sources.list']>['sources'][number]
async function source(c: Calls, s: Source): Promise<Found<SettingsValue<'knowledge-sources'>>> {
  const people = s.readers?.rule === 'people' ? (await c.call('specs.knowledgeConnections.readers.get', { params: { sourceId: s.id } })).people : []
  const sharing = await c.call('specs.knowledgeShared.projects.get', { params: { sourceId: s.id } })
  return {
    id: s.id,
    value: { name: s.name, onlyProjects: sharing.only ? sharing.projects.map((p) => p.id).sort() : null, syncEveryMinutes: s.sync?.everyMinutes ?? null, trust: s.trust ?? null, originals: s.originals, readers: s.readers?.rule ?? null, people: [...people].sort() },
    about: { kind: s.kind, state: s.state, connection: s.connectionName, files: s.fileCount, syncedAt: s.sync?.syncedAt ?? null, deleteAfterDays: s.deleteAfterDays },
    seen: sharing.projects.map((p) => p.id),
  }
}
const sources = async (c: Calls) => (await c.call('specs.knowledge.org.sources.list')).sources

export const content = [
  driver('spec-templates', {
    routes: { read: ['specs.orgTemplates.list', 'specs.orgTemplates.get'], change: ['specs.orgTemplates.put', 'specs.orgTemplates.reset'] },
    async list(c) {
      const items: Found<SettingsValue<'spec-templates'>>[] = []
      for (const { type, group, customised, updatedAt } of (await c.call('specs.orgTemplates.list')).items) {
        const markdown = customised ? (await c.call('specs.orgTemplates.get', { params: { type } })).markdown : null
        items.push({ id: type, value: { markdown }, about: { type, group, updatedAt }, seen: updatedAt })
      }
      return { items }
    },
    async change(c, was, { markdown }) {
      const [params, updatedAt] = [{ type: was.id as TemplateTypeName }, was.seen as string | null]
      if (markdown === null) await c.call('specs.orgTemplates.reset', { params, query: { ...(updatedAt && { updatedAt }) } })
      else await c.call('specs.orgTemplates.put', { params, body: { markdown, updatedAt } })
    },
  }),
  only('requirement-cases', {
    read: 'specs.orgRequirementCases.get',
    write: ['specs.orgRequirementCases.put', 'specs.orgRequirementCases.reset'],
    async get(c) {
      const list = await c.call('specs.orgRequirementCases.get')
      return { value: { cases: requirementCases(list) }, about: { language: list.language, updatedAt: list.updatedAt }, seen: list.version }
    },
    async set(c, { cases }, was) {
      const version = was.seen as string
      if (cases === null) return c.call('specs.orgRequirementCases.reset', { query: { version } })
      // the page would put those that are left out at the end, so that what is read would be another list than what was written
      const missing = REQUIREMENT_CASE_IDS.filter((id) => !cases.some((one) => one.id === id))
      if (missing.length > 0) refused('cases', `leaves out ${missing.join(', ')}: name every case that comes with the platform, with "on": false for one that is not asked about`)
      return c.call('specs.orgRequirementCases.put', { body: { version, cases } })
    },
  }),
  driver('spec-terms', {
    routes: { read: ['specs.orgTerms.list'], create: ['specs.orgTerms.create'], change: ['specs.orgTerms.update'], delete: ['specs.orgTerms.delete'] },
    list: async (c) => ({ items: (await c.call('specs.orgTerms.list')).items.map(term) }),
    create: async (c, value) => (await c.call('specs.orgTerms.create', { body: value })).id,
    change: async (c, was, value) => void (await c.call('specs.orgTerms.update', { params: { termId: was.id }, body: { ...value, revision: was.seen as number } })),
    delete: async (c, was) => void (await c.call('specs.orgTerms.delete', { params: { termId: was.id } })),
  }),
  driver('spec-topics', {
    routes: { read: ['specs.ownTopics.list'], create: ['specs.ownTopics.create'], change: ['specs.ownTopics.put'], delete: ['specs.ownTopics.delete'] },
    list: async (c) => ({ items: (await c.call('specs.ownTopics.list')).own.map(topic) }),
    create: async (c, value) => (await c.call('specs.ownTopics.create', { body: { topic: value } })).id,
    change: async (c, was, value) => void (await c.call('specs.ownTopics.put', { params: { topicId: was.id }, body: { topic: value, revision: was.seen as number } })),
    delete: async (c, was) => void (await c.call('specs.ownTopics.delete', { params: { topicId: was.id } })),
  }),
  driver('quality-entries', {
    routes: { read: ['specs.quality.list'], create: ['specs.quality.create', 'specs.quality.put'], change: ['specs.quality.put'], delete: ['specs.quality.reset'] },
    list: async (c) => ({ items: (await c.call('specs.quality.list')).items.map(quality) }),
    async twin(c, { productEntry, entry }) {
      const same = (e: SettingsValue<'quality-entries'>) => (productEntry ? e.productEntry === productEntry : e.productEntry === null && JSON.stringify(e.entry?.name) === JSON.stringify(entry?.name))
      return (await c.call('specs.quality.list')).items.map(quality).find((e) => same(e.value))?.id ?? null
    },
    async create(c, { productEntry, isHidden: hidden, entry }) {
      if (productEntry === null) return (await c.call('specs.quality.create', { body: { entry: entry ?? refused('entry', 'is needed: the platform has no words for an entry of your own'), hidden } })).entryId
      if (!OF_PRODUCT.has(productEntry)) refused('productEntry', 'is none that comes with the platform')
      return (await c.call('specs.quality.put', { params: { entryId: productEntry }, body: { revision: 0, hidden, entry } })).entryId
    },
    change: async (c, was, { isHidden: hidden, entry }) => void (await c.call('specs.quality.put', { params: { entryId: was.id }, body: { revision: was.seen as number, hidden, entry } })),
    delete: async (c, was) => void (await c.call('specs.quality.reset', { params: { entryId: was.id } })),
  }),
  driver('knowledge-sources', {
    routes: {
      read: ['specs.knowledge.org.sources.list', 'specs.knowledgeConnections.readers.get', 'specs.knowledgeShared.projects.get'],
      change: ['specs.knowledge.sources.update', 'specs.knowledgeConnections.originals.set', 'specs.knowledgeConnections.readers.set', 'specs.knowledgeShared.projects.change'],
    },
    async list(c) {
      const items: Found<SettingsValue<'knowledge-sources'>>[] = []
      for (const s of await sources(c)) items.push(await source(c, s))
      return { items }
    },
    async find(c, id) {
      const s = (await sources(c)).find((one) => one.id === id)
      return s ? source(c, s) : null
    },
    async change(c, was, value, changed) {
      const to = { params: { sourceId: was.id } }
      const { syncEveryMinutes, trust, ...rest } = those(value, changed, 'name', 'syncEveryMinutes', 'trust')
      for (const field of ['syncEveryMinutes', 'trust', 'readers'] as const) if (changed.has(field) && value[field] === null) refused(field, 'cannot be null: only a source that a script fills has none')
      const fields = { ...rest, ...(syncEveryMinutes && { syncEveryMinutes }), ...(trust && { trust }) }
      if (Object.keys(fields).length > 0) await c.call('specs.knowledge.sources.update', { ...to, body: fields })
      if (changed.has('originals')) await c.call('specs.knowledgeConnections.originals.set', { ...to, body: { originals: value.originals } })
      if (changed.has('readers') || changed.has('people')) {
        const rule = value.readers ?? refused('people', 'belongs to a source that has readers')
        if (rule !== 'people' && value.people.length > 0) refused('people', 'belongs to the rule "people" alone')
        const expected = was.value.readers === null ? {} : { expected: { rule: was.value.readers, people: was.value.people } }
        await c.call('specs.knowledgeConnections.readers.set', { ...to, body: rule === 'people' ? { rule, people: value.people, ...expected } : rule === 'everyone' ? { rule, confirmed: true, ...expected } : { rule, ...expected } })
      }
      if (changed.has('onlyProjects')) {
        // those that were named stay noted while everybody may use it
        const { come, go } = value.onlyProjects ? setOf(was.seen as string[], value.onlyProjects) : { come: [], go: [] }
        await c.call('specs.knowledgeShared.projects.change', { ...to, body: { only: value.onlyProjects !== null, ...(come.length > 0 && { add: come }), ...(go.length > 0 && { remove: go }) } })
      }
    },
  }),
]
