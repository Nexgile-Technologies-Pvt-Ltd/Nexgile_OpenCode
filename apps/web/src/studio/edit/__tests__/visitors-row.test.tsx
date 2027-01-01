/** "For people without an account" in the form of an agent (TLK-2): what stands there, and what a press does to the files. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { isError } from '@nexgile/agent-picture'
import { checkPackage } from '@nexgile/agent-spec/check'
import { edit, type Command } from '@nexgile/agent-spec/edit'
import { lookAt, readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import type { Json } from '@nexgile/agent-spec/schema'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { ThingForm } from '../ThingForm'
import type { Editing } from '../use-editing'
import { closeForVisitors, entryFor, nameTool, openForVisitors, visitorTools } from '../visitors'
import { VisitorsRow } from '../VisitorsRow'
import { example } from './examples'

setupI18n()
const HELP = 'agents/help.yaml'
const lamps = example('lamp-help')
const WORDS = { name: 'Help', greeting: 'Hello.', data: 'We read it.' }
const after = (files: PackageFiles, commands: readonly Command[]): PackageFiles =>
  commands.reduce((now, command) => {
    const done = edit(now, command)
    if (!done.ok) throw new Error(`${JSON.stringify(command)}: ${done.problem.message}`)
    return done.files
  }, files)
const set = (files: PackageFiles, path: (string | number)[], value?: Json, file = HELP) => after(files, [{ do: 'setField', file, path, ...(value !== undefined && { value }) }])
const agentOf = (files: PackageFiles, file = HELP) => lookAt(files, file)?.value as { chat?: { [field: string]: Json }; tools: string[] }
const modelOf = (files: PackageFiles) => readPackage(files).package.model
const toolsOf = (files: PackageFiles) => visitorTools(modelOf(files), agentOf(files))
const open = (files: PackageFiles, id = 'help') => after(files, openForVisitors(modelOf(files), id, agentOf(files, `agents/${id}.yaml`), WORDS, 'Europe/Berlin'))
const close = (files: PackageFiles) => after(files, closeForVisitors('help', agentOf(files)))
const mistakes = (files: PackageFiles) => checkPackage(files).findings.filter(isError).map(({ code, path }) => `${code} ${path.join('.')}`)
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/[\s  ]+/g, ' ')
const in18n = (node: React.ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const formOf = (files: PackageFiles, more: Partial<Editing> = {}, file = HELP) => {
  const editing = { files, model: modelOf(files), findings: checkPackage(files).findings, isLocked: false, others: { ask: () => {} }, groupsOn: new Set(['cht']), run: () => null, ...more } as unknown as Editing
  return in18n(<ThingForm editing={editing} file={file} path={[]} title="Help" onOpen={() => {}} onNew={() => {}} onRenamed={() => {}} />)
}
/** The agent as it was before somebody thought of visitors. */
const before = set(lamps, ['chat'])

describe('the switch', () => {
  test('is offered where the group is on, and shows what a package has in any case', () => {
    expect(formOf(before)).toContain('data-visitors="off"')
    expect(textOf(formOf(before))).toContain('For people without an account On a page with a link, in a window on your website, or for agents of others')
    expect(formOf(before, { groupsOn: new Set() })).not.toContain('data-visitors')
    const html = formOf(lamps, { groupsOn: new Set() })
    expect(html).toContain('data-visitors="on"')
    expect(textOf(html)).toContain('4 tools for visitors. The window speaks: English and German')
    // it has a row of its own, and stands not a second time inside of the talk
    expect(html).not.toContain('data-field="chat.public"')
    expect(formOf(lamps, {}, 'workflows/service.yaml')).not.toContain('data-visitors')
  })

  test('makes an agent whose package is right at once, except for what only a person can say', () => {
    const files = open(before)
    expect(agentOf(files).chat).toEqual({
      open_to: ['role:visitor'], time_zone: 'Europe/Berlin', keep: '30d', max_turns: 40, budget: { money: { amount: '0.50', currency: 'EUR' } },
      // the parcel has a person and no address: how somebody proves that it is theirs, a person says
      public: { tools: [{ use: 'read:search-help' }, { use: 'read:get-order', proof: { email: 'email' } }, { use: 'rule:sending-costs' }], texts: { en: WORDS } },
    })
    expect(mistakes(files)).toEqual(['PUBLIC_TOOL tools.2'])
    const parcel = toolsOf(files)[2]!
    expect(parcel).toMatchObject({ use: 'read:get-parcel', way: 'not_named', isNever: false, personal: ['customerNumber'] })
    expect(parcel.can.number[0]).toBe('customerNumber')
    const whole = after(files, nameTool('help', agentOf(files), parcel, entryFor(parcel, 'number', ['en'], () => 'Your customer number')))
    expect(mistakes(whole)).toEqual([])
    expect(checkPackage(whole).ok).toBe(true)
  })

  test('keeps what a talk has already, and who may have it instead of visitors is asked when it is switched off', () => {
    const chat = { open_to: ['role:employee'], time_zone: 'Europe/Vienna', keep: '7d', max_turns: 12, budget: { money: { amount: '0.20', currency: 'CHF' } }, history: { last: 3 } }
    const files = open(set(before, ['chat'], chat))
    expect(agentOf(files).chat).toMatchObject({ ...chat, open_to: ['role:visitor'] })
    const closed = close(files)
    expect(agentOf(closed).chat).toEqual({ time_zone: 'Europe/Vienna', keep: '7d', max_turns: 12, budget: { money: { amount: '0.20', currency: 'CHF' } }, history: { last: 3 } })
    expect(mistakes(closed).some((one) => one.endsWith('chat.open_to'))).toBe(true)
  })

  test('off and on again leaves the file as it was', () => {
    expect(agentOf(close(open(before)))).toEqual(agentOf(before))
    // people of the company whom somebody has written there by hand stay
    const both = set(open(before), ['chat', 'open_to'], ['role:employee'])
    expect(agentOf(close(set(both, ['chat', 'keep'], '9d'))).chat).toMatchObject({ open_to: ['role:employee'] })
  })

  test('says the first mistake while it is shut, and is shut off while nothing can be changed', () => {
    const files = open(before)
    expect(textOf(formOf(files))).toContain('&quot;tools&quot; of &quot;public&quot; does not say that they may have &quot;read:get-parcel&quot;')
    expect(formOf(lamps, { isLocked: true })).toMatch(/data-visitors="on".*role="switch" aria-checked="true"[^>]*disabled=""/s)
  })
})

