/**
 * What the page of the assistant says (STU-3), as HTML, for every state that the service can name. What it does when somebody uses it:
 * apps/web/e2e/studio/assistant.e2e.ts.
 */
import { describe, expect, test } from 'bun:test'
import type { ComponentProps, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { STUDIO_ANSWER_ERRORS, STUDIO_ASSISTANT_LIMITS, StudioDraft, type AgentChatQuestion, type StudioChatDocument, type StudioChatMessage, type StudioFinding } from '@nexgile/platform-client'
import { NO_APPS } from '@nexgile/agent-spec/apps'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { raisedLimit, refund, type TextFiles } from '../../changes/__tests__/made-up'
import { sideOf } from '../../changes/InPicture'
import type { Attached } from '../attached'
import { ChatList } from '../ChatList'
import { Composer } from '../Composer'
import { Conversation, liveWords } from '../Conversation'
import { Draft } from '../Draft'
import { assistantProblem } from '../words'
import { AT, draft, idOf, message, summary, writing } from './made-up'

setupI18n()
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const words = (text: string) => text.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll(/\s+/g, ' ')
const nothing = () => {}

describe('the message box', () => {
  const box = (more: Partial<ComponentProps<typeof Composer>> = {}) =>
    html(<Composer text="" onText={nothing} isFirst={false} isWriting={false} isSending={false} isStopping={false} box={{ current: null }} documents={[]} onDocuments={nothing} onRemoveDocument={nothing} onSend={nothing} onStop={nothing} {...more} />)
  test('of a new chat asks what the agent shall do and has examples, until the person writes', () => {
    expect(words(box({ isFirst: true }))).toContain('What shall the agent do?')
    expect(box({ isFirst: true }).match(/data-assistant-example=""/g)).toHaveLength(3)
    expect(box({ isFirst: true, text: 'Refund' })).not.toContain('data-assistant-example')
    expect(box()).not.toContain('data-assistant-example')
  })
  test('while an answer is written it can be stopped and not sent; the text stays writable', () => {
    const page = box({ isWriting: true, text: 'Next' })
    expect(page).toContain('data-assistant-stop')
    expect(page).not.toContain('data-assistant-send')
    expect(page).not.toMatch(/readOnly/i)
    expect(box({ isWriting: true, isStopping: true })).toMatch(/<button[^>]*disabled=""[^>]*data-assistant-stop/)
    expect(box({ isSending: true })).toMatch(/<button[^>]*disabled=""[^>]*data-assistant-send/)
  })
  test('counts characters as people do, and says when there is one too many', () => {
    const most = '😀'.repeat(STUDIO_ASSISTANT_LIMITS.messageChars)
    expect(box({ text: most })).not.toContain('aria-invalid')
    const over = box({ text: `${most}a` })
    expect(over).toContain('aria-invalid="true"')
    expect(words(over)).toContain('20,001 of 20,000 characters. Shorten it to send it.')
  })
})

describe('documents', () => {
  const read: StudioChatDocument = { id: idOf(50), name: 'refunds <v2>.pdf', pages: 1_200, scanned: 2, chars: 5_000 }
  const box = (documents: Attached[], more: Partial<ComponentProps<typeof Composer>> = {}) =>
    html(<Composer text="" onText={nothing} isFirst isWriting={false} isSending={false} isStopping={false} box={{ current: null }} documents={documents} onDocuments={nothing} onRemoveDocument={nothing} onSend={nothing} onStop={nothing} {...more} />)
  const attached = (more: Partial<Attached>): Attached => ({ key: 'd1', name: read.name, state: 'ready', document: read, problem: null, ...more })

  test('the box says what can be attached, and then what waits', () => {
    expect(words(box([]))).toContain('You can also attach a written procedure: a PDF, a Word file or a text.')
    const page = box([attached({})])
    expect(words(page)).toContain('refunds <v2>.pdf 1,200 pages. 2 pages are pictures and were not read.')
    expect(words(page)).toContain('Send it as it is, and the assistant builds the agent from the documents.')
    expect(page).toContain('aria-label="Remove refunds &lt;v2&gt;.pdf"')
    // the examples are for somebody who has nothing yet
    expect(page).not.toContain('data-assistant-example')
    expect(words(box([attached({ document: { ...read, pages: null, scanned: 0 } })]))).toContain('.pdf 5,000 characters')
    expect(words(box([attached({ state: 'reading', document: null })]))).toContain('Reading the file…')
  })
  test('one that was not taken says why, and stays until the person takes it out', () => {
    const page = box([attached({ state: 'failed', document: null, problem: { key: 'studio.assistant.documents.errors.size', values: { max: 20 } } }), attached({ key: 'd2', name: '', state: 'failed', document: null, problem: { key: 'studio.assistant.documents.errors.tooMany', values: { max: 10 } } })])
    expect(words(page)).toContain('This file is larger than 20 MB.')
    expect(words(page)).toContain('A chat can have at most 10 documents')
    expect(page).toContain('aria-label="Close this message"')
    expect(page.match(/role="alert"/g)).toHaveLength(2)
  })
  test('nothing changes while a message is sent', () => {
    const page = box([attached({})], { isSending: true })
    expect(page).toMatch(/<button[^>]*disabled=""[^>]*data-assistant-attach/)
    expect(page).toMatch(/<button[^>]*disabled=""[^>]*data-document-remove/)
  })
  test('in the chat: the message has its documents, and the answer says how far it is and what it found', () => {
    const show = (more: Partial<StudioChatMessage>, status: StudioChatMessage['status'] = 'done') =>
      html(<Conversation messages={[message(1, 'person', { text: 'Go', documents: [read] }), status === 'streaming' ? writing(2, more) : message(2, 'assistant', { status, ...more })]} isSending={false} versionPath={() => ''} onAnswer={nothing} onGoOn={nothing} proposals={null} />)
    const reading = show({ reading: { done: 3, of: 12, rules: null } }, 'streaming')
    expect(words(reading)).toContain('Go refunds <v2>.pdf 1,200 pages.')
    expect(words(reading)).toContain('Reading the documents: 3 of 12 parts.')
    expect(reading).toMatch(/role="progressbar" aria-label="The assistant reads the documents."[^>]*aria-valuemax="12"[^>]*aria-valuenow="3"/)
    expect(words(show({ reading: { done: 12, of: 12, rules: 16 }, text: 'Here.' }))).toMatch(/16 rules were found in the documents\. Here\./)
    expect(words(show({ reading: { done: 2, of: 2, rules: 0 } }))).toContain('No rule was found in the documents.')
    const stopped = show({ reading: { done: 3, of: 12, rules: null }, error: 'cost_limit' }, 'failed')
    expect(words(stopped)).toContain('Only a part of the documents was read: 3 of 12.')
    expect(stopped).toContain('data-assistant-go-on')
  })
  test('a screen reader hears once that the documents are read', () => {
    const live = (more: Partial<StudioChatMessage>) => liveWords(i18n.t, [writing(2, more)], false)
    expect([live({ reading: { done: 3, of: 12, rules: null } }), live({ reading: { done: 4, of: 12, rules: null } })]).toEqual(['The assistant reads the documents.', 'The assistant reads the documents.'])
    expect(live({ reading: { done: 12, of: 12, rules: 2 } })).toBe('')
    expect(live({ reading: { done: 12, of: 12, rules: 2 }, text: 'I read it. An' })).toBe('I read it.')
  })
})

describe('the conversation', () => {
  const show = (messages: StudioChatMessage[], isSending = false) => html(<Conversation messages={messages} isSending={isSending} versionPath={(version) => `/v/${version}`} onAnswer={nothing} onGoOn={nothing} proposals={null} />)
  const questions: AgentChatQuestion[] = [{ id: 'q1', kind: 'choice', text: 'Who approves above the limit?', options: [{ id: 'a', label: 'Finance' }, { id: 'b', label: 'The team lead' }], recommended: 'a', other: true }]

  test('what the person wrote stands as they wrote it: no markup, and its own direction', () => {
    const page = show([message(1, 'person', { text: '**Zahle** <b>nie</b> zweimal\nلا تدفع' })])
    expect(page).toContain('**Zahle** &lt;b&gt;nie&lt;/b&gt; zweimal\nلا تدفع')
    expect(page).toContain('dir="auto"')
  })
  test('an answer is drawn as its markup says, never as HTML, and without its pictures', () => {
    const page = show([message(1, 'assistant', { text: 'It is **ready**.\n\n<img src=x onerror=alert(1)>\n\n![cat](https://x.test/a.png)' })])
    expect(page).toContain('<strong>ready</strong>')
    expect(page).not.toContain('<img')
  })
  test('the open card can be answered; a line about a draft after it does not close it, a message does', () => {
    const asks = message(1, 'assistant', { text: 'One thing is missing.', questions })
    expect(show([asks])).toContain('data-questions-state="open"')
    expect(show([asks, message(2, 'note', { note: { kind: 'refused', files: ['a.yaml'] } })])).toContain('data-questions-state="open"')
    const answered = show([asks, message(2, 'person', { text: 'Finance', answers: { messageId: idOf(1), skipped: false, answers: [{ questionId: 'q1', optionId: 'a' }] } }), writing(3)])
    expect(answered).toContain('data-questions-state="answered"')
    // The answers are on the card, so they are not a message for the eyes too
    expect(answered).toMatch(/class="sr-only" data-assistant-message="answers"/)
    expect(show([asks, message(2, 'person', { text: 'Something else' }), writing(3)])).toContain('data-questions-state="closed"')
    // Not before the answer has ended: more questions may come
    expect(show([writing(1, { questions })])).not.toContain('data-questions-state')
  })
  test('every reason of a failed answer has its words, and only the last one can go on', () => {
    for (const error of STUDIO_ANSWER_ERRORS) {
      const page = show([message(1, 'assistant', { status: 'failed', error })])
      expect(page, error).toContain(`data-assistant-failed="${error}"`)
      expect(words(page), error).not.toContain('studio.assistant')
      expect(page.includes('data-assistant-go-on'), error).toBe(!['context_full', 'runner_time_limit', 'plan_limit', 'feature_disabled'].includes(error))
    }
    expect(show([message(1, 'assistant', { status: 'failed', error: 'timeout' }), message(2, 'person', { text: 'Again' }), writing(3)])).not.toContain('data-assistant-go-on')
  })
  test('a stopped answer keeps its words and says that it was stopped', () => {
    expect(words(show([message(1, 'assistant', { status: 'canceled', text: 'First I read' })]))).toContain('First I read You stopped the answer. What is there stays.')
  })
  test('what became of a draft: taken with the way to its version, thrown away, and overtaken by somebody else', () => {
    const files = ['a.yaml', 'b.yaml', 'c.yaml', 'd.yaml', 'e.yaml', 'f.yaml', 'g.yaml']
    const page = show([message(1, 'note', { note: { kind: 'accepted', version: 5, files } }), message(2, 'note', { note: { kind: 'refused', files: ['a.yaml'] } }), message(3, 'note', { note: { kind: 'outdated', files } })])
    expect(page).toContain('href="/v/5"')
    expect(words(page)).toContain('You took 7 files. They are in version 5.')
    expect(words(page)).toContain('You threw the draft of a.yaml away.')
    expect(words(page)).toContain('Somebody changed the same places in 7 files of the project, so the drafts of them are gone: a.yaml, b.yaml, c.yaml, d.yaml, e.yaml, and 2 more.')
  })
  test('a screen reader hears whole sentences while the answer grows, and then how it ended', () => {
    const live = (last: StudioChatMessage, hasDraft = false) => liveWords(i18n.t, [message(1, 'person', { text: 'Go' }), last], hasDraft)
    expect(live(writing(2, { text: 'I read the order. Then I lo' }))).toBe('I read the order.')
    expect(live(message(2, 'assistant', { text: 'x' }))).toBe('The assistant answered.')
    expect(live(message(2, 'assistant', { text: 'x' }), true)).toBe('The assistant answered, and a draft waits for you.')
    expect(live(message(2, 'assistant', { questions }), true)).toBe('The assistant asks you a question.')
    expect(live(message(2, 'assistant', { status: 'canceled' }))).toBe('You stopped the answer. What is there stays.')
    expect(live(message(2, 'assistant', { status: 'failed', error: 'lost' }))).toContain('was lost')
    expect(liveWords(i18n.t, [], false)).toBe('')
  })
})

test('the chats of the person: which one is busy, and in which a draft waits', () => {
  const page = words(html(<ChatList chats={[summary({ busy: true }), summary({ id: idOf(101), title: 'مرحبا', draftFiles: 1 }), summary({ id: idOf(102), draftFiles: 3 })]} pathOf={(id) => `/${id}`} onRemove={async () => {}} />))
  for (const part of ['The assistant is answering', 'مرحبا', '1 file waits for your decision', '3 files wait for your decision']) expect(page).toContain(part)
  expect(html(<ChatList chats={[]} pathOf={String} onRemove={async () => {}} />)).toBe('')
})

describe('the draft', () => {
  const EMPTY = sideOf(new Map(), NO_APPS)
  const filesOf = (texts: TextFiles) => new Map(Object.entries(texts).map(([path, text]) => [path, new TextEncoder().encode(text)]))
  const show = (of: StudioDraft, more: Partial<ComponentProps<typeof Draft>> = {}) => {
    const place = { form: 'words' as const, file: null, line: null, workflow: null, step: null, side: 'after' as const }
    return html(<Draft draft={of} before={EMPTY} place={place} pathOf={({ form = 'words', file }) => `/draft?show=${form}&file=${file ?? ''}`} mapPath="/map" isWriting={false} doing={null} problem={null} onTake={nothing} onRefuse={async () => {}} onAsk={nothing} {...more} />)
  }
  const finding = (more: Partial<StudioFinding> = {}): StudioFinding => ({ code: 'NO_SUCH_ACTION', severity: 'error', file: 'workflows/refund.yaml', line: 12, path: [], message: 'There is no action pay-back.', fix: 'Write ontology/actions/pay-back.yaml.', ...more })

  test('a file that had gaps only before is no mistake: the draft fills them (#2211)', () => {
    const from = draft()
    const withFiles = (...unreadable: { file: string; before: boolean; after: boolean }[]) => show(draft({ comparison: { ...from.comparison!, unreadable } }))
    const [filled, broken] = [{ file: 'ontology/actions/book.yaml', before: true, after: false }, { file: 'agents/desk.yaml', before: false, after: true }]
    const only = withFiles(filled)
    expect(only).toContain('data-draft-repairs="1"')
    expect(words(only)).toContain('ontology/actions/book.yaml')
    expect(words(only)).not.toMatch(/ha(s|ve) a mistake/)
    const both = withFiles(filled, broken)
    expect(both).toContain('data-draft-repairs="1"')
    expect(words(both)).toMatch(/agents\/desk\.yaml/)
    expect(withFiles(broken)).not.toContain('data-draft-repairs')
  })
  test('says what it is for, that nothing is saved, the changes as sentences, and has one button for all of it', () => {
    const page = show(draft())
    for (const part of ['Refunds up to 100 euros without a person.', 'Compared with version 2, the newest one. Nothing of it is in the project yet.', 'The check finds nothing wrong.', 'Refund a customer', 'Take it into the project', 'Throw it away']) expect(words(page), part).toContain(part)
    expect(page).toContain('data-draft-take="2"')
    expect(page.match(/type="checkbox" (?:[^>]* )?checked=""|checked=""[^>]*data-draft-file/g)).toHaveLength(2)
  })
  test('that touches tests of the project says so first: which ones, and why in the words of the assistant', () => {
    const [GONE, OTHER] = ['tests/large-refund.yaml', 'tests/small-refund.yaml']
    const page = show(draft({ tests: { changed: [OTHER], deleted: [GONE], because: 'The policy says 300 euros <b>since</b> May.' } }))
    for (const part of ['This draft changes what the project asks for in 2 of its tests, judges and wishes:', `${GONE}: taken out`, `${OTHER}: asks for something else`, 'Why, in the assistant’s words:', 'The policy says 300 euros <b>since</b> May.']) expect(words(page), part).toContain(part)
    expect(page).not.toContain('<b>')
    expect(page.indexOf('data-draft-tests=')).toBeLessThan(page.indexOf('data-draft-check'))
    expect(words(show(draft({ tests: { changed: [OTHER], deleted: [], because: '' } })))).toContain('The assistant did not say why. Look at the change before you take it.')
    expect(show(draft())).not.toContain('data-draft-tests=')
  })
  test('what is still wrong after the last round is there to read, not folded in, and the draft can be taken all the same', () => {
    const page = show(draft({ check: { ok: false, errors: 52, warnings: 0, findings: [finding(), finding({ line: 20 })], rest: 50, waiting: [] } }))
    expect(words(page)).toContain('The check still finds 52 things to repair.')
    expect(words(page)).toContain('There is no action pay-back. Write ontology/actions/pay-back.yaml.')
    expect(words(page)).toContain('And 50 more.')
    expect(page.slice(0, page.indexOf('data-draft-findings'))).not.toContain('<details')
    expect(page).not.toMatch(/disabled=""[^>]*data-draft-take/)
  })
  test('warnings are folded in, and what the owners of the map still approve is said', () => {
    const page = show(draft({ check: { ok: true, errors: 0, warnings: 1, findings: [finding({ severity: 'warning' })], rest: 0, waiting: ['ontology/actions/pay.yaml'] } }))
    expect(words(page)).toContain('The check finds nothing wrong.')
    expect(page.slice(0, page.indexOf('data-draft-findings'))).toContain('<details')
    expect(words(page)).toContain('1 entry of the business map will wait for the approval of its owner.')
    expect(page).toContain('href="/map"')
  })
  test('while the assistant works on it, and while a decision is on its way, nothing can be pressed', () => {
    const page = show(draft(), { isWriting: true })
    expect(page).toMatch(/disabled=""[^>]*data-draft-take/)
    expect(page).toMatch(/disabled=""[^>]*data-draft-refuse/)
    expect(words(page)).toContain('The assistant still works on this draft.')
    expect(words(show(draft(), { doing: 'take' }))).toContain('Saving…')
  })
  test('files that somebody else changed meanwhile are named; the others can be taken; with none left only throwing away is possible', () => {
    const conflicts = [{ file: 'agents/reader.yaml', path: ['goal'], what: 'value' as const }, { file: 'agents/reader.yaml', path: ['title'], what: 'value' as const }]
    const page = show(draft({ conflicts }))
    expect(page).toContain('data-draft-conflicts="1"')
    expect(words(page)).toContain('Somebody changed the same place of this file meanwhile, so it cannot be taken:')
    expect(page).toContain('data-draft-take="2"')
    const none = show(draft({ conflicts, files: [], check: null, comparison: null }))
    expect(none).not.toContain('data-draft-take')
    expect(none).toContain('data-draft-refuse')
    expect(none).not.toContain('data-draft-view')
  })
  test('a package that is too large to compare: that is said, with the way to the files', () => {
    const page = show(draft({ comparison: null, check: null }))
    expect(words(page)).toContain('This draft is too large to compare in words and in the picture.')
    expect(words(page)).toContain('This package is too large to be checked here.')
    expect(page).toContain('href="/draft?show=files&amp;file="')
  })
  test('a file with a mistake is named, because nobody can say in words what changed in it', () => {
    const { comparison } = draft()
    expect(words(show(draft({ comparison: { ...comparison!, changes: [], total: { riskier: 0, unclear: 0, neutral: 0, safer: 0 }, unreadable: [{ file: 'workflows/refund.yaml', before: false, after: true }] } })))).toContain('workflows/refund.yaml has a mistake')
  })
  test('in the files: the lines that come and go against the version that it lies on', () => {
    const before = refund()
    const after = raisedLimit(before)
    const path = 'ontology/actions/book-refund.yaml'
    const page = show(draft({ files: [{ path, change: 'changed', content: after[path]! }] }), { before: sideOf(filesOf(before), NO_APPS), place: { form: 'files', file: path, line: null, workflow: null, step: null, side: 'after' } })
    expect(page).toMatch(/data-line="removed".*?max: &quot;5000\.00&quot;/)
    expect(page).toMatch(/data-line="added".*?max: &quot;8000\.00&quot;/)
  })
  test('before the files of its version are there, the page waits with the comparison', () => {
    expect(words(show(draft(), { before: null }))).toContain('Reading the files…')
  })
})

test('every problem that the service names has its words', () => {
  const said = (status: number, code: string, details: Record<string, unknown> = {}) => {
    const { key, values } = assistantProblem({ status, code, details })
    const text = i18n.t(key, values)
    expect(text, code).not.toBe(key)
    return text
  }
  expect(said(409, 'turn_in_progress')).toContain('still answering')
  expect(said(409, 'chat_full')).toContain('This chat is full')
  expect(said(409, 'agent_not_ready', { reason: 'no_connection' })).toContain('no AI connection')
  expect(said(402, 'quota_exceeded', { limitKey: 'specs.agent.daily_cost' })).toContain('cost limit of today')
  expect(said(402, 'quota_exceeded', { limitKey: 'specs.agent.daily_cost', held: true })).toContain('Try again in a few minutes')
  expect(said(409, 'questions_closed')).toContain('answered already')
  expect(said(409, 'conflict', { reason: 'draft_changed' })).toContain('The draft is another one by now')
  expect(said(409, 'conflict', { reason: 'same_place_changed' })).toContain('Somebody changed the same place')
  expect(said(409, 'limit_reached', { limit: 'studio_chats', max: 100 })).toContain('You have 100 chats')
  expect(said(413, 'limit_reached', { limit: 'studio_assistant_package' })).toContain('too large for the assistant')
  expect(said(429, 'rate_limited', { limit: 40, resetsAt: AT })).toMatch(/asked the assistant 40 times today.*Dec 25, 2026/)
  expect(said(429, 'rate_limited')).not.toContain('today')
  expect(said(422, 'personal_data_refused')).toContain('personal data')
  expect(said(403, 'forbidden')).toContain("Your role can't do this")
  expect(assistantProblem({ status: 403, code: 'feature_disabled' }).switchedOff).toBe(true)
  expect(assistantProblem({ status: 401, code: 'unauthenticated' }).silent).toBe(true)
})
