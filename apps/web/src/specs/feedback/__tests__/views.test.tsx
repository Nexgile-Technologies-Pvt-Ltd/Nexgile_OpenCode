/**
 * SAG-05's feedback pages rendered with the real English strings (`react-dom/server`): text from outside the
 * organisation shows as text (never HTML), the public form's honeypot is hidden from people and screen readers and
 * out of the Tab order, the consent line shows only on a form open to people without a sign-in, buttons follow the
 * role (Viewers and Commenters read, Editors triage), a stale proposal offers no Accept, and the theme counts read as
 * "how many asked".
 */
import { describe, expect, test } from 'bun:test'
import type { FeedbackItem, FeedbackLink, Theme } from '@nexgile/platform-client'
import { en, i18n, namesInBar, render, textOf } from '../../__tests__/fixtures'
import { FeedbackFiles } from '../FeedbackFiles'
import { FeedbackInboxView, type FeedbackInboxViewProps } from '../FeedbackInboxPage'
import { FeedbackItemView, type FeedbackItemViewProps } from '../FeedbackItemPage'
import { FeedbackLinksView, linkHref, withLink } from '../FeedbackLinks'
import { FormSettingsView } from '../FeedbackFormSettings'
import { NO_FILTERS } from '../model'
import { EMPTY_FORM, PublicFormView, publicFormBody, publicFormProblems } from '../PublicFormPage'
import type { SuggestState } from '../suggest-store'
import { ThemeProposalsPanel } from '../ThemeProposalsPanel'
import { countsWords, themesInBar, ThemesView } from '../ThemesPage'
import { item, job, ORG, proposal, summary, theme, uuid } from './fixtures'

const NOW = Date.parse('2026-12-02T12:00:00.000Z')
const SCRIPT = '<script>alert(1)</script><img src=x onerror=alert(2)>'
const noop = () => {}
const t = (key: string, values?: Record<string, unknown>) => en(key, values)

function inbox(o: Partial<FeedbackInboxViewProps> = {}) {
  return render(
    <FeedbackInboxView
      onResultRead={noop}
      orgSlug="acme"
      projectKey="NEX"
      filters={NO_FILTERS}
      themes={[theme(1)]}
      list={{ status: 'ready', items: [summary(1), summary(2, { status: 'triaged', theme: { id: theme(1).id, key: 'THM-1', title: 'Theme 1' }, source: 'api' })], next: null, problem: null, more: false }}
      canSend
      canTriage
      selected={new Set()}
      now={NOW}
      onFilters={noop}
      onMore={noop}
      onRetry={noop}
      onToggle={noop}
      onToggleAll={noop}
      onBulk={noop}
      onNewFeedback={noop}
      onSuggest={noop}
      {...o}
    />,
  )
}

function itemView(o: Partial<FeedbackItemViewProps> & { item?: FeedbackItem } = {}) {
  return render(<FeedbackItemView orgSlug="acme" projectKey="NEX" item={item(1)} themes={[theme(1)]} canTriage now={NOW} onStatus={noop} onTheme={noop} onDuplicate={noop} onRemoveLink={noop} {...o} />)
}

