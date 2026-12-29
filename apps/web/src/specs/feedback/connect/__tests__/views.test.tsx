/**
 * The cards of the page Connect (BTN-3) with the real English strings: what each person may see and press, what is said while nothing was
 * heard yet, what is locked while a press is answered, and that no word of somebody outside becomes a part of the page.
 */
import { createRef } from 'react'
import { describe, expect, test } from 'bun:test'
import { LABELS } from '@nexgile/feedback-button/language'
import { WORDS } from '@nexgile/feedback-button/words'
import { PLAIN_LOOK } from '@nexgile/platform-client'
import { en, render, textOf } from '../../../__tests__/fixtures'
import { uuid } from '../../__tests__/fixtures'
import { CannotSend, senderWithoutAddress } from '../CannotSend'
import { CoworkCard, type CoworkCardProps } from '../CoworkCard'
import { linesFor, NO_KEY } from '../model'
import { requestOf } from '../OtherWays'
import { SenderSettings, type SenderSettingsProps } from '../SenderSettings'
import { TwoLines, type TwoLinesProps } from '../TwoLines'
import { WhereItRuns, type WhereItRunsProps } from '../WhereItRuns'
import { KEY, NOW, ORIGIN, sender, SENDER_ID, sentTest } from './fixtures'

const SCRIPT = '<script>alert(1)</script>'
const noop = () => {}
/** The attributes `data-connect-…` of what can be pressed. */
const presses = (markup: string) => [...markup.matchAll(/<(?:button|a)\b[^>]*?\bdata-connect-([a-z-]+)=/g)].map(([, name]) => name)
const tagOf = (markup: string, name: string) => new RegExp(`<\\w+[^>]*\\bdata-connect-${name}=[^>]*>`).exec(markup)?.[0] ?? ''

describe('people cannot send', () => {
  const item = { id: uuid('a17e', 1), key: 'SHOP-7', title: 'Add the feedback button to Shop', status: 'done' as const, open: false }
  const silent = sender({ addresses: [], workItem: item })
  const said = (...senders: ReturnType<typeof sender>[]) => render(<CannotSend senders={senders} orgSlug="acme" projectKey="SHOP" now={NOW} />)

  test('the button was asked for and nobody said where the application runs: one press leads there', () => {
    const markup = said(sender({ id: uuid('a5e4', 2), workItem: item }), silent)
    expect(textOf(markup)).toBe('Nobody can send with your feedback button yet: it needs to know where your application runs. Enter the address')
    expect(markup).toContain(`href="/o/acme/specs/SHOP/feedback/connect?sender=${SENDER_ID}"`)
  })

  test('an address that was refused comes first: it is one press away', () => {
    const markup = said(silent, sender({ id: uuid('a5e4', 2), refusedFrom: 'https://new.shop.example', refusedAt: '2027-01-14T11:58:00.000Z' }))
    expect(markup).toContain('data-desk-refused="https://new.shop.example"')
    expect(markup).not.toContain('data-sender-without-address')
  })

  test('nothing is said of one that sends, that is switched off, that a server of the application signs for, or that nobody had built', () => {
    const others = [sender({ workItem: item }), sender({ addresses: [], workItem: item, enabled: false }), sender({ addresses: [], workItem: item, secretMadeAt: '2027-01-14T09:00:00.000Z' }), sender({ addresses: [] })]
    expect(senderWithoutAddress(others)).toBeUndefined()
    expect(said(...others)).toBe('')
    expect(said()).toBe('')
  })
})

