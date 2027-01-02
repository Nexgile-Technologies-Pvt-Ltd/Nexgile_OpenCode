/**
 * No setting of an organisation is left out (CLI-10): every route that changes something of an organisation is a kind of the settings API, stands in `NOT`
 * with the reason why only a person does it, belongs to a scope of its own (`ELSEWHERE`), or is work and sets nothing. A new route that is none of these
 * makes this fail; so does a new page of the settings that nobody says anything about.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { API_TOKEN_SCOPES, ROUTES, SETTINGS_KIND_NAMES, type RouteId } from '@nexgile/platform-client'
import { SETTINGS_VALUES, settingsKind } from '@nexgile/platform-client/schemas/settings-kinds'
import { SETTING_REQUESTS, settingChangedBy } from '@nexgile/platform-client/schemas/settings-requests'
import { SETTINGS_GUIDE, settingsGuide } from '../../../../scripts/settings-kinds.ts'
import { PROVIDER, providerFiles, providerKinds, providerPages, type Shape } from '../../../../scripts/settings-provider.ts'
import { pathsWithWords } from '../kinds/field-words.ts'
import { DRIVERS } from '../kinds/index.ts'
import { ELSEWHERE, KIND_WORDS, NOT } from '../kinds/words.ts'
import { OUTSIDE } from './outside.ts'
import { SAMPLES } from './samples.ts'

const ORG = '/api/v1/orgs/:orgId'

/** Where people and agents work, by the first part of the path: what is there belongs to a project, a workspace, a file or a person. */
const WORK: Record<string, readonly string[]> = {
  'a project of Specs and what is in it': [
    'spec-projects', 'specs', 'documents', 'document-versions', 'comments', 'comment-threads', 'suggestions', 'status-proposals', 'attachments', 'drawings', 'contracts', 'design-categories', 'phases', 'views', 'my-work', 'spec-documents',
    'spec-depth-checks', 'spec-deputies', 'spec-imports', 'spec-releases', 'spec-several-answers', 'signing-requests', 'handover-requests', 'question-asks', 'drift-checks', 'code-imports', 'work-items', 'urgent-fixes', 'test-bugs', 'test-cases', 'test-data',
    'test-executions', 'test-runs', 'themes', 'theme-proposals', 'feedback', 'feedback-forms', 'feedback-links', 'feedback-quotes', 'feedback-senders', 'feature-comparisons', 'security-findings', 'standard-exceptions', 'programmes', 'trackers',
    'tracker-mapping-sets', 'guest', 'cloud-runs', 'agent-chats', 'agent-jobs', 'automation-runs',
  ],
  'a workspace and its threads': ['workspaces', 'workspace-line', 'threads', 'chat-moves', 'publications', 'shared-chats', 'chat-workstreams', 'environment-proposals', 'pull-requests', 'code-searches', 'incidents'],
  'files of the library': ['knowledge', 'knowledge-folders', 'knowledge-links', 'knowledge-places', 'objects', 'skills'],
  'questions to databases and their answers': ['data-answers', 'data-pages'],
  'a person, for themselves': ['me', 'computers', 'editor-settings', 'dictation', 'meeting-accounts', 'connected-systems', 'push-messages', 'outside-action-accounts'],
  'what one person asks another': ['join-requests', 'role-request', 'role-requests', 'handover'],
  'the directory of the company, with its own token': ['scim'],
  'one agent of Studio and what is in it': ['studio/projects', 'studio/tours'],
}

