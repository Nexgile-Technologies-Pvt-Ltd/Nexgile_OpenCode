/**
 * One bar for a document (PGE-2): where each registered action stands in the frame of a document, for each kind of document and each
 * role; the groups of the menu; what is waited for in the panel; and when "/" in the text opens the list. The keys, the
 * waiting and the failures need a browser: `apps/web/e2e/specs/specs-document-bar.e2e.ts`.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import { SPECS_ROLES, type SpecsRole } from '@nexgile/platform-client'
import { N, SPEC_DOCUMENT_KINDS, specSchema } from '@nexgile/spec-editor'
import { ALLOWED, en, i18n, render, textOf } from '../../__tests__/fixtures'
import { PageCasesProvider } from '../../depth/use-page-cases'
import { closeAlert, closedAlerts, resetClosedAlerts } from '../closed-alerts'
import { ALERTS_SHOWN, DocumentAlerts, type DocumentAlert } from '../DocumentAlerts'
import { DocumentMenu, DocumentMenuContext, menuGroups, type DocumentMenuEntry } from '../document-menu'
import { DocumentPageBar } from '../DocumentPageBar'
import { PageList } from '../page-list'
import { PhaseLine, type Phase } from '../PhaseLine'
import { actionsAt, DOCUMENT_ACTION_PLACES, DOCUMENT_MENU_GROUPS, registerSpecDocumentAction, type DocumentActionPlace, type SpecDocumentAction, type SpecDocumentContext } from '../registries'
import { queryAt, slashAfter, slashTypedBy } from '../slash-query'

const ctx = (overrides: Partial<SpecDocumentContext> = {}): SpecDocumentContext => ({
  orgId: 'o1', projectId: 'p1', specId: 's1', documentId: 'd1', kind: 'requirements', editor: null, selection: { from: 1, to: 5, text: 'Some' }, allowed: ALLOWED.owner, mode: 'editing', ...overrides,
})

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})
const register = (action: Partial<SpecDocumentAction> & { id: string }) => {
  cleanups.push(registerSpecDocumentAction({ labelKey: 'specs.editor.outline.title', visible: () => true, run: () => undefined, placement: 'toolbar', ...action }))
}

type Shown = Record<DocumentActionPlace, string[]>
interface Registered {
  actions: Array<{ id: string; place?: DocumentActionPlace; group?: string; labelKey: string; menuKey?: string; hasIcon: boolean }>
  shown: Shown[]
  problems: string[]
}

const OF_A_SPEC = ['requirements', 'bugfix', 'design', 'tasks', 'contract']
const MODE_OF: Record<SpecsRole, SpecDocumentContext['mode']> = { owner: 'editing', admin: 'editing', editor: 'editing', commenter: 'suggesting', viewer: 'viewing' }
const CASES = SPEC_DOCUMENT_KINDS.flatMap((kind) => [
  ...SPECS_ROLES.map((role) => ({ who: role as string, ctx: ctx({ kind, specId: OF_A_SPEC.includes(kind) ? 's1' : null, name: kind === 'product' ? 'product' : null, allowed: ALLOWED[role], mode: MODE_OF[role] }) })),
  { who: 'reads', ctx: ctx({ kind, specId: OF_A_SPEC.includes(kind) ? 's1' : null, allowed: ALLOWED.owner, mode: 'viewing' }) },
  { who: 'without agent', ctx: ctx({ kind, specId: OF_A_SPEC.includes(kind) ? 's1' : null, allowed: ALLOWED.owner, mode: 'editing', withoutAgent: true }) },
  { who: 'guest', ctx: ctx({ kind, specId: OF_A_SPEC.includes(kind) ? 's1' : null, allowed: ALLOWED.commenter, mode: 'suggesting', shared: true, guest: true }) },
])

/** What the app registers does so only where there is a window, so it is asked for in a process of its own. */
function registered(): Registered {
  const { stdout, stderr, success } = Bun.spawnSync([process.execPath, join(import.meta.dir, 'fixtures/registered-actions.ts')], { stdin: Buffer.from(JSON.stringify(CASES.map((one) => one.ctx))) })
  if (!success) throw new Error(stderr.toString())
  return JSON.parse(stdout.toString()) as Registered
}
const app = registered()
const shownTo = (who: string) => CASES.flatMap((one, index) => (one.who === who ? [{ kind: one.ctx.kind, ...app.shown[index]! }] : []))