describe('Let Cowork add it', () => {
  const card = (o: Partial<CoworkCardProps> = {}) =>
    render(<CoworkCard workItem={null} itemHref={(key) => `/items/${key}`} hasRepository repositoriesHref="/settings/repositories" mayChange busy={null} started={null} prompt={null} promptRef={createRef<HTMLPreElement>()} problem={null} onAdd={noop} onPrompt={noop} {...o} />)

  test('is marked as the easiest, and has both ways', () => {
    const markup = card()
    expect(textOf(markup)).toContain('Let Cowork add it Easiest')
    expect(textOf(markup)).toContain('Add the button with Cowork')
    expect(presses(markup)).toEqual(['cowork', 'prompt'])
  })
  test('without a repository it says what to connect first; the text for another agent is there all the same', () => {
    const mine = card({ hasRepository: false })
    expect(textOf(mine)).toContain('Connect the repository of your application first. Cowork opens its pull request there.')
    expect(presses(mine)).toEqual(['repository', 'prompt'])
    expect(mine).toContain('href="/settings/repositories"')
    // who may not connect one reads who can, and gets no link that ends at a closed door
    const editor = card({ hasRepository: false, repositoriesHref: null })
    expect(textOf(editor)).toContain('First somebody who manages this project’s repositories has to connect the one of your application.')
    expect(presses(editor)).toEqual(['prompt'])
    // while it is not known, nothing is said about it
    expect(presses(card({ hasRepository: null }))).toEqual(['cowork', 'prompt'])
  })
  test('while it prepares, a second press does nothing', () => {
    const markup = card({ busy: 'item' })
    expect(tagOf(markup, 'cowork')).toMatch(/disabled=""/)
    expect(textOf(markup)).toContain('Preparing…')
    expect(tagOf(markup, 'prompt')).not.toContain('disabled=""')
  })
  const workItem = { id: uuid('9e62', 7), key: 'SHOP-7', title: `Add the button ${SCRIPT}`, status: 'ready', open: true }
  test('names the work item that is there, and still offers the start, for nothing ran yet', () => {
    const markup = card({ workItem })
    expect(markup).toContain('href="/items/SHOP-7"')
    expect(textOf(markup)).toContain(`SHOP-7 Add the button ${SCRIPT}`)
    expect(markup).not.toContain('<script>')
    expect(textOf(markup)).toContain('Let Cowork add it Ready')
    expect(textOf(markup)).toContain('Nothing runs before you start it.')
    expect(presses(markup)).toEqual(['cowork', 'prompt'])
  })
  test('while the button is being added, the large button leads to the item', () => {
    const just = card({ workItem, started: 'SHOP-7' })
    expect(textOf(just)).toContain('The run has started. SHOP-7')
    for (const markup of [just, ...['in_progress', 'in_review', 'blocked'].map((status) => card({ workItem: { ...workItem, status } }))]) {
      expect(presses(markup)).toEqual(['follow', 'prompt'])
      expect(textOf(markup)).toContain('The button is being added.')
      expect(textOf(markup)).toContain('Open SHOP-7')
      expect(textOf(markup)).not.toContain('Add the button with Cowork')
    }
    expect(textOf(card({ workItem: { ...workItem, status: 'in_review' }, hasRepository: false }))).not.toContain('Connect the repository')
    // the run of another button's item says nothing about this one
    expect(presses(card({ workItem, started: 'SHOP-8' }))).toEqual(['cowork', 'prompt'])
  })
  test('once it is there, adding it is offered quietly; after a canceled item it is as if there were none', () => {
    const done = card({ workItem: { ...workItem, status: 'done', open: false } })
    expect(textOf(done)).toContain('Let Cowork add it Done')
    expect(textOf(done)).toContain('The button was added with this work item.')
    expect(textOf(done)).toContain('Add it to another repository')
    expect(textOf(done)).not.toContain('Add the button with Cowork')
    const canceled = card({ workItem: { ...workItem, status: 'canceled', open: false } })
    expect(textOf(canceled)).toContain('Let Cowork add it Easiest')
    expect(textOf(canceled)).toContain('Add the button with Cowork')
    expect(textOf(canceled)).toContain('(Canceled)')
  })
  test('a browser that does not copy: the text stands there, to be copied by hand', () => {
    const markup = card({ prompt: { text: `Add ${SCRIPT}` } })
    expect(textOf(markup)).toContain('The text is selected')
    expect(textOf(markup)).toContain(`Add ${SCRIPT}`)
    expect(markup).toContain('tabindex="0"')
    expect(textOf(card({ prompt: 'copied' }))).toContain('Copied. Paste it into any coding agent that has your code.')
  })
  test('a Viewer sees the way, who can take it, and nothing to press', () => {
    const markup = card({ mayChange: false, hasRepository: null })
    expect(presses(markup)).toEqual([])
    expect(textOf(markup)).toContain('Editors, Admins and Owners of the project see the key and can set this up.')
  })
})