/** In the same part of the path as a setting, and nevertheless something that is done. */
const DOING: Record<string, readonly RouteId[]> = {
  'tries whether it works': ['git.signing.check', 'messageRules.try', 'cloudSignIns.check', 'ai.connections.check', 'chatPrograms.check', 'data.check', 'specs.knowledgeConnections.check', 'specs.knowledgeConnections.findPlace', 'specs.publishTargets.check', 'incidents.agents.test', 'companyMap.try', 'companyMap.tryEntry', 'companyMapGraph.tryLink', 'audit.seal.prove'],
  'starts, stops or repeats work': [
    'environments.build', 'environments.builds.stop', 'environments.pin', 'environments.unpin', 'repositories.sync', 'reviews.missed.run', 'reviews.again', 'reviews.findings.fix', 'security.repairs.start', 'security.sources.read', 'security.batches.start', 'security.packages.read', 'security.packages.repair',
    'security.batches.stop', 'attackTests.start', 'attackTests.recheck', 'attackTests.stop', 'benefit.count', 'wiki.write', 'wiki.stop', 'wiki.delete', 'wiki.pullRequest', 'specs.automations.runNow', 'specs.automations.test', 'data.ask', 'data.estimate', 'ai.cowork',
  ],
  'asks something of the code and changes nothing': ['codeIndex.search'],
  'two lists of the company map are matched now, with the rights of this person, or a match that is on its way ends: nothing is set': ['companyMap.match.run', 'companyMap.match.stop'],
  'it is counted anew where two systems of a thing do not say the same, or a person reads these records live: nothing is set and nothing of a record is kept': ['companyMap.leads.count', 'companyMap.leads.list'],
  'an agent drafts the company map in the name of this person, hears their answer, or ends: nothing is set': ['companyMap.draftRuns.start', 'companyMap.draftRuns.stop', 'companyMap.draftRuns.answer'],
  'a number of the company map is counted before and after a change, and nothing of it is kept': ['companyMapVersions.values'],
  'which numbers of the company map an API token may ask, by whoever it asks in the name of: as a token itself, no program makes or changes that': ['companyMapNumbers.choose'],
  'a question of one person to the company map, and their own list of them': ['companyMap.ask', 'companyMap.ask.forget', 'companyMap.ask.forgetAll'],
  'one meaning in the company map: programs put in drafts with the scope company_map:write, and whoever approves one has read it': ['companyMap.create', 'companyMap.change', 'companyMap.decide', 'companyMap.decideMany', 'companyMap.drafts', 'companyMap.compare', 'companyMapFiles.compare', 'companyMapFiles.take', 'companyMapGraph.save'],
  'somebody decides about one note or one term beside an entry of the company map, or asks who wrote it: that is a decision of a person, and no setting': ['companyMapNotes.decide', 'companyMapNotes.ask'],
  'a model of another program is read and compared, comes into the company map as drafts, and its numbers are tried: an entry is no setting, and programs put in drafts with the scope company_map:write': ['companyMapModels.tables', 'companyMapModels.compare', 'companyMapModels.take', 'companyMapModels.try'],
  'the questions with which the people of the company map measure it: nothing is set, and a known answer is a value of a source, which no token gets': ['companyMap.quality.add', 'companyMap.quality.change', 'companyMap.quality.remove', 'companyMap.quality.now', 'companyMap.quality.measure', 'companyMap.quality.stop', 'companyMap.quality.letCount'],
  'somebody says that an answer is wrong, and somebody decides what becomes of it: nothing is set, and what people wrote is for no token': ['companyMap.wrong.say', 'companyMap.wrong.takeBack', 'companyMap.wrong.propose', 'companyMap.wrong.refuse', 'companyMap.wrong.again'],
  'a number of the company map that one person watches: it is asked with their rights and is theirs alone, so a token neither sees nor sets it': ['companyMapWatched.try', 'companyMapWatched.add', 'companyMapWatched.change', 'companyMapWatched.remove', 'companyMapWatched.lookNow'],
  'where a box stands in the picture of the company map': ['companyMapGraph.place'],
  'that somebody looks at the picture of the company map right now': ['companyMapGraph.here'],
  'what a word means for one person, which a chat asked them and kept: only they know it, so no token says or takes it away': ['companyMapWords.forget'],
  'how far one person is in a tour of the company map or of Cowork': ['companyMapTours.keep', 'coworkTours.keep'],
  'an earlier state of the company map counts again, and whoever brings it back has read what changes': ['companyMapVersions.back'],
  'what somebody says about a change of a source of the company map, and a look at it before its turn, or what the agent holds for a new name': ['companyMap.answerChanges', 'companyMap.askRepair', 'companyMap.lookAgain'],
  'what somebody says about a document that changed, on which entries of the company map rest: they have read both sentences': ['companyMap.answerPaperChanges'],
  'somebody talks with the agent': ['talk.begin', 'talk.beat', 'talk.turn', 'talk.speech', 'talk.do'],
  'one automation, by who answers for it': ['specs.automations.acceptRunAs', 'specs.automations.updateRecommended', 'specs.automations.changeNotes', 'specs.automations.restoreNotes'],
  'one message, or the answer to one': ['orgs.invitations.resend', 'git.settings.remind', 'repositoryRights.look', 'budgets.ask', 'budgets.ask.back', 'budgets.answer', 'specs.knowledge.sources.withdrawal'],
  'ends what is running for people now, or what is left of somebody who went': ['guests.end', 'orgs.members.withdrawAccess', 'personSources.endAll', 'personSources.endOne', 'previews.endMany', 'personalSecrets.end'],
  'what somebody says about one finding, one pull request, one page or one row of the audit log': [
    'audit.look.see', 'audit.look.unsee',
    'reviews.findings.update', 'reviews.rules.add', 'reviews.kinds.update', 'reviews.approvals.takeBack', 'security.findings.state', 'security.findings.assign', 'security.findings.severity', 'security.file.take', 'pullRequests.readFiles',
    'pullRequests.explain', 'pullRequestReview.save', 'pullRequestReview.saveDraft', 'pullRequestReview.deleteDraft', 'pullRequestReview.send', 'pullRequestReview.merge', 'pullRequestReview.ask', 'pullRequestReview.repair', 'wiki.page.put', 'wiki.page.decide',
  ],
  'a version of one repository that is looked at as well': ['security.packages.mark', 'security.packages.unmark'],
  'what people and agents note about a database': ['data.addNote', 'data.updateNote', 'data.deleteNote'],
  'what the desktop app asks for its person: a question that is too long for an address': ['orgPlugins.mine'],
  'this API itself': ['settingsApi.create', 'settingsApi.change', 'settingsApi.delete', 'settingsApi.check', 'settingsApi.unmark'],
}