describe('the actions of the app', () => {
  test('each of them names its place, and what is drawn with it: a picture, and words that exist', () => {
    expect(app.actions.length).toBeGreaterThan(30)
    expect(app.actions.filter((action) => !action.place).map((action) => action.id)).toEqual([])
    expect(app.actions.filter((action) => action.place !== 'panel' && !action.hasIcon).map((action) => action.id)).toEqual([])
    expect(app.actions.flatMap((action) => [action.labelKey, action.menuKey ?? action.labelKey]).filter((key) => !i18n.exists(key))).toEqual([])
    expect(app.problems).toEqual([])
  })

  test('at most two stand in the bar, for every kind of document and every role', () => {
    const inBar = app.shown.map((shown, index) => ({ kind: CASES[index]!.ctx.kind, who: CASES[index]!.who, bar: shown.bar }))
    // the other one is the page's own: Connections
    expect(inBar.filter(({ bar }) => bar.length > 1)).toEqual([])
    // and nothing but this one ever does
    expect([...new Set(inBar.flatMap(({ bar }) => bar))]).toEqual(['shares.share'])
  })

  test('at selected text four at most are in sight, the rest is behind More', () => {
    expect(app.actions.filter((action) => action.place === 'selection').map((action) => action.id).sort()).toEqual([
      'agent.add-to-chat', 'agent.ask', 'comments.new', 'design-docs.link-code-selection', 'design-docs.link-design-selection', 'do-not-touch.mark', 'insert-ears-selection', 'items.from-text', 'sources.add-selection',
    ])
  })

  test('a viewer is offered nothing that would change the document, nor is somebody who only reads it now', () => {
    for (const { kind, slash, menu, selection } of shownTo('viewer')) {
      expect({ kind, slash, menu: menu.filter((id) => id !== 'doc-files.download' && id !== 'repo.download'), selection }).toEqual({ kind, slash: [], menu: [], selection: ['agent.add-to-chat'] })
    }
    // a source stands beside the text, not in it, so it can be added while somebody reads
    for (const { kind, slash } of shownTo('reads')) expect({ kind, slash: slash.filter((id) => id !== 'sources.add-toolbar') }).toEqual({ kind, slash: [] })
  })

  test('a guest may comment, and gets nothing of the project: no Share, no connections, no agent', () => {
    for (const shown of shownTo('guest')) expect({ ...shown, menu: shown.menu.filter((id) => id !== 'doc-files.download') }).toEqual({ kind: shown.kind, bar: [], menu: [], slash: [], selection: ['comments.new'], panel: [] })
  })

  test('where the organisation keeps the agent from its guests nothing asks it, and all else is there', () => {
    const owner = shownTo('owner')
    for (const [i, { kind, ...shown }] of shownTo('without agent').entries()) {
      const { kind: same, ...all } = owner[i]!
      expect(kind).toBe(same)
      const lost = Object.fromEntries(Object.entries(all).map(([place, ids]) => [place, ids.filter((id) => !shown[place as DocumentActionPlace].includes(id))]))
      expect(Object.values(lost).flat().filter((id) => !/^agent\.|^tests\.draft$|^drawings\.make/.test(id))).toEqual([])
      expect(Object.values(shown).flat().filter((id) => id !== 'agent.chat' && /^agent\.|^tests\.draft$|^drawings\.make/.test(id))).toEqual([])
      expect(lost.selection).toContain('agent.add-to-chat')
    }
  })

  test('who writes the document may add to it, whoever may comment on it comments', () => {
    for (const role of ['owner', 'admin', 'editor']) {
      for (const { kind, slash } of shownTo(role)) {
        if (kind === 'contract') expect(slash).toEqual([])
        else expect(slash).toEqual(expect.arrayContaining([...(kind === 'knowledge' ? [] : ['attachments.insert-image']), 'tables.insert', 'design-docs.mention']))
      }
    }
    for (const role of ['owner', 'admin', 'editor', 'commenter', 'guest']) for (const { selection } of shownTo(role)) expect(selection).toContain('comments.new')
  })

  test('a work item is made from the text of a spec, by those who may write one', () => {
    const makers = (role: string) => shownTo(role).filter(({ selection }) => selection.includes('items.from-text')).map(({ kind }) => kind as string)
    expect(makers('editor').sort()).toEqual([...OF_A_SPEC].sort())
    expect([...makers('commenter'), ...makers('viewer'), ...makers('guest')]).toEqual([])
  })
})

