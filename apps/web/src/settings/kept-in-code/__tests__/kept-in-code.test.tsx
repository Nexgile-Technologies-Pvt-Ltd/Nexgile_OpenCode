/**
 * CLI-10: a setting that is kept in code: what the page says about it, and the question before a person changes it by hand. With the real API and a real
 * token: `apps/web/e2e/settings-in-code.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import de from '@nexgile/shared/i18n/locales/de.json'
import { builtInKey } from '@nexgile/shared/i18n/built-in'
import { ManagedSetting, PlatformApiError, SETTINGS_KIND_NAMES, type PlatformClient } from '@nexgile/platform-client'
import { settingsKind } from '@nexgile/platform-client/schemas/settings-kinds'
import { KIND_WORDS, SHOWN_WORDS } from '../../../../../platform-api/src/modules/settings-api/kinds/words'
import { withoutAnswered } from '../../../shell/AskHost'
import { waitingClient, setBeforeCall } from '../../../shell/before-call'
import { isHandledBySession } from '../../../shell/errors'
import { i18n, render, textOf } from '../../../specs/__tests__/fixtures'
import type { SettingsDialogProps } from '../../components/SettingsDialog'
import { orgSettingsRegistry } from '../../pages'
import { settingsProblem } from '../../settings-errors'
import { asking, type AskDeps, type KeptQuestion } from '../ask'
import { KeptGroupView } from '../KeptCard'
import { saysIt } from '../KeptInCode'
import KeptQuestionDialog from '../KeptQuestionDialog'
import { agree, agreements, forgetEach, groupsOf, isAgreed, onlyOf, titleIn } from '../model'

const NOW = Date.parse('2026-12-31T12:00:00.000Z')
let made = 0
const kept = (over: Omit<Partial<ManagedSetting>, 'mark'> & { token?: string; at?: string } = {}): ManagedSetting => {
  const { token = 'infra-repo', at = '2026-12-31T11:58:00.000Z', ...rest } = over
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  return ManagedSetting.parse({ kind: 'groups', id: id(++made), page: 'members', title: 'Groups of people', name: `Group ${made}`, mark: { token: { id: id(token.length), name: token }, at }, mayChange: true, ...rest })
}
const budget = () => kept({ kind: 'time-zone', id: 'org', name: null, page: 'general', title: 'The time zone in which a day starts, also for budgets' })

/** The question as the app asks it, with an answer that is known before. */
function world(items: ManagedSetting[] | Error, answer: boolean | Error = true, over: Partial<AskDeps> = {}) {
  const read: unknown[] = []
  const questions: KeptQuestion[] = []
  const deps: AskDeps = {
    client: { call: (async (id: string, input: unknown) => { read.push([id, input]); if (items instanceof Error) throw items; return { items } }) as unknown as PlatformClient['call'] },
    isOn: () => true,
    isPersonal: () => false,
    ask: async (question) => { questions.push(question); if (answer instanceof Error) throw answer; return answer },
    ...over,
  }
  return { read, questions, before: asking(deps) }
}
const change = (item: ManagedSetting, orgId = 'org-1') => ['studio.groups.update', { params: { orgId, groupId: item.id }, body: { description: 'by hand' } }] as const