describe('Where does your application run?', () => {
  const card = (o: Partial<WhereItRunsProps> = {}) =>
    render(<WhereItRuns sender={sender()} now={NOW} address={{ typed: '', problem: null }} fieldRef={createRef<HTMLInputElement>()} busy={false} onLater={null} allowed={null} onAddress={noop} onAddAddress={noop} onAllow={noop} {...o} />)
  const at = '2027-01-14T11:58:00.000Z'

  test('is asked until somebody said it; then the addresses stand there, and one more is a press away', () => {
    const empty = card({ sender: null })
    expect(textOf(empty)).toContain('Where does your application run?')
    // before anybody pressed something that needs it (QAL-1)
    expect(textOf(empty)).toContain('The button needs it, whoever adds it: nobody can send from an address that does not stand here.')
    expect(presses(empty)).toEqual(['address-add'])
    expect(textOf(card({ sender: sender({ addresses: [] }) }))).toContain('Nobody can send with the button until its address stands here.')
    const there = card({ sender: sender({ addresses: ['https://shop.example', 'http://localhost:3000'] }) })
    expect(textOf(there)).toContain('Runs at shop.example localhost:3000 development Another address')
    expect(presses(there)).toEqual(['address-more'])
    expect(there).not.toContain('data-connect-address=')
  })
  test('an address that is none is said at its field', () => {
    const markup = card({ sender: sender({ addresses: [] }), address: { typed: 'shop', problem: { key: 'specs.feedback.connect.address.notAnAddress', values: { address: SCRIPT } } } })
    expect(tagOf(markup, 'address')).toMatch(/aria-invalid="true" aria-describedby="[^" ]+-hint [^" ]+-problem"/)
    expect(textOf(markup)).toContain(`“${SCRIPT}” is not a web address.`)
    expect(markup).not.toContain('<script>')
  })
  test('Cowork asks for it first, and who does not know it yet can go on', () => {
    const asked = card({ sender: null, onLater: noop })
    expect(textOf(asked)).toContain('One thing before Cowork begins: type where your application runs')
    // a question, no mistake of theirs
    expect(asked).not.toContain('role="alert"')
    expect(tagOf(asked, 'address')).not.toContain('aria-invalid="')
    expect(presses(asked)).toEqual(['address-add', 'later'])
    // somebody else said it meanwhile
    expect(presses(card({ onLater: noop }))).toEqual(['address-more'])
  })
  test('one that was refused is told, loudly, and is one press away; allowed, it is said once', () => {
    const refused = card({ sender: sender({ addresses: [], refusedFrom: 'https://shop.example', refusedAt: at }) })
    expect(refused).toContain('role="alert"')
    expect(textOf(refused)).toContain('Somebody wanted to send from shop.example 2 minutes ago and could not: this address is not allowed. Allow shop.example')
    expect(presses(refused)).toEqual(['allow', 'address-add'])
    // the server has not said yet that it is allowed, and the page does not wait for it
    const allowed = card({ sender: sender({ refusedFrom: 'https://shop.example', refusedAt: at }), allowed: 'https://shop.example' })
    expect(allowed).not.toContain('role="alert"')
    expect(textOf(allowed)).toContain('What people send from shop.example arrives from now on.')
    // it could not be saved: that is what is said
    expect(textOf(card({ allowed: 'https://shop.example', unsaved: <p>not saved</p> }))).not.toContain('arrives from now on')
    expect(textOf(card({ allowed: 'https://shop.example', unsaved: <p>not saved</p> }))).toContain('not saved')
  })
  test('one that can never be allowed says why, and so does one address too many', () => {
    const plain = card({ sender: sender({ refusedFrom: 'http://intranet.example', refusedAt: at }) })
    expect(textOf(plain)).toContain('“http://intranet.example” has to begin with https://.')
    expect(presses(plain)).toEqual(['address-more'])
    const full = card({ sender: sender({ addresses: Array.from({ length: 10 }, (_, i) => `https://s${i}.example`), refusedFrom: 'https://shop.example', refusedAt: at }) })
    expect(textOf(full)).toContain('An application can have 10 addresses. Remove one first.')
    expect(presses(full)).toEqual(['address-more'])
  })
})