describe('a place', () => {
  const report = () => undefined

  test('an action that names none goes into the menu, never into the bar', () => {
    register({ id: 'x.plain' })
    register({ id: 'x.at-text', placement: 'selection' })
    const html = render(<DocumentPageBar bar={{ title: 'Basket' }} ctx={ctx()} />)
    expect(html).not.toContain('x.plain')
    expect(html).toContain('data-page-bar-menu')
    const all = [{ id: 'x.plain', labelKey: 'a', placement: 'toolbar' as const, visible: () => true, run: () => undefined }]
    expect(DOCUMENT_ACTION_PLACES.filter((place) => actionsAt(all, place, ctx(), report).length > 0)).toEqual(['menu'])
  })

  test('one that does not exist is refused, and so is an action that stands nowhere', () => {
    expect(() => register({ id: 'x.a', place: 'top' as never })).toThrow('has no place "top"')
    expect(() => register({ id: 'x.b', placement: undefined })).toThrow('needs placement')
    register({ id: 'x.c', placement: undefined, place: 'bar' })
  })

  test('the bar holds two buttons in their order, however many ask for it', () => {
    for (const [id, order] of [['x.third', 30], ['x.second', 20], ['x.first', 10]] as const) register({ id, order, place: 'bar' })
    const html = render(<DocumentPageBar bar={{ title: 'Basket' }} ctx={ctx()} />)
    expect([...html.matchAll(/data-document-action="([^"]+)"/g)].map((match) => match[1])).toEqual(['x.first', 'x.second'])
  })

  test('while the cases of the page are on their way, its buttons keep their place: their marks may push one of them into the menu', () => {
    const client = { call: () => new Promise<never>(() => {}) }
    const within = (kind: 'requirements' | 'tasks') => {
      const here = { ...ctx(), kind, guest: true as const }
      return render(<PageCasesProvider client={client} ctx={here} editor={null}><DocumentPageBar bar={{ title: 'Basket' }} ctx={here} /></PageCasesProvider>)
    }
    expect([within('requirements'), within('tasks')].map((html) => html.includes('data-answer-waits="beside"'))).toEqual([true, false])
  })

  test('an action at selected text needs selected text', () => {
    const at = { id: 'x.at', labelKey: 'a', place: 'selection' as const, visible: () => true, run: () => undefined }
    expect(actionsAt([at], 'selection', ctx(), report)).toEqual([at])
    expect(actionsAt([at], 'selection', ctx({ selection: null }), report)).toEqual([])
  })

  test('without a document, as on Impact, the bar has no button of one', () => {
    register({ id: 'x.first', place: 'bar' })
    expect(render(<DocumentPageBar bar={{ title: 'Basket' }} />)).not.toContain('data-document-action')
  })
})

describe('the menu', () => {
  const entry = (id: string, group: DocumentMenuEntry['group'], more: Partial<DocumentMenuEntry> = {}) => ({ id, label: id, group, onSelect: () => undefined, ...more }) as DocumentMenuEntry

  test('its groups always stand in the same order, whoever came first, and an empty one is not there', () => {
    const groups = menuGroups([entry('delete', 'danger'), entry('word', 'take'), entry('mode', 'work'), entry('draft', 'agent')], (group) => en(`specs.frame.menu.${group}`))
    expect(groups.map((group) => group.id)).toEqual(['work', 'agent', 'take', 'danger'])
    expect(groups.map((group) => group.label)).toEqual(['Work on it', 'Agent', 'Take it with you', 'Danger'])
    expect(DOCUMENT_MENU_GROUPS.at(-1)).toBe('danger')
  })

  test('in a group the lower number is first, the actions of the features come after, in the order they came', () => {
    const [work] = menuGroups([entry('feature', 'work'), entry('later', 'work', { order: 50 }), entry('first', 'work', { order: 10 }), entry('another', 'work')], String)
    expect(work!.entries.map((one) => one && one.id)).toEqual(['first', 'later', 'feature', 'another'])
  })

  test('what a component gave is there until it goes; a press runs what it drew last', () => {
    const menu = new DocumentMenu()
    let heard = 0
    menu.subscribe(() => heard++)
    const ran: string[] = []
    menu.give('rename', [entry('rename', 'place', { onSelect: () => void ran.push('old') })])
    menu.give('delete', [entry('delete', 'danger')])
    expect(heard).toBe(2)
    // the same words with another press: nobody has to draw again
    menu.give('rename', [entry('rename', 'place', { onSelect: () => void ran.push('new') })])
    expect(heard).toBe(2)
    void menu.now('rename')!.onSelect!('pointer' as never)
    expect(ran).toEqual(['new'])
    menu.give('rename', [entry('rename', 'place', { notNow: 'Locked' })])
    expect(heard).toBe(3)
    menu.give('rename', [])
    expect([menu.list().map((one) => one.id), menu.now('rename')]).toEqual([['delete'], undefined])
  })

  test('without an entry there are no three dots', () => {
    expect(render(<DocumentPageBar bar={{ title: 'Basket' }} ctx={ctx()} />)).not.toContain('data-page-bar-menu')
    const menu = new DocumentMenu()
    menu.give('rename', [entry('rename', 'place')])
    expect(render(<DocumentMenuContext.Provider value={menu}><DocumentPageBar bar={{ title: 'Basket' }} /></DocumentMenuContext.Provider>)).toContain('data-page-bar-menu')
  })
})

describe('what waits for the person', () => {
  const alert = (id: string, weight: number, more: Partial<DocumentAlert> = {}): DocumentAlert => ({ id, weight, kind: 'info', title: `The ${id}`, text: 'Something to do.', main: { label: 'Do it', onPress: () => undefined }, ...more })

  test('the heaviest two are drawn, a button opens the others; nothing waits, nothing is drawn', () => {
    const list = new PageList<DocumentAlert>()
    // only the place where a screen reader hears of the next one
    expect(render(<DocumentAlerts tab="agent" list={list} />)).toBe('<p role="status" class="sr-only" data-aside="" data-alerts-said=""></p>')
    list.give('one', [alert('light', 10), alert('heavy', 100)])
    list.give('two', [alert('middle', 50), alert('lightest', 1)])
    const html = render(<DocumentAlerts tab="agent" list={list} />)
    expect([...html.matchAll(/data-document-alert="([^"]+)"/g)].map((match) => match[1])).toEqual(['heavy', 'middle'])
    expect(ALERTS_SHOWN).toBe(2)
    expect(html).toContain('data-document-alerts-more="2"')
    expect(textOf(html)).toContain(en('specs.frame.moreAlerts', { count: 2 }))
  })

  test('while one of them still asks whether it has a card, what stands below waits for it, and is told when it knows', () => {
    const list = new PageList<DocumentAlert>()
    const waits = () => render(<DocumentAlerts tab="agent" list={list} />).includes('data-answer-waits=""')
    let told = 0
    list.subscribe(() => void told++)
    list.give('one', [], true)
    list.give('two', [alert('light', 10)])
    expect([waits(), list.list().length, told]).toEqual([true, 1, 2])
    list.give('one', [], true)
    expect(told).toBe(2)
    list.give('one', [])
    expect([waits(), list.list().length, told]).toEqual([false, 1, 3])
  })

  test('a card that somebody closed stays closed in this browser, for this person; a storage that fails loses nothing else', () => {
    const kept = new Map<string, string>()
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }
    resetClosedAlerts()
    closeAlert('ann', 'locked:1', storage)
    closeAlert('ann', 'locked:1', storage)
    resetClosedAlerts()
    expect(closedAlerts('ann', storage)).toEqual(['locked:1'])
    expect(closedAlerts('ben', storage)).toEqual([])
    for (let n = 0; n < 250; n++) closeAlert('ann', `one:${n}`, storage)
    resetClosedAlerts()
    const last = closedAlerts('ann', storage)
    expect([last.length, last.at(-1), last.includes('locked:1')]).toEqual([200, 'one:249', false])
    resetClosedAlerts()
    kept.set('nexgile.specs.closedAlerts:eve', '{"not": "a list"}')
    expect(closedAlerts('eve', storage)).toEqual([])
    resetClosedAlerts()
    const broken = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('full') } }
    closeAlert('ann', 'x', broken)
    expect(closedAlerts('ann', broken)).toEqual(['x'])
    resetClosedAlerts()
  })
})