describe('before a request', () => {
  test('nothing waits that changes no setting, or in an organisation without the settings API', () => {
    const { before, read } = world([kept()])
    expect(before('studio.groups.list', { params: { orgId: 'o' } })).toBeUndefined()
    expect(before('studio.groups.create', { params: { orgId: 'o' }, body: { name: 'x' } })).toBeUndefined()
    expect(before('me.get', undefined)).toBeUndefined()
    expect(before('studio.groups.update', undefined)).toBeUndefined()
    expect(world([kept()], true, { isOn: () => false }).before(...change(kept()))).toBeUndefined()
    expect(read).toEqual([])
  })

  test('a setting that is kept in code is asked about, by its kind and its id; another one of the kind is not', async () => {
    const [mine, other] = [kept(), kept()]
    const { before, read, questions } = world([mine, other])
    await before(...change(mine, 'asked-1'))
    expect(read).toEqual([['settingsApi.managed', { params: { orgId: 'asked-1' }, query: { kind: 'groups' } }]])
    expect(questions.map((q) => q.items.map((i) => i.id))).toEqual([[mine.id]])
    await before(...change(kept(), 'asked-1'))
    expect(questions.length).toBe(1)
  })

  test('what an organisation has once is asked about by every request that sets it', async () => {
    const { before, questions } = world([budget()])
    await before('orgs.timeZone.set', { params: { orgId: 'once' }, body: { timeZone: 'Asia/Kolkata' } })
    expect(questions.length).toBe(1)
  })

  test('"Change anyway" holds until the token writes it again, in this organisation only', async () => {
    const mine = kept()
    const { before, questions } = world([mine])
    await before(...change(mine, 'anyway'))
    await before(...change(mine, 'anyway'))
    expect(questions.length).toBe(1)
    await before(...change(mine, 'elsewhere'))
    expect(questions.length).toBe(2)
    const later = world([{ ...mine, mark: { ...mine.mark, at: '2026-12-31T11:59:00.000Z' } }])
    await later.before(...change(mine, 'anyway'))
    expect(later.questions.length).toBe(1)
  })

  test('Cancel keeps the request back, and the page says nothing about it', async () => {
    const mine = kept()
    const sent: string[] = []
    const { before, questions } = world([mine], false)
    const client = waitingClient({ call: async (id: string) => void sent.push(id) } as unknown as PlatformClient)
    setBeforeCall(before)
    try {
      const refused = await (client.call as unknown as (...of: unknown[]) => Promise<unknown>)(...change(mine, 'cancel')).then(() => null, (error: unknown) => error)
      expect([isHandledBySession(refused), settingsProblem(refused).silent, sent]).toEqual([true, true, []])
      // the next press asks again
      await before(...change(mine, 'cancel'))!.catch(() => {})
      expect(questions.length).toBe(2)
      await (client.call as unknown as (...of: unknown[]) => Promise<unknown>)('studio.groups.list', { params: { orgId: 'cancel' } })
      expect(sent).toEqual(['studio.groups.list'])
    } finally {
      setBeforeCall(null)
    }
  })

  test('the request goes on where nobody can be asked: the list or the dialog did not come, or the person may not change it anyway', async () => {
    const mine = kept()
    await world(new Error('away')).before(...change(mine, 'no-list'))
    await world([mine], new Error('no dialog')).before(...change(mine, 'no-dialog'))
    expect(isAgreed('no-dialog', mine)).toBe(false)
    const { before, questions } = world([{ ...mine, mayChange: false }])
    await before(...change(mine, 'may-not'))
    expect(questions).toEqual([])
  })
})