/** Ids of what is made elsewhere: a relay, an application at another company, a workspace, and what is in a project of Specs. */
const NO_SETTING = new Set(['connectionId', 'clientId', 'workspaceId', 'workspaceIds', 'projectId', 'projectIds', 'onlyProjects', 'specId', 'phaseId', 'themeId', 'documentId', 'knowledgeFileId'])
interface JsonSchema {
  format?: string
  $ref?: string
  $defs?: Record<string, JsonSchema>
  properties?: Record<string, JsonSchema>
  items?: JsonSchema
  anyOf?: JsonSchema[]
  oneOf?: JsonSchema[]
}
/** Where a value holds an id: `people[]`, `policy.steps[].approvers[]`. */
function idsIn(schema: z.ZodType): string[] {
  const whole = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as JsonSchema
  const found = new Set<string>()
  const walk = (at: JsonSchema, path: string): void => {
    if (at.$ref) walk(whole.$defs![at.$ref.split('/').at(-1)!]!, path)
    if (at.format === 'uuid') found.add(path)
    for (const [name, inner] of Object.entries(at.properties ?? {})) walk(inner, path ? `${path}.${name}` : name)
    if (at.items) walk(at.items, `${path}[]`)
    for (const one of [...(at.anyOf ?? []), ...(at.oneOf ?? [])]) walk(one, path)
  }
  walk(whole, '')
  return [...found]
}

const named = (kind: (typeof SETTINGS_KIND_NAMES)[number]): RouteId[] => Object.values(DRIVERS[kind].routes).flat()
const byKind = new Set(SETTINGS_KIND_NAMES.flatMap(named))
const byPerson = new Set(NOT.flatMap((n) => n.routes))
const elsewhere = new Set(ELSEWHERE.flatMap((e) => e.routes))
const doing = new Set(Object.values(DOING).flat())
const work = new Set(Object.values(WORK).flat())
const changing = (Object.keys(ROUTES) as RouteId[]).filter((id) => ROUTES[id].method !== 'GET' && (ROUTES[id].path === ORG || ROUTES[id].path.startsWith(`${ORG}/`)))
const partOf = (id: RouteId): string => {
  const [first = '', second = ''] = ROUTES[id].path.slice(ORG.length + 1).split('/')
  return first === 'studio' ? `studio/${second}` : first
}