describe('the line of the phases', () => {
  const phase = (id: string, more: Partial<Phase> = {}): Phase => ({ id, name: id, href: `/s/${id}`, isCurrent: false, ...more })

  test('says which one is open and which are approved, and each other one is a link', () => {
    const html = render(<PhaseLine phases={[phase('requirements', { isDone: true }), phase('design', { isCurrent: true }), phase('tasks')]} />)
    expect([...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((match) => match[1])).toEqual(['/s/requirements', '/s/tasks'])
    expect(html).toMatch(/aria-current="page"[^>]*><span>design<\/span>/)
    expect(textOf(html)).toContain(`requirements ${en('specs.approvals.state.approved')}`)
  })

  test('a link says which step it is: the menu has a link "Requirements" too, to those of all specs', () => {
    const html = render(<PhaseLine phases={[phase('requirements', { title: 'requirements.md' }), phase('design'), phase('orders.yaml', { isPart: true }), phase('tasks', { title: 'tasks.md' })]} />)
    const said = [...html.matchAll(/<a [^>]*>/g)].map(([link]) => /aria-description="([^"]*)"/.exec(link)?.[1] ?? null)
    expect(said).toEqual(['Step 1 of this spec, requirements.md', 'Step 2 of this spec', null, 'Step 3 of this spec, tasks.md'])
  })

  test('a document without phases has no line, and an API contract is named as a part of the design', () => {
    expect(render(<PhaseLine phases={[]} />)).toBe('')
    const html = render(<PhaseLine phases={[phase('design'), phase('orders.yaml', { isCurrent: true, isPart: true })]} />)
    expect(html).toMatch(/<li data-phase="orders\.yaml" data-part="">/)
    expect(html).toMatch(/aria-current="page"[^>]*><span>orders\.yaml<\/span>/)
  })
})