describe('what is said', () => {
  test('one group for each token, the last one first, with the kinds in the order of the platform and the names in order', () => {
    const items = [
      kept({ name: 'Group 10', at: '2026-12-31T09:00:00.000Z' }), kept({ name: 'Group 9', at: '2026-12-31T10:00:00.000Z', mayChange: false }),
      kept({ kind: 'roles', title: 'Roles', name: 'Auditor', token: 'another', at: '2026-12-31T11:00:00.000Z' }), budget(),
    ]
    const groups = groupsOf(items, 'en')
    expect(groups.map((g) => [g.token.name, g.at, g.mayChange, g.kinds.map((k) => [k.kind, k.names])])).toEqual([
      ['infra-repo', '2026-12-31T11:58:00.000Z', true, [['groups', ['Group 9', 'Group 10']], ['time-zone', []]]],
      ['another', '2026-12-31T11:00:00.000Z', true, [['roles', ['Auditor']]]],
    ])
    expect(groupsOf([kept({ mayChange: false })], 'en')[0]!.mayChange).toBe(false)
    expect(groupsOf([], 'en')).toEqual([])
  })

  test('a personal space is not called an organisation', () => {
    const { title } = KIND_WORDS['ai-use']
    expect(titleIn(title, true, i18n)).toBe('Whether your personal space uses AI at all')
    expect(titleIn(title, false, i18n)).toBe('Whether the organisation uses AI at all')
    // a newer platform may say what this page does not know yet
    expect(titleIn('Something new', true, i18n)).toBe('Something new')
    // none of them, in no personal space
    for (const { text } of SHOWN_WORDS) expect(titleIn(text, true, i18n)).not.toMatch(/organisation|colleague|admin\b/i)
  })

  test('the words of the platform are shown in the language of the page, also in a personal space', async () => {
    const { title } = KIND_WORDS['ai-use']
    i18n.addResourceBundle('de', 'translation', de)
    await i18n.changeLanguage('de')
    try {
      expect(titleIn(title, false, i18n)).toBe((de as Record<string, string>)[builtInKey(title, 'settings.')]!)
      expect(titleIn(title, true, i18n)).toBe((de as Record<string, string>)[`${builtInKey(title, 'settings.')}_personalSpace`]!)
      for (const { text } of SHOWN_WORDS) expect(titleIn(text, false, i18n)).not.toBe(text)
    } finally {
      await i18n.changeLanguage('en')
    }
  })

  const card = (items: ManagedSetting[], isAnyway = false) => render(<KeptGroupView group={groupsOf(items, 'en')[0]!} isAnyway={isAnyway} personal={false} now={NOW} onAnyway={() => {}} onForget={() => {}} />)
  const words = (html: string) => textOf(html).replaceAll(/\s+/g, ' ').trim()

  test('the card names the setting, the token and the time, and that the next run writes over a change', () => {
    expect(words(card([budget()]))).toBe('The time zone in which a day starts, also for budgets Changed by the token “infra-repo”, 2 minutes ago. A change here is written over by the next run. Change anyway Not kept in code any more')
    expect(words(card([budget()], true))).toBe('The time zone in which a day starts, also for budgets Changed by the token “infra-repo”, 2 minutes ago. You can change it here now. The next run writes over it, unless the code says the same. Not kept in code any more')
    // who may not change it is told the fact, and offered nothing
    expect(words(card([{ ...budget(), mayChange: false }]))).toBe('The time zone in which a day starts, also for budgets Changed by the token “infra-repo”, 2 minutes ago.')
  })

  test('long lists are short at first, and a name is a text and never markup', () => {
    const many = Array.from({ length: 500 }, (_, i) => kept({ name: `VARIABLE_${i}` }))
    expect(words(card(many))).toContain('VARIABLE_0, VARIABLE_1, VARIABLE_2 and 497 more')
    expect(words(card([kept({ name: '<b>x</b>' }), kept({ name: 'a/b' })]))).toContain('<b>x</b> and a/b')
    const kinds = SETTINGS_KIND_NAMES.slice(0, 6).map((kind) => kept({ kind, title: `Title of ${kind}` }))
    const html = card(kinds)
    expect([...html.matchAll(/data-kept-kind/g)].length).toBe(4)
    expect(words(html)).toContain('Show all 6')
  })

  test('the question names what would be written over', () => {
    const Frame = ({ title, description, children, actions }: SettingsDialogProps) => <>{title} {description} {children} {actions}</>
    const text = words(render(<KeptQuestionDialog Frame={Frame} question={{ items: [kept({ name: 'Reviewers' })], personal: false }} onAnswer={() => {}} />))
    expect(text).toMatch(/^This setting is kept in code Groups of people Reviewers Changed by the token “infra-repo”, .+\. The next run writes over a change that you make here\. Change it in the code too if it is to stay\. Cancel Change anyway$/)
  })

  test('"Change anyway" on the page counts for the question too', async () => {
    const mine = kept()
    agree('on-the-page', [mine])
    const { before, questions } = world([mine])
    await before(...change(mine, 'on-the-page'))
    expect(questions).toEqual([])
  })
})