describe('every setting of an organisation', () => {
  test('has a kind, a reason why only a person sets it, a scope of its own, or is work', () => {
    const starts = NOT.flatMap((n) => n.starts ?? [])
    const forgotten = changing.filter((id) => !byKind.has(id) && !byPerson.has(id) && !elsewhere.has(id) && !doing.has(id) && !starts.some((s) => id.startsWith(s)) && !work.has(partOf(id)))
    expect(forgotten.map((id) => `${id} (${ROUTES[id].method} ${ROUTES[id].path}): make it a kind of the settings API, or say in kinds/words.ts why only a person does it`)).toEqual([])
  })

  test('and stands in one of these places only', () => {
    const lists = [byPerson, elsewhere, doing]
    expect([...byPerson, ...elsewhere, ...doing].filter((id) => byKind.has(id) && ROUTES[id].method !== 'GET')).toEqual([])
    expect([...byPerson, ...elsewhere, ...doing].filter((id) => lists.filter((l) => l.has(id)).length > 1)).toEqual([])
    // and none of them names a route or a part of the path that is gone
    expect([...byPerson, ...elsewhere, ...doing].filter((id) => !changing.includes(id) && !(ROUTES[id] !== undefined && !ROUTES[id].path.startsWith(ORG)))).toEqual([])
    const parts = new Set(changing.map(partOf))
    expect([...work].filter((part) => !parts.has(part))).toEqual([])
    for (const { starts = [] } of NOT) expect(starts.filter((s) => !changing.some((id) => id.startsWith(s)))).toEqual([])
  })

  test('the web app knows the requests that change or delete one, and each of them changes one kind', () => {
    const called = Object.fromEntries(SETTINGS_KIND_NAMES.map((kind) => [kind, [...new Set([...(DRIVERS[kind].routes.change ?? []), ...(DRIVERS[kind].routes.delete ?? [])])]]))
    expect(SETTING_REQUESTS as Record<string, readonly string[]>).toEqual(called)
    for (const kind of SETTINGS_KIND_NAMES) for (const route of SETTING_REQUESTS[kind]) expect([route, settingChangedBy(route)]).toEqual([route, kind])
  })

  test('each page of the settings holds a kind, or a reason', () => {
    const text = readFileSync(new URL('../../../../../web/src/settings/pages/index.ts', import.meta.url), 'utf8')
    const pages = [...text.matchAll(/registerOrgSettingsPage\(\{ id: '([^']+)'/g)].map((m) => m[1]!)
    expect(pages.length).toBeGreaterThan(20)
    // nothing is set there: they show what happened, or what could not be read
    const shows = ['audit', 'activity', 'unread-files']
    const said = new Set<string>([...SETTINGS_KIND_NAMES.map((k) => settingsKind(k).page), ...NOT.flatMap((n) => n.page ?? []), ...shows])
    expect(pages.filter((p) => !said.has(p))).toEqual([])
    const elsewhere = ['company-map', 'project', 'templates', 'terms', 'topics', 'quality-questions', 'controls', 'security', 'incidents', 'setup', 'sso', 'new-parts', 'mail-designs']
    expect([...said].filter((p) => !pages.includes(p) && !elsewhere.includes(p))).toEqual([])
  })

  test('each kind is said in words, tried on a real database, and its fields are what its schema has', () => {
    for (const kind of SETTINGS_KIND_NAMES) {
      const info = settingsKind(kind)
      const fields = Object.keys(SETTINGS_VALUES[kind].shape)
      expect({ kind, title: KIND_WORDS[kind].title.length > 10, tried: Boolean(SAMPLES[kind]) !== Boolean(OUTSIDE[kind]) }).toEqual({ kind, title: true, tried: true })
      expect({ kind, unknown: [...(info.fixed ?? []), ...(info.writeOnly ?? []), ...(info.sets ?? [])].filter((f) => !fields.includes(f)) }).toEqual({ kind, unknown: [] })
      if (info.key && !info.key.startsWith('about.')) expect({ kind, key: fields.includes(info.key) }).toEqual({ kind, key: true })
      // what cannot be done says why, except where the page cannot do it either because there is one of it from the start
      if (info.may.length < (info.one ? 1 : 3)) expect({ kind, why: KIND_WORDS[kind].why !== undefined }).toEqual({ kind, why: true })
      for (const to of Object.values(info.refs ?? {})) expect(to in SETTINGS_VALUES || fields.includes(to) ? to : `${kind} points at ${to}`).toBe(to)
    }
  })

  test('each id in a value says of which setting it is, or belongs to something that is no setting', () => {
    for (const kind of SETTINGS_KIND_NAMES) {
      const refs = Object.keys(settingsKind(kind).refs ?? {})
      const ids = idsIn(SETTINGS_VALUES[kind])
      const isElsewhere = (path: string) => NO_SETTING.has(path.split('.').at(-1)!.replace('[]', ''))
      expect({ kind, unsaid: ids.filter((path) => !refs.includes(path) && !refs.includes(path.replace(/\[\]$/, '')) && !isElsewhere(path)) }).toEqual({ kind, unsaid: [] })
      expect({ kind, gone: refs.filter((path) => !ids.includes(path) && !ids.includes(`${path}[]`) && !(path in SETTINGS_VALUES[kind].shape)) }).toEqual({ kind, gone: [] })
    }
  })

  test('the lists of the guide are those of the code (run: cd apps/platform-api && bun scripts/settings-kinds.ts)', () => {
    expect(readFileSync(SETTINGS_GUIDE, 'utf8') === settingsGuide()).toBe(true)
  })

  test('the provider for Terraform and OpenTofu, and its pages, are written from the code of today (run: cd apps/platform-api && bun scripts/settings-provider.ts)', () => {
    const files = providerFiles()
    expect([...files].filter(([path, text]) => !existsSync(join(PROVIDER, path)) || readFileSync(join(PROVIDER, path), 'utf8') !== text).map(([path]) => path)).toEqual([])
    expect(providerPages().filter((path) => !files.has(path))).toEqual([])
  })

  test('each field that the provider has is said in words, and no words are left of a field that is gone', () => {
    // a field without words makes providerKinds throw, and names it
    const asked = new Set<string>()
    const kinds = providerKinds((kind, path) => asked.add(`${kind} ${path}`))
    expect(kinds.map((k) => k.kind)).toEqual([...SETTINGS_KIND_NAMES])
    expect(SETTINGS_KIND_NAMES.flatMap((kind) => pathsWithWords(kind).map((path) => `${kind} ${path}`)).filter((is) => !asked.has(is))).toEqual([])
    // and each is one sentence that begins with a capital letter, without the point that the provider puts there
    const odd: string[] = []
    const walk = (kind: string, shape: Shape): void => {
      for (const f of shape.fields ?? []) {
        if (!/^[A-Z`][^]*\.$/.test(f.words) || /\.\.$/.test(f.words)) odd.push(`${kind}.${f.as}: ${f.words}`)
        walk(`${kind}.${f.as}`, f)
      }
      if (shape.of) walk(kind, shape.of)
    }
    for (const k of kinds) walk(k.name, { type: 'object', fields: k.fields })
    expect(odd).toEqual([])
  })

  test('a scope that another route needs is one that a token can have', () => {
    const scopes = new Set(API_TOKEN_SCOPES.map((s) => s.scope as string))
    expect(ELSEWHERE.filter((e) => !scopes.has(e.scope)).map((e) => e.scope)).toEqual([])
    const lacking = ELSEWHERE.flatMap((e) => e.routes.filter((id) => !(ROUTES[id] as { scopes?: readonly string[] }).scopes?.includes(e.scope)))
    expect(lacking).toEqual([])
  })
})