describe('"/" in the text', () => {
  const schema = specSchema('requirements')
  /** A state with the caret at `|` of the only paragraph. */
  const at = (text: string) => {
    const caret = text.indexOf('|')
    const plain = text.replace('|', '')
    const doc = schema.node(N.doc, null, [schema.node(N.paragraph, null, plain === '' ? [] : [schema.text(plain)])])
    const state = EditorState.create({ schema, doc })
    return state.apply(state.tr.setSelection(TextSelection.create(doc, 1 + caret)))
  }
  const type = (state: EditorState, text: string) => state.tr.insertText(text)

  test('opens the list at the start of a line and after a space, not in a word, a path or an address', () => {
    expect(slashTypedBy(type(at('|'), '/'))).toBe(1)
    expect(slashTypedBy(type(at('A basket |here'), '/'))).toBe(10)
    for (const text of ['and|or', 'src/|', 'https:|']) expect([text, slashTypedBy(type(at(text), '/'))]).toEqual([text, null])
    expect(slashTypedBy(type(at('A basket |'), 'x'))).toBeNull()
  })

  test('a "/" that was pasted with more, or that somebody else typed, opens nothing', () => {
    expect(slashTypedBy(type(at('A basket |here'), 'a /'))).toBeNull()
    expect(slashTypedBy(type(at('A basket |here'), '/').setMeta(ySyncPluginKey, { isChangeOrigin: true }))).toBeNull()
    const code = at('A basket |here')
    expect(slashTypedBy(code.tr.addStoredMark(schema.marks[N.code]!.create()).insertText('/'))).toBeNull()
  })

  test('what follows it is searched for until the caret leaves, a second "/" or a space right after it', () => {
    const typed = (text: string) => queryAt(at(text), text.indexOf('/') + 1)
    expect(typed('Add /|')).toBe('')
    expect(typed('Add /insert ta|')).toBe('insert ta')
    expect(typed('Add /ins|ert')).toBe('ins')
    for (const text of ['Add / |', 'Add /a/|', 'Ad|d /table', `Add /${'x'.repeat(41)}|`]) expect([text, typed(text)]).toEqual([text, null])
  })

  test('it stays while others write: their change comes as the whole document in the place of itself, with the caret at its place', () => {
    /** `text` with the caret at `|`, put in the place of all of `state` as the collaboration does it. */
    const become = (state: EditorState, text: string, origin = true) => {
      const next = at(text)
      const tr = state.tr.replaceWith(0, state.doc.content.size, next.doc.content)
      return tr.setSelection(TextSelection.create(tr.doc, next.selection.from)).setMeta(origin ? ySyncPluginKey : 'other', { isChangeOrigin: true })
    }
    const state = at('Add /ins|')
    const asked = { at: 5, query: 'ins' }
    const after = (tr: Transaction) => slashAfter(tr, state.apply(tr), asked)
    expect(after(become(state, 'Add /ins|'))).toEqual(asked)
    expect(after(become(state, 'Please add /ins|'))).toEqual({ at: 12, query: 'ins' })
    // their words took the "/" away, or came into the middle of it, or the caret is elsewhere
    for (const text of ['Add |', 'Add /in here s|', 'Add /tins|', '|Add /ins', 'ns|']) expect([text, after(become(state, text))]).toEqual([text, null])
    // an own change that replaces everything is no such case
    expect(after(become(state, 'Add /ins|', false))).toBeNull()
    // and what the person types goes on
    expect(after(type(state, 'e'))).toEqual({ at: 5, query: 'inse' })
    expect(after(state.tr.insertText('Please ', 1))).toEqual({ at: 12, query: 'ins' })
    expect(after(state.tr.delete(4, 9))).toBeNull()
  })
})
