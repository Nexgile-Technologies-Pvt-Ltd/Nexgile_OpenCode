/** "Everything that a Runtime sends here" is everything: each field of each message stands for one of its sentences (FIN-3). */
import { describe, expect, test } from 'bun:test'
import * as link from '@nexgile/agent-spec/studio-link'
import { ROUTES } from '@nexgile/platform-client'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { SENT, WhatIsSent } from '../WhatIsSent'

/** The messages that a Runtime sends, by the route that takes them. An answer is what somebody in Studio has asked for. */
const MESSAGES: Record<string, keyof typeof link | null> = {
  pair: 'StudioLinkPair', ask: 'StudioLinkAsk', numbers: 'StudioLinkNumbers', agents: 'StudioLinkAgents', now: 'StudioLinkNow', cases: 'StudioLinkCase', caseSets: 'StudioLinkCaseSet', tests: 'StudioLinkTestsWanted', proofs: 'StudioLinkProofDays', use: 'StudioLinkUse', sources: 'StudioLinkSources', sourceTables: 'StudioLinkSourceTables', progress: null, answer: null,
}
/** What stands in a list of a message and has fields of its own. */
const INSIDE = ['StudioLinkSource', 'StudioLinkSourceTable', 'StudioLinkArea', 'StudioLinkPrograms', 'StudioLinkOpen', 'StudioLinkDay', 'StudioLinkAgentDay', 'StudioLinkAgent', 'StudioLinkAreaNow', 'StudioLinkJudge', 'StudioLinkMeasured', 'StudioLinkProofDay', 'StudioLinkFact', 'StudioLinkRequest', 'StudioLinkUseDay', 'StudioLinkUseLine', 'StudioLinkPayer', 'StudioLinkSteps'] as const
/** Which sentence says it. */
const SAID: Record<keyof typeof SENT, readonly string[]> = {
  itself: ['Pair.code', 'Pair.publicKey', 'Pair.version', 'Ask.link', 'Ask.version', 'Ask.takes', 'Ask.health', 'Ask.clockBehindMs', 'Ask.busy', 'Ask.waiting', 'Ask.free', 'Ask.heard', 'Ask.wait', 'Ask.textKey'],
  areas: ['Ask.areas', ...['id', 'isTest', 'open', 'active', 'models', 'files', 'chat', 'code', 'databases', 'improves', 'systems', 'rates'].map((name) => `Area.${name}`)],
  numbers: [
    'Numbers.days', ...['day', 'area', 'package', 'started', 'done', 'failed', 'canceled', 'overdue', 'costUsd', 'quality', 'keptBack'].map((name) => `Day.${name}`),
    'Agents.days', 'Agents.areas', ...['day', 'area', 'package', 'agent', 'runs', 'failed', 'costUsd', 'quality'].map((name) => `AgentDay.${name}`), ...['package', 'agent', 'lastUsedAt', 'asked', 'problem', 'lowWaiting', 'doors'].map((name) => `Agent.${name}`),
  ],
  use: [
    'AreaNow.use', 'Use.days', ...['day', 'area', 'tells', 'keptBack', 'lines'].map((name) => `UseDay.${name}`),
    ...['of', 'name', 'package', 'costCentre', 'who', 'runs', 'allRuns', 'talks', 'failed', 'waited', 'worked', 'firstWord', 'savedMinutes', 'costUsd', 'calls', 'callsWithoutPrice', 'tokensIn', 'tokensCached', 'tokensOut', 'tokensThinking', 'judged', 'scoreSum'].map((name) => `UseLine.${name}`),
    ...['kind', 'id', 'name', 'email'].map((name) => `Payer.${name}`), ...['sum', 'steps'].map((name) => `Steps.${name}`),
  ],
  now: ['Now.keepsBack', 'Now.areas', 'AreaNow.id', 'AreaNow.waiting', 'AreaNow.budget'],
  console: ['Now.console'],
  programs: ['AreaNow.programs', 'Programs.has', 'Programs.open', ...['kind', 'package', 'name', 'address'].map((name) => `Open.${name}`)],
  rules: ['Ask.releases', 'Ask.rules', 'Ask.contentRules', 'Ask.mailDesigns', 'Ask.limits'],
  judges: ['AreaNow.judges', ...['role', 'prices', 'measured'].map((name) => `Judge.${name}`), ...['digest', 'of', 'right', 'missed', 'wrongAlarms', 'notJudged', 'p95Ms', 'costUsd', 'at'].map((name) => `Measured.${name}`)],
  proofs: ['AreaNow.proofs', 'AreaNow.facts', 'ProofDays.days', ...['day', 'area', 'counts', 'facts', 'requests', 'whole'].map((name) => `ProofDay.${name}`), ...['fact', 'value', 'changed'].map((name) => `Fact.${name}`), ...['number', 'what', 'laws', 'came', 'due', 'answered', 'answer', 'done'].map((name) => `Request.${name}`)],
  asked: ['progress', 'answer'],
  cases: ['Case.id', 'Case.package', 'Case.version', 'Case.digest', 'Case.test', ...['id', 'name', 'package', 'replaced', 'moved', 'tests', 'rows', 'isLast'].map((name) => `CaseSet.${name}`), ...['id', 'package', 'version', 'digest', 'area'].map((name) => `TestsWanted.${name}`)],
  sources: [
    'AreaNow.sources', 'Sources.secret', 'Sources.areas', ...['name', 'system', 'state', 'atOnce', 'marks'].map((name) => `Source.${name}`),
    ...['area', 'connection', 'digest', 'from', 'of', 'isCut', 'tables'].map((name) => `SourceTables.${name}`), ...['schema', 'name', 'kind', 'about', 'rows', 'columns', 'primaryKey', 'references'].map((name) => `SourceTable.${name}`),
  ],
}

describe('everything that a Runtime sends', () => {
  test('every way from a Runtime to Studio is known here', () => {
    const ways = Object.values(ROUTES).filter(({ id, method }) => id.startsWith('studioLink.') && method !== 'GET').map(({ id }) => id.slice('studioLink.'.length))
    expect(ways.sort()).toEqual(Object.keys(MESSAGES).sort())
  })

  test('each field of each message belongs to a sentence, and no sentence is about a field that is gone', () => {
    const fields = [...Object.entries(MESSAGES).filter(([, name]) => name !== null).map(([, name]) => name!), ...INSIDE]
      .flatMap((name) => Object.keys((link[name] as unknown as { shape: object }).shape).map((field) => `${name.replace('StudioLink', '')}.${field}`))
    const asked = Object.entries(MESSAGES).filter(([, name]) => name === null).map(([way]) => way)
    expect(Object.values(SAID).flat().toSorted()).toEqual([...fields, ...asked].toSorted())
  })

  test('the page has all the sentences, what is never sent, and what an administrator can keep back', () => {
    setupI18n()
    const t = i18n.getFixedT('en')
    const page = renderToStaticMarkup(<I18nextProvider i18n={i18n}><WhatIsSent /></I18nextProvider>)
    for (const key of [...Object.values(SENT), 'studio.runtimes.sent.heading', 'studio.runtimes.sent.never', 'studio.runtimes.sent.back']) {
      expect(i18n.exists(key)).toBe(true)
      expect(page).toContain(t(key))
    }
  })
})