describe('the tools', () => {
  test('are those of the agent, with what each one can prove', () => {
    expect(toolsOf(lamps).map(({ use, way, field }) => `${use} ${way} ${field}`)).toEqual(['read:search-help everybody ', 'read:get-order email email', 'read:get-parcel number customerNumber', 'rule:sending-costs everybody '])
    expect(toolsOf(lamps)[2]!.asks).toEqual({ en: 'Your customer number', de: 'Ihre Kundennummer' })
    // a rule and a search have nothing to prove
    expect(toolsOf(lamps)[3]!.can).toEqual({ email: [], number: [] })
    expect(toolsOf(lamps)[0]!.can.email).toEqual([])
  })

  test('one that the agent has no more stays until somebody takes it out, and an action is for no visitor', () => {
    const less = set(lamps, ['tools'], ['read:search-help', 'action:open-gate', 'rule:sending-costs'])
    const tools = toolsOf(less)
    expect(tools.map(({ use, inAgent, isNever, way }) => [use, inAgent, isNever, way])).toEqual([
      ['read:search-help', 0, false, 'everybody'], ['action:open-gate', 1, true, 'not_named'], ['rule:sending-costs', 2, false, 'everybody'], ['read:get-order', null, false, 'email'], ['read:get-parcel', null, false, 'number'],
    ])
    const gone = after(less, nameTool('help', agentOf(less), tools[3]!, null))
    expect((agentOf(gone).chat!.public as { tools: { use: string }[] }).tools.map(({ use }) => use)).toEqual(['read:search-help', 'read:get-parcel', 'rule:sending-costs'])
  })

  test('another way takes the field that fits, and words that were written stay', () => {
    const [, order, parcel] = toolsOf(lamps)
    expect(entryFor(order!, 'everybody', ['en'], () => '')).toEqual({ use: 'read:get-order' })
    expect(entryFor(parcel!, 'number', ['en', 'de'], () => 'never')).toEqual({ use: 'read:get-parcel', proof: { number: 'customerNumber', asks: { en: 'Your customer number', de: 'Ihre Kundennummer' } } })
    expect((entryFor(order!, 'number', ['de'], (language) => `ask ${language}`) as { proof: { asks: Json } }).proof.asks).toEqual({ de: 'ask de' })
  })

  test('a half-written file is no reason to fall over', () => {
    for (const value of [null, 'yes', 3, [], {}, { tools: 'all' }, { tools: [null, 3, {}, { use: 7 }, { use: 'nothing' }, { use: 'read:gone', proof: [] }], texts: 'x' }, { texts: { en: null } }] as Json[]) {
      const files = set(lamps, ['chat', 'public'], value)
      const html = formOf(files)
      expect(html).toContain('data-visitors="on"')
      expect(() => in18n(<VisitorsRow id="help" title="Help" agent={agentOf(files)} files={files} model={{}} disabled={false} findings={[]} onRun={() => {}}>{null}</VisitorsRow>)).not.toThrow()
    }
  })
})