describe('Add two lines yourself', () => {
  const card = (o: Partial<TwoLinesProps> = {}) => {
    const one = o.sender === undefined ? sender() : o.sender
    return render(
      <TwoLines
        sender={one}
        lines={linesFor(ORIGIN, one?.key ?? null, one?.look ?? PLAIN_LOOK)}
        codeRef={createRef<HTMLPreElement>()}
        tests={[]}
        now={NOW}
        isOld={false}
        mayChange
        busy={null}
        copied={null}
        tested={false}
        problem={null}
        areSettingsOpen={false}
        settings={<p>the settings</p>}
        onCopy={noop}
        onLive={noop}
        onTest={noop}
        onSettings={noop}
        onSwitchOn={noop}
        {...o}
      />,
    )
  }

  test('in an empty project: the lines without a key, and that nothing was heard yet', () => {
    const markup = card({ sender: null })
    expect(textOf(markup)).toContain(`<nexgile-feedback form="${NO_KEY}">`)
    expect(textOf(markup)).toContain('Your key is made when you copy them.')
    expect(textOf(markup)).toContain('Not heard from yet')
    expect(presses(markup)).toEqual(['copy', 'live', 'test'])
  })
  test('the lines are text, can be reached with the keyboard and have a name', () => {
    const markup = card()
    expect(markup).not.toContain('<nexgile-feedback')
    expect(textOf(markup)).toContain(`<nexgile-feedback form="${KEY}"></nexgile-feedback>`)
    expect(tagOf(markup, 'lines')).toMatch(/tabindex="0" role="region" aria-label="The two lines"/)
    expect(presses(markup)).toEqual(['settings', 'copy', 'live', 'test'])
  })
  test('a message was heard, and one of a developer is marked', () => {
    const at = '2027-01-14T11:58:00.000Z'
    expect(textOf(card({ sender: sender({ firstHeardAt: at, lastHeardAt: at, lastHeardFrom: 'https://shop.example' }) }))).toContain('First message 2 minutes ago, from shop.example')
    const local = card({ sender: sender({ firstHeardAt: at, lastHeardAt: at, lastHeardFrom: 'http://localhost:3000' }) })
    expect(textOf(local)).toContain('First message 2 minutes ago, from localhost:3000 development')
    // it is said to who does not see the page
    expect(tagOf(local, 'heard')).toContain('role="status"')
  })
  test('after a copy: what to do with it, and what is missing without an address', () => {
    expect(textOf(card({ copied: 'yes' }))).toContain('Copied. Paste both lines before </body> on each page of your application.')
    expect(textOf(card({ copied: 'yes', sender: sender({ addresses: [] }) }))).toContain('add the address of your application above')
    expect(textOf(card({ copied: 'byHand' }))).toContain('press Ctrl+C, or ⌘C on a Mac')
  })
  test('only the press that is under way is locked', () => {
    const markup = card({ busy: 'test' })
    expect(tagOf(markup, 'test')).toMatch(/disabled="" .*aria-busy="true"|aria-busy="true".*disabled=""/)
    expect(tagOf(markup, 'copy')).not.toContain('disabled=""')
  })
  test('one that is switched off says so and can be switched on again; the settings are open below', () => {
    const markup = card({ sender: sender({ enabled: false }), areSettingsOpen: true })
    expect(textOf(markup)).toContain('This application is switched off')
    expect(presses(markup)).toEqual(['settings', 'switch-on', 'copy', 'live', 'test'])
    expect(tagOf(markup, 'settings')).toContain('aria-expanded="true"')
    expect(textOf(markup)).toContain('the settings')
  })
  test('a Viewer sees when something was heard, and neither key nor button nor settings', () => {
    const markup = card({ sender: sender({ key: null }), mayChange: false, areSettingsOpen: true })
    expect(presses(markup)).toEqual([])
    expect(markup).not.toContain('nfb_k')
    expect(textOf(markup)).toContain('Not heard from yet')
    expect(textOf(markup)).not.toContain('the settings')
  })
  test('tests: of this application, the newest three, marked, with what was sent along, and none that is over', () => {
    const tests = [
      sentTest({ id: uuid('a7e5', 1), words: `Hello ${SCRIPT}`, from: 'https://shop.example', metadata: { page: 'https://shop.example/basket', version: '4.12' }, errors: [{ message: 'x', place: null }] }),
      sentTest({ id: uuid('a7e5', 2) }),
      sentTest({ id: uuid('a7e5', 3), from: 'signed' }),
      sentTest({ id: uuid('a7e5', 4) }),
      sentTest({ id: uuid('a7e5', 5), senderId: uuid('a5e4', 2), words: 'of another one' }),
      sentTest({ id: uuid('a7e5', 6), goesAt: '2027-01-14T12:00:00.000Z', words: 'is over' }),
    ]
    const markup = card({ tests, tested: true })
    const text = textOf(markup)
    expect(text).toContain('The test message arrived.')
    expect(text).toContain(`Test Hello ${SCRIPT} shop.example, page /basket, version 4.12, 1 error, deleted in 23 hours`)
    expect(text).toContain('from this page, deleted in 23 hours')
    expect(text).toContain('from your server')
    expect(text).toContain('and 1 more')
    expect(text).not.toContain('of another one')
    expect(text).not.toContain('is over')
    expect(markup).not.toContain('<script>')
    expect(markup).toContain('data-connect-tests="4"')
  })
  test('the page could not ask for news: it says so', () => {
    expect(textOf(card({ isOld: true }))).toContain('We cannot ask for news at the moment.')
  })
})