test('NXT-1: what the team answered stands with the message, as text only; without an answer nothing of it', () => {
  expect(itemView()).not.toContain('data-feedback-reply')
  const html = itemView({ canTriage: false, item: item(1, { replies: [{ id: item(1).id, text: 'You have 30 days.\n<b>Really</b>', byName: 'Eddie Editor', at: item(1).createdAt }, { id: item(2).id, text: 'And no longer.', byName: null, at: item(1).createdAt }] }) })
  expect(html.match(/data-feedback-reply="/g)).toHaveLength(2)
  expect(html).toContain('You have 30 days.\n&lt;b&gt;Really&lt;/b&gt;')
  expect(html).toContain('Eddie Editor answered')
  expect(html.indexOf('You have 30 days.')).toBeLessThan(html.indexOf('And no longer.'))
})

const suggest = (o: Partial<SuggestState> = {}): SuggestState => ({ job: job(1, { status: 'succeeded' }), proposals: [], busy: false, deciding: new Set(), problem: null, ...o })

test('SHL-2: Received is a filter, and what the address asks for is chosen in it, to be taken away again', () => {
  expect(inbox()).toContain('data-filter="days"')
  expect(inbox()).not.toContain('data-feedback-clear')
  const asked = inbox({ filters: { ...NO_FILTERS, days: 14 } })
  expect(asked).toMatch(/<option value="14" selected=""/)
  expect(asked).toContain('data-feedback-clear')
})

test('RPL-9: New feedback is there, unless the system of the project was switched off', () => {
  expect(inbox({ canTriage: false })).toContain('data-new-feedback-open')
  expect(inbox({ canTriage: false, canSend: false })).not.toContain('data-new-feedback-open')
})

describe('text from outside the organisation is text', () => {
  test("an item's title, text, sender and metadata never become markup", () => {
    const html = itemView({ item: item(1, { title: SCRIPT, body: `${SCRIPT}\nline two`, submitter: { kind: 'external', name: SCRIPT, email: 'a@example.com' }, metadata: { [SCRIPT]: SCRIPT } }) })
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<img')
    expect(textOf(html)).toContain(SCRIPT)
  })

  test('a list of themes that is not whole says how many more there are', () => {
    const list = (more?: number) => textOf(render(<ThemesView orgSlug="acme" projectKey="NEX" themes={[theme(1)]} more={more} status={null} problem={null} onStatus={noop} onRetry={noop} />))
    expect([list(), list(0)].filter((t) => t.includes('not listed'))).toEqual([])
    expect(list(1)).toContain('1 more theme is not listed.')
    expect(list(1_030)).toContain('1,030 more themes are not listed. Shipped and archived themes are left out first, then the oldest.')
  })

  test('titles in the inbox, theme names and the agent-named new themes too', () => {
    expect(inbox({ list: { status: 'ready', items: [summary(1, { title: SCRIPT, theme: { id: theme(1).id, key: 'THM-1', title: SCRIPT } })], next: null, problem: null, more: false } })).not.toContain('<script>')
    expect(render(<ThemesView orgSlug="acme" projectKey="NEX" themes={[theme(1, { title: SCRIPT })]} status={null} problem={null} onStatus={noop} onRetry={noop} />)).not.toContain('<script>')
    const html = render(<ThemeProposalsPanel orgSlug="acme" projectKey="NEX" state={suggest({ proposals: [proposal(1, { newTheme: { ref: 'new:1', title: SCRIPT, description: SCRIPT }, item: { id: uuid('fb00', 1), key: 'FB-1', title: SCRIPT, status: 'new' } })] })} canTriage canCancel={false} onAccept={noop} onReject={noop} onAcceptAll={noop} onCancel={noop} />)
    expect(html).not.toContain('<script>')
    expect(textOf(html)).toContain(SCRIPT)
  })

  test("the public form's intro, set by the organisation, is text as well", () => {
    expect(render(<PublicFormView form={{ projectName: SCRIPT, intro: SCRIPT, allowAnonymous: true }} values={EMPTY_FORM} problems={{}} onChange={noop} onSubmit={noop} onAgain={noop} />)).not.toContain('<script>')
  })
})

describe('the public form', () => {
  const open = { projectName: 'Acme app', intro: 'Tell us what to fix.', allowAnonymous: true }

  test('the honeypot is hidden from screen readers and out of the Tab order; people see title, text, name and email', () => {
    const html = render(<PublicFormView form={open} values={EMPTY_FORM} problems={{}} onChange={noop} onSubmit={noop} onAgain={noop} />)
    const trap = /<div aria-hidden="true"[^>]*data-public-form-trap="">(.*?)<\/div>/.exec(html)
    expect(trap).not.toBeNull()
    expect(trap![1]).toMatch(/<input[^>]*name="website"[^>]*tabindex="-1"[^>]*autoComplete="off"|<input[^>]*tabindex="-1"[^>]*name="website"/i)
    for (const field of ['title', 'body', 'name', 'email']) expect(html).toContain(`data-public-field="${field}"`)
    expect(textOf(html)).toContain('Feedback for Acme app')
    expect(textOf(html)).toContain(en('specs.feedback.public.consent'))
  })

  test('a form that needs a sign-in asks no name or email and shows no consent line', () => {
    const html = render(<PublicFormView form={{ ...open, allowAnonymous: false }} values={EMPTY_FORM} problems={{}} onChange={noop} onSubmit={noop} onAgain={noop} />)
    expect(html).not.toContain('data-public-field="name"')
    expect(html).not.toContain('data-public-form-consent')
  })

  test("each field's problem is under it and linked to it, with the count above", () => {
    const problems = publicFormProblems({ ...EMPTY_FORM, email: 'not an email' }, true)
    expect(Object.keys(problems).sort()).toEqual(['body', 'email', 'title'])
    const html = render(<PublicFormView form={open} values={{ ...EMPTY_FORM, email: 'not an email' }} problems={problems} onChange={noop} onSubmit={noop} onAgain={noop} />)
    expect(textOf(html)).toContain('3 fields need a change before your feedback can be sent.')
    expect(html.match(/aria-invalid="true"/g)).toHaveLength(3)
    expect(textOf(html)).toContain(en('specs.feedback.errors.email'))
  })

  test("the post carries name and email only on a form open to everyone, and a filled honeypot as it was", () => {
    const values = { title: 'T', body: 'B', name: ' Rae ', email: ' rae@example.com ', website: '' }
    expect(publicFormBody(values, true)).toEqual({ title: 'T', body: 'B', name: 'Rae', email: 'rae@example.com', agreed: true })
    // FDB-3: without an address there is nothing to agree to
    expect(publicFormBody({ ...values, email: '  ' }, true)).toEqual({ title: 'T', body: 'B', name: 'Rae' })
    expect(publicFormBody(values, false)).toEqual({ title: 'T', body: 'B' })
    expect(publicFormBody({ ...values, website: 'http://spam' }, false)).toEqual({ title: 'T', body: 'B', website: 'http://spam' })
  })

  test('after sending: the thanks, and a way to send more', () => {
    const text = textOf(render(<PublicFormView form={open} values={EMPTY_FORM} problems={{}} sent onChange={noop} onSubmit={noop} onAgain={noop} />))
    expect(text).toContain('Thank you. Your feedback was sent.')
    expect(text).toContain('Send more feedback')
  })
})

describe('buttons follow the role', () => {
  test('an Editor triages: tick boxes, Suggest themes and New feedback', () => {
    const html = inbox({ canTriage: true })
    expect(html).toContain('data-suggest-themes')
    expect(html.match(/type="checkbox"/g)?.length).toBeGreaterThanOrEqual(2)
    expect(textOf(html)).toContain('New feedback')
  })

  test('a Viewer reads the inbox without tick boxes or Suggest themes, and still sends New feedback', () => {
    const html = inbox({ canTriage: false })
    expect(html).not.toContain('data-suggest-themes')
    expect(html).not.toContain('type="checkbox"')
    expect(textOf(html)).toContain('New feedback')
    expect(textOf(html)).toContain('FB-1')
  })

  test("a Viewer's item page shows the status and theme but no triage controls, and no outsider's contact details reach it", () => {
    const viewer = itemView({ canTriage: false, item: item(1, { submitter: { kind: 'external' } }) })
    expect(viewer).not.toContain('<select')
    expect(textOf(viewer)).toContain('someone outside the organisation')
    const editor = itemView({ canTriage: true })
    expect(editor).toContain('<select')
    expect(textOf(editor)).toContain('Mark as duplicate')
  })

  test('the proposals: Accept and Reject named by their item for an Editor; none for a Viewer', () => {
    const state = suggest({ proposals: [proposal(1), proposal(2)] })
    const editor = render(<ThemeProposalsPanel orgSlug="acme" projectKey="NEX" state={state} canTriage canCancel={false} onAccept={noop} onReject={noop} onAcceptAll={noop} onCancel={noop} />)
    expect(editor).toContain('aria-label="Accept the theme for FB-1 Item 1"')
    expect(editor).toContain('aria-label="Reject the theme for FB-2 Item 2"')
    expect(textOf(editor)).toContain('Accept all 2 open proposals')
    const viewer = render(<ThemeProposalsPanel orgSlug="acme" projectKey="NEX" state={state} canTriage={false} canCancel={false} onAccept={noop} onReject={noop} onAcceptAll={noop} onCancel={noop} />)
    expect(viewer).not.toContain('data-proposal-accept')
    expect(viewer).not.toContain('data-proposals-accept-all')
    expect(textOf(viewer)).toContain('FB-1')
  })
})

describe("Suggest themes' panel", () => {
  test('a stale proposal says why and offers no Accept; decided ones say what was decided', () => {
    const html = render(
      <ThemeProposalsPanel
        orgSlug="acme"
        projectKey="NEX"
        state={suggest({ proposals: [proposal(1, { state: 'stale' }), proposal(2, { state: 'accepted' }), proposal(3)] })}
        canTriage
        canCancel={false}
        onAccept={noop}
        onReject={noop}
        onAcceptAll={noop}
        onCancel={noop}
      />,
    )
    const stale = /data-proposal-state="stale"(.*?)<\/li>/s.exec(html)![1]!
    expect(stale).not.toContain('data-proposal-accept')
    expect(textOf(stale)).toContain('The item was triaged after the agent read it.')
    expect(textOf(/data-proposal-state="accepted"(.*?)<\/li>/s.exec(html)![1]!)).toContain('Accepted')
    expect(textOf(html)).toContain('Accept the open proposal')
  })

  test('once every proposal is decided the list is folded, so that the inbox below it is not a scroll away', () => {
    const panel = (states: Array<'open' | 'accepted' | 'rejected' | 'stale'>) =>
      render(
        <ThemeProposalsPanel
          orgSlug="acme"
          projectKey="NEX"
          state={suggest({
            job: job(1, { status: 'succeeded', result: { kind: 'group_feedback', counts: { items: 3, more: 0, proposals: 3, newThemes: 1, skipped: 0 } } } as never),
            proposals: states.map((state, i) => proposal(i + 1, { state })),
          })}
          canTriage
          canCancel={false}
          onAccept={noop}
          onReject={noop}
          onAcceptAll={noop}
          onCancel={noop}
        />,
      )
    const decided = panel(['accepted', 'rejected', 'stale'])
    expect(decided).toMatch(/<details[^>]*data-proposals-decided="3"[^>]*>.*data-proposal=/s)
    expect(decided).not.toMatch(/<details[^>]*\sopen/)
    expect(textOf(decided)).toContain('3 proposals (new themes: 1), all decided.')
    expect(textOf(decided)).toContain('Show the 3 decided proposals')
    expect(textOf(decided)).not.toContain('Nothing changes until someone accepts')
    const waiting = panel(['accepted', 'open', 'stale'])
    expect(waiting).not.toContain('<details')
    expect(textOf(waiting)).toContain('Nothing changes until someone accepts')
  })

  test('a run going shows its count and Stop for the person who started it; the counts after it; why it ended without proposals', () => {
    const running = render(<ThemeProposalsPanel orgSlug="acme" projectKey="NEX" state={suggest({ job: job(1, { status: 'running' }), proposals: null })} canTriage canCancel onAccept={noop} onReject={noop} onAcceptAll={noop} onCancel={noop} />)
    expect(textOf(running)).toContain('The agent is grouping the new feedback…')
    expect(running).toContain('data-suggest-cancel')
    const done = render(<ThemeProposalsPanel orgSlug="acme" projectKey="NEX" state={suggest({ job: job(1, { status: 'succeeded', result: { kind: 'group_feedback', counts: { items: 200, more: 12, proposals: 150, newThemes: 3, skipped: 1 } } } as never) })} canTriage canCancel={false} onAccept={noop} onReject={noop} onAcceptAll={noop} onCancel={noop} />)
    expect(textOf(done)).toContain('150 proposals (new themes: 3). Nothing changes until someone accepts.')
    expect(textOf(done)).toContain('12 more new items wait for another run.')
    expect(textOf(done)).toContain('1 part of the answer named an item or theme it was not given and was left out.')
    const ended = render(<ThemeProposalsPanel orgSlug="acme" projectKey="NEX" state={suggest({ job: job(1, { status: 'failed', errorCode: 'no_verdict' }) })} canTriage canCancel={false} onAccept={noop} onReject={noop} onAcceptAll={noop} onCancel={noop} />)
    expect(textOf(ended)).toContain(en('specs.feedback.suggest.noGrouping'))
  })

  test('no run yet shows nothing', () => {
    expect(render(<ThemeProposalsPanel orgSlug="acme" projectKey="NEX" state={suggest({ job: null })} canTriage canCancel={false} onAccept={noop} onReject={noop} onAcceptAll={noop} onCancel={noop} />)).toBe('')
  })
})

describe('themes', () => {
  test('a theme reads how many asked, by status, and statuses with none are left out', () => {
    expect(countsWords({ total: 12, new: 3, triaged: 5, planned: 4, done: 0, declined: 0, duplicate: 0 }, t)).toBe('12 items: 3 New, 5 Triaged, 4 Planned')
    expect(countsWords({ total: 1, new: 1, triaged: 0, planned: 0, done: 0, declined: 0, duplicate: 0 }, t)).toBe('1 item: 1 New')
    expect(countsWords({ total: 0, new: 0, triaged: 0, planned: 0, done: 0, declined: 0, duplicate: 0 }, t)).toBe('No items yet.')
  })

  test('an Editor makes themes; a Viewer does not', () => {
    const bar = (mayTriage: boolean, themes: Theme[] | null = [theme(1)]) => themesInBar(i18n.t, { mayTriage, themes, comparePath: '/compare', onNew: noop })
    expect(bar(true).action).toMatchObject({ label: en('specs.feedback.themes.new'), data: { 'data-new-theme-open': '' } })
    expect(namesInBar(bar(false))).toEqual([])
    // also before the first theme is there, and while they are read
    for (const none of [[], null]) expect([namesInBar(bar(true, none)), namesInBar(bar(false, none))]).toEqual([['new'], []])
  })
})

describe('the form settings', () => {
  test('the link is the public address of this form, the switches say their state, and Rotate asks first', () => {
    const settings = { enabled: false, allowAnonymous: true, intro: null, token: 'tok_abcdefghijklmnopqrstuv' }
    const html = render(<FormSettingsView orgId={ORG} settings={settings as never} origin="https://app.example" intro="" onSwitch={noop} onIntro={noop} onSaveIntro={noop} onCopy={noop} onRotate={noop} onConfirmRotate={noop} />)
    expect(html).toContain(`value="https://app.example/f/${ORG}/tok_abcdefghijklmnopqrstuv"`)
    expect(html).toContain('data-form-setting="enabled"')
    expect(/role="switch" aria-checked="false"[^>]*data-form-setting="enabled"/.test(html)).toBe(true)
    expect(/role="switch" aria-checked="true"[^>]*data-form-setting="allowAnonymous"/.test(html)).toBe(true)
    expect(textOf(html)).toContain(en('specs.feedback.formSettings.offNote'))
    expect(html).not.toContain('data-form-rotate-confirm')
    const confirming = render(<FormSettingsView orgId={ORG} settings={settings as never} origin="https://app.example" intro="" confirmRotate onSwitch={noop} onIntro={noop} onSaveIntro={noop} onCopy={noop} onRotate={noop} onConfirmRotate={noop} />)
    expect(confirming).toContain('data-form-rotate-confirm')
  })
})

describe('links (WI-7)', () => {
  const at = '2026-12-02T11:00:00.000Z'
  const link = (o: Partial<FeedbackLink>): FeedbackLink => ({ id: uuid('9e62', 900), fromKind: 'item', fromId: uuid('9e62', 1), toKind: 'work_item', toId: uuid('9e62', 901), key: 'NEX-4', title: 'Store users', url: null, createdAt: at, ...o })

  test('an external link shows its title (or address) and host, opens in a new tab without a referrer, and keeps Remove for triage', () => {
    const links = [
      link({}),
      link({ id: uuid('9e62', 902), toKind: 'external', toId: null, key: null, title: 'ABC-1 in Jira', url: 'https://example.atlassian.net/browse/ABC-1' }),
      link({ id: uuid('9e62', 903), toKind: 'external', toId: null, key: null, title: null, url: 'https://support.example.com/case/7' }),
      // never a link for an address the server would not take
      link({ id: uuid('9e62', 904), toKind: 'external', toId: null, key: null, title: 'Old row', url: 'http://example.com' }),
    ]
    const html = render(<FeedbackLinksView orgSlug="acme" projectKey="NEX" links={links} canTriage onRemove={noop} />)
    const text = textOf(html)
    expect(html).toContain('href="/o/acme/specs/NEX/items/NEX-4"')
    expect(html).toContain('href="https://example.atlassian.net/browse/ABC-1" target="_blank" rel="noopener noreferrer nofollow"')
    expect(text).toContain('ABC-1 in Jira')
    expect(text).toContain('example.atlassian.net')
    expect(text).toContain('https://support.example.com/case/7')
    expect(text).toContain('support.example.com')
    expect(html).not.toContain('href="http://example.com"')
    expect(text).toContain('Old row')
    expect(html.match(/data-feedback-link="external"/g)?.length).toBe(3)
    expect(html.match(/data-feedback-link-remove=""/g)?.length).toBe(4)
    expect(html).toContain(`aria-label="${en('specs.feedback.links.removeOne', { name: 'ABC-1 in Jira' })}"`)
    expect(render(<FeedbackLinksView orgSlug="acme" projectKey="NEX" links={links} canTriage={false} onRemove={noop} />)).not.toContain('data-feedback-link-remove')
  })

  test('a link the server answered again (the same address) is not listed twice', () => {
    const first = link({ id: uuid('9e62', 910), toKind: 'external', toId: null, key: null, title: null, url: 'https://example.com/a' })
    const other = link({ id: uuid('9e62', 911) })
    expect(withLink([first], { ...first }).map((l) => l.id)).toEqual([first.id])
    expect(withLink([first], other).map((l) => l.id)).toEqual([first.id, other.id])
  })

  test('linkHref never builds a page address for an external link', () => {
    expect(linkHref('acme', 'NEX', { toKind: 'external', key: null })).toBeNull()
    expect(linkHref('acme', 'NEX', { toKind: 'work_item', key: 'NEX-4' })).toBe('/o/acme/specs/NEX/items/NEX-4')
  })
})

describe("BTN-1: a message from the customer's own application", () => {
  const fromApp = (o: Partial<FeedbackItem> = {}) =>
    item(7, {
      source: 'application',
      kind: 'problem',
      metadata: { page: 'https://shop.example/basket', version: '4.12', device: 'Safari on iPhone 15', language: 'de-DE' },
      submitter: { kind: 'external', name: 'Ann Shopper', email: 'ann@shop.test', personId: 'customer-4711' },
      application: { sender: { id: uuid('5e00', 1), name: 'Shop' }, errors: [{ message: 'TypeError: cart is undefined\n  at pay', place: '/app.js:10:3' }, { message: 'Load failed', place: null }], missingFiles: [] },
      ...o,
    })

  test('says what it is, where it came from, on what, and the errors; no second table of the same', () => {
    const html = itemView({ item: fromApp() })
    const text = textOf(html)
    for (const said of ['Your application', 'Problem', 'What the application says', 'Sent from', 'Shop', 'https://shop.example/basket', '4.12', 'Safari on iPhone 15', 'de-DE', 'customer-4711', '(says the application)', 'TypeError: cart is undefined', '/app.js:10:3', 'Load failed']) expect(text).toContain(said)
    expect(html).not.toContain('data-feedback-metadata')
    // the address is text: whoever wrote the message may have written it
    expect(html).not.toContain('href="https://shop.example')
    // it came once: nothing is said about how often
    expect(text).not.toContain('The same words')
  })

  test('only what is there: no page, no errors, a sender that was deleted, a Viewer who sees no person', () => {
    const html = itemView({ item: fromApp({ kind: null, metadata: {}, submitter: { kind: 'external' }, application: { sender: null, errors: [], missingFiles: [] } }), canTriage: false })
    const text = textOf(html)
    expect(text).toContain('a sender that was deleted')
    expect(text).toContain('someone outside the organisation')
    for (const name of ['page', 'version', 'device', 'language', 'person']) expect(html).not.toContain(`data-feedback-app="${name}"`)
    expect(html).not.toContain('data-feedback-app-errors')
    expect(html).not.toContain('data-feedback-kind')
  })

  test('how often the same words came, on the item and in the inbox', () => {
    const times = { times: 38, lastAt: '2026-12-02T11:58:00.000Z' }
    expect(textOf(itemView({ item: fromApp(times) }))).toContain('The same words came 38 times, last 2 minutes ago.')
    const list = (o: Parameters<typeof summary>[1]) => inbox({ list: { status: 'ready', items: [summary(1, { source: 'application', kind: 'wish', ...o })], next: null, problem: null, more: false } })
    expect(textOf(list(times))).toContain('38 times')
    expect(list(times)).toContain('data-feedback-kind="wish"')
    expect(list({})).not.toContain('data-feedback-times')
  })

  test('its files that did not come, with the reason', () => {
    const files = (canAdd: boolean) => render(
      <FeedbackFiles client={{} as never} orgId={ORG} itemId={item(1).id} files={[]} canAdd={canAdd} onFiles={noop} missing={[{ name: SCRIPT, contentType: 'image/png', reason: 'not_arrived' }, { name: 'a.log', contentType: 'text/plain', reason: 'secret_in_attachment' }]} />,
    )
    for (const html of [files(false), files(true)]) {
      expect(html).not.toContain('<script>')
      expect(textOf(html)).toContain('was sent along and did not arrive.')
      expect(textOf(html)).toContain('a.log was refused.')
    }
  })

  test('markup in anything the application says stays text', () => {
    const html = itemView({ item: fromApp({ metadata: { page: SCRIPT, version: SCRIPT, device: SCRIPT, language: SCRIPT }, submitter: { kind: 'external', personId: SCRIPT }, application: { sender: { id: uuid('5e00', 1), name: SCRIPT }, errors: [{ message: SCRIPT, place: SCRIPT }], missingFiles: [] } }) })
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<img')
  })

  test('the inbox filters by it', () => {
    expect(inbox({ filters: { ...NO_FILTERS, source: 'application' } })).toMatch(/<option value="application" selected="">Your application/)
  })
})