test('nothing is asked for without an organisation, without the settings API, and in a step of the set-up that somebody was handed', () => {
  expect([saysIt({}, true), saysIt({}, false), saysIt(null, true), saysIt({ handedStep: { step: 'git' } }, true)]).toEqual([true, false, false, false])
})

test('of two questions at once the second is asked when the first is answered', () => {
  expect(withoutAnswered([{ id: 1 }, { id: 2 }], 1)).toEqual([{ id: 2 }])
})

test('what was agreed to is told to the card, once for each time', () => {
  let told = 0
  const stop = agreements.subscribe(() => void told++)
  const before = agreements.version()
  agree('told', [kept(), kept()])
  expect([told, agreements.version() !== before]).toEqual([1, true])
  stop()
  agree('told', [kept()])
  expect(told).toBe(1)
})

test('a page that shows its settings in several places names in each only those of the place', () => {
  const [group, zone] = [kept(), budget()]
  expect(onlyOf([group, zone], undefined)).toEqual([group, zone])
  expect(onlyOf([group, zone], ['time-zone'])).toEqual([zone])
  expect(onlyOf([group, zone], ['secrets'])).toEqual([])
})

test('"Not kept in code any more" goes on where it stopped, and what somebody else ended is done', async () => {
  const [a, b, c, d] = [kept(), kept(), kept(), kept()]
  const asked: string[] = []
  const gone = new Set<ManagedSetting>()
  const refuse = (status: number) => new PlatformApiError({ status, code: status === 404 ? 'not_found' : 'rate_limited', message: '' })
  let isLimited = true
  const unmark = async (item: ManagedSetting) => {
    asked.push(item.name!)
    if (item === b) throw refuse(404)
    if (item === c && isLimited) throw refuse(429)
  }
  await expect(forgetEach([a, b, c, d], gone, unmark)).rejects.toMatchObject({ status: 429 })
  isLimited = false
  await forgetEach([a, b, c, d], gone, unmark)
  expect(asked).toEqual([a, b, c, c, d].map((item) => item.name!))
})

test('every page that holds a kind of setting says what is kept in code', () => {
  const src = join(import.meta.dir, '../../..')
  const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => f.endsWith('.tsx') && !f.includes('__tests__'))
  const texts = files.map((f) => readFileSync(join(src, f), 'utf8'))
  const elsewhere = [...new Set(SETTINGS_KIND_NAMES.map((kind) => settingsKind(kind).page))].filter((page) => !orgSettingsRegistry.page(page))
  // the pages of the settings say it in their frame (OrgSettingsPage.tsx); these stand elsewhere
  expect(elsewhere.length).toBeGreaterThan(5)
  const tabs = readFileSync(join(src, 'specs/pages/ProjectSettingsPage.tsx'), 'utf8').match(/const KEPT_PAGES[^\n]+/)![0]
  // each entry of the company map says it itself: a person decides there whether it counts, and nothing is written over
  expect(readFileSync(join(src, 'company-map/EntryCard.tsx'), 'utf8')).toContain('{entry.inCode && <p')
  const saysItself = ['company-map']
  expect(elsewhere.filter((page) => !texts.some((t) => t.includes(`<KeptInCode page="${page}"`)) && !tabs.includes(`: '${page}'`))).toEqual(saysItself)
  // the kinds of the page of security stand in several places
  const inSecurity = SETTINGS_KIND_NAMES.filter((kind) => settingsKind(kind).page === 'security')
  const said = texts.flatMap((t) => [...t.matchAll(/<KeptInCode page="security" kinds=\{\[([^\]]+)\]\}/g)].flatMap((m) => [...m[1]!.matchAll(/'([^']+)'/g)].map((n) => n[1]!)))
  expect(said.sort()).toEqual([...inSecurity].sort())
})