describe('the settings', () => {
  const settings = (o: Partial<SenderSettingsProps> = {}) => render(<SenderSettings sender={sender()} takenName={null} saving={null} onChange={noop} onAsk={noop} {...o} />)

  test('each field has a name of its own', () => {
    const markup = settings()
    const labels = [...markup.matchAll(/<label for="([^"]+)"/g)].map(([, id]) => id!)
    expect(labels.length).toBeGreaterThanOrEqual(8)
    expect(new Set(labels).size).toBe(labels.length)
    for (const id of labels) expect(markup).toContain(` id="${id}"`)
  })
  test('what the button says by itself stands in the empty fields, in the language that was chosen', () => {
    for (const language of ['en', 'de', 'ar'] as const) {
      const markup = settings({ sender: sender({ look: { ...PLAIN_LOOK, language } }) })
      for (const words of [LABELS[language][0], WORDS[language].title]) expect(markup).toContain(`placeholder="${words}"`)
    }
    expect(WORDS.de.title).not.toBe(WORDS.en.title)
  })
  test('addresses can be taken away one by one, and one of a developer is marked', () => {
    const markup = settings({ sender: sender({ addresses: ['https://shop.example', 'http://localhost:3000'] }) })
    expect(markup).toContain('aria-label="Remove shop.example"')
    expect(textOf(markup)).toContain('localhost:3000 development')
  })
  test('says that it was saved, and which name is taken', () => {
    expect(textOf(settings({ saving: 'saved' }))).toContain('Saved')
    expect(textOf(settings({ takenName: 'Shop' }))).toContain('This project has an application “Shop” already.')
  })
  test('the secret and the ways to end it', () => {
    expect(presses(settings())).toEqual(expect.arrayContaining(['secret', 'switch', 'key-change', 'delete']))
    expect(presses(settings())).not.toContain('secret-remove')
    const withSecret = settings({ sender: sender({ secretMadeAt: '2027-01-14T09:00:00.000Z', enabled: false }) })
    expect(presses(withSecret)).toContain('secret-remove')
    expect(textOf(withSecret)).toContain('It is not shown again.')
    expect(textOf(withSecret)).toContain('Switch on')
  })
})

test('the example of a call has the address of this project and no key', () => {
  const call = requestOf(ORIGIN, uuid('a001', 1), SENDER_ID)
  expect(call).toContain(`${ORIGIN}/api/v1/orgs/${uuid('a001', 1)}/spec-projects/${SENDER_ID}/feedback`)
  expect(call).toContain('Bearer $NEXGILE_TOKEN')
  expect(JSON.parse(/-d '(.+)'$/.exec(call)![1]!)).toEqual({ title: 'The basket is empty', body: 'I had filled it on the phone.' })
  expect(en('specs.feedback.connect.api.make')).toBe('Make a key that may only send feedback')
})
