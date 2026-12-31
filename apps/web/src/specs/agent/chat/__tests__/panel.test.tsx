/**
 * SAG-09 step 8: the Ask the agent view as drawn. The question box counts characters and refuses a question over
 * the limit; a streaming answer shows Cancel and announces one whole sentence at a time; an ended answer shows its
 * chips, its problem, the note when the tools were not reachable and its proposals' buttons (applied: what happened);
 * Delete chat asks first.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { AGENT_CHAT_LIMITS, type AgentChat, type AgentChatMessage, type AgentChatProposal } from '@nexgile/platform-client'
import { en, render, textOf } from '../../../__tests__/fixtures'
import { AskAgentView, liveWords, type AskAgentViewProps } from '../AskAgentPanel'
import type { ChatState } from '../store'
import { filterSkills, type ChatSkill, type SkillsState } from '../skill-menu'
import { SkillMenuList } from '../SkillPicker'

const CHAT = '01a2273d-97a2-7000-9e62-0000000000a1'
const DOC = '01a2273d-97a2-7000-9e62-0000000000d1'
const AT = '2026-12-04T10:00:00.000Z'
const place = { orgSlug: 'acme', projectKey: 'AGT' }

const chat: AgentChat = { id: CHAT, projectId: DOC, title: 'How does sign-in work?', context: null, automation: null, messageCount: 2, streaming: false, needsInput: false, unread: false, pinnedAt: null, archivedAt: null, model: null, createdAt: AT, updatedAt: AT }
const answer = (over: Partial<AgentChatMessage> = {}): AgentChatMessage => ({
  id: '01a2273d-97a2-7000-9e62-0000000000b2',
  chatId: CHAT,
  role: 'agent',
  text: 'Two steps.',
  status: 'done',
  errorCode: null,
  seq: 2,
  citations: [],
  proposals: [],
  toolsUnreachable: false,
  costUsd: 0.01,
  model: null,
  createdAt: AT,
  finishedAt: AT,
  ...over,
})
const question: AgentChatMessage = answer({ id: '01a2273d-97a2-7000-9e62-0000000000b1', role: 'person', text: 'How does sign-in work?', costUsd: null })

const view = (state: Partial<ChatState> = {}, over: Partial<AskAgentViewProps> = {}) =>
  render(
    createElement(AskAgentView, {
      state: { chats: [chat], chatId: CHAT, messages: [question, answer()], opening: false, busy: false, draft: '', skill: null, problem: null, references: [], files: [], notices: [], ...state },
      place,
      locale: 'en',
      confirmingDelete: null,
      onOpen: () => {},
      onDraft: () => {},
      onSend: () => {},
      onCancel: () => {},
      onAskDelete: () => {},
      onDelete: () => {},
      onApply: () => {},
      ...over,
    }),
  )

/** The text with the names in its sentences, which are links, as one reads it. */
const sentences = (html: string) => textOf(html.replace(/<a [^>]*data-proposal-made=[^>]*>([^<]*)<\/a>/g, '$1'))

describe('the question box', () => {
  test('Ask is off with no question, on with one, and off past the limit with the reason', () => {
    expect(view()).toMatch(/<button[^>]*disabled=""[^>]*data-chat-send=""/)
    const ok = view({ draft: 'Why two steps?' })
    expect(ok).not.toMatch(/<button[^>]*disabled=""[^>]*data-chat-send=""/)
    const counts = { count: '14', max: AGENT_CHAT_LIMITS.messageChars.toLocaleString('en') }
    expect(textOf(ok)).toContain(en('specs.agent.drawer.hint', counts))
    expect(textOf(view({ draft: 'Why two steps?' }, { layout: 'split' }))).toContain(en('specs.agent.chat.hint', counts))
    const long = view({ draft: 'x'.repeat(AGENT_CHAT_LIMITS.messageChars + 1) })
    expect(long).toContain('aria-invalid="true"')
    expect(long).toMatch(/<button[^>]*disabled=""[^>]*data-chat-send=""/)
    expect(textOf(long)).toContain('Shorten the question to send it.')
  })
})

describe('a streaming answer', () => {
  test('shows Cancel, hides its raw markers and announces whole sentences only', () => {
    const streaming = answer({ status: 'streaming', text: `The code is asked [doc:${DOC}#a]. It locks after`, finishedAt: null })
    const html = view({ messages: [question, streaming] })
    expect(html).toContain('data-chat-cancel=""')
    expect(html).toContain('aria-busy="true"')
    expect(html).not.toContain(`[doc:${DOC}`)
    expect(html).toMatch(/aria-live="polite"[^>]*>The code is asked\.<\/p>/)
    // a second question waits for the answer
    expect(view({ messages: [question, streaming], draft: 'And?' })).toMatch(/<button[^>]*disabled=""[^>]*data-chat-send=""/)
  })

  test('the live region says when it ended, or why not', () => {
    const t = (k: string) => en(k)
    expect(liveWords([question, answer()], t)).toBe(en('specs.agent.chat.answered'))
    expect(liveWords([question, answer({ status: 'failed', errorCode: 'timeout' })], t)).toBe(en('specs.agent.chat.errors.timeout'))
    expect(liveWords([question, answer({ status: 'canceled' })], t)).toBe(en('specs.agent.chat.canceled'))
    expect(liveWords([], t)).toBe('')
  })
})

describe('an answer that ended', () => {
  test('its citations are chips, its problem and its tools note show', () => {
    const cited = answer({
      text: `Two steps [doc:${DOC}#two-steps].`,
      citations: [{ kind: 'doc', marker: `[doc:${DOC}#two-steps]`, documentId: DOC, blockId: 'two-steps', specId: null, specName: null, specSlug: null, documentKind: 'product', documentName: 'product', title: 'Product' }],
      toolsUnreachable: true,
    })
    const html = view({ messages: [question, cited] })
    expect(html).toContain('href="/o/acme/specs/AGT/product/product#two-steps"')
    expect(html).toContain('data-answer-tools-note=""')
    const failed = view({ messages: [question, answer({ status: 'failed', errorCode: 'cost_limit', text: '' })] })
    expect(failed).toContain('data-answer-problem="cost_limit"')
    expect(textOf(failed)).toContain(en('specs.agent.chat.errors.costLimit'))
  })

  test('RPO-13: a card stands under the answer it names, once that answer ended, and under no other', () => {
    const card = createElement('p', { 'data-the-card': '' }, 'The card')
    const later = answer({ id: '01a2273d-97a2-7000-9e62-0000000000b4', seq: 4, text: 'A later answer.' })
    const html = view({ messages: [question, answer(), later] }, { answerCard: { messageId: answer().id, card } })
    expect(html.match(/data-the-card/g)).toHaveLength(1)
    expect(html.indexOf('data-the-card')).toBeLessThan(html.indexOf('A later answer.'))
    expect(view({ messages: [question, answer({ status: 'streaming', finishedAt: null })] }, { answerCard: { messageId: answer().id, card } })).not.toContain('data-the-card')
    expect(view({ messages: [question, later] }, { answerCard: { messageId: answer().id, card } })).not.toContain('data-the-card')
  })

  test('a proposal has its button; an applied one says what happened instead', () => {
    const suggestion: AgentChatProposal = { id: 'p1', kind: 'suggestion', documentId: DOC, documentTitle: 'Requirements', summary: 'Say two steps', changes: [{ find: 'one', replace: 'two' }], applied: null }
    const items: AgentChatProposal = { id: 'p2', kind: 'work_items', summary: 'Track the lockout', specId: null, items: [{ title: 'Lock after five tries' }], applied: null }
    const html = view({ messages: [question, answer({ proposals: [suggestion, items] })] })
    expect(textOf(html)).toContain(en('specs.agent.chat.proposal.suggestion', { count: 1, title: 'Requirements' }))
    expect(html).toContain('data-proposal-apply="p1"')
    expect(html).toContain('data-proposal-apply="p2"')
    // two buttons can have the same words: each is described by the proposal it belongs to
    const about = [...html.matchAll(/<button[^>]*aria-describedby="([^"]+)"[^>]*data-proposal-apply="p\d"/g)].map((m) => textOf(html.split(`id="${m[1]}"`)[1]!.replace(/^[^>]*>/, '').split('</p>')[0]!))
    expect(about).toHaveLength(2)
    expect(new Set(about).size).toBe(2)
    for (const words of about) expect(words).not.toBe('')
    expect(textOf(html)).toContain(en('specs.agent.chat.proposal.suggest'))
    expect(textOf(html)).toContain(en('specs.agent.chat.proposal.create'))

    const done = view({
      messages: [
        question,
        answer({
          proposals: [
            { ...suggestion, applied: { at: AT, suggestionIds: [DOC], skipped: 1 } },
            { ...items, applied: { at: AT, workItems: [{ id: DOC, key: 'AGT-12' }] } },
          ],
        }),
      ],
    })
    expect(done).not.toContain('data-proposal-apply')
    expect(textOf(done)).toContain(`${en('specs.agent.chat.proposal.suggested', { count: 1 })} ${en('specs.agent.chat.proposal.skipped', { count: 1 })}`)
    expect(sentences(done)).toContain(en('specs.agent.chat.proposal.created', { keys: 'AGT-12' }))
    // applied before it could be taken back
    expect(done).not.toContain('data-proposal-take-back')
  })

  test('Take back stands on a card for as long as it says, only for whoever may press it; taken back, the card names what stayed and has its button again', () => {
    const items = { id: 'p2', kind: 'work_items' as const, summary: 'Create the item', specId: null, items: [{ title: 'Lock after five tries' }], applied: null }
    const until = (ms: number) => new Date(Date.now() + ms).toISOString()
    const card = (backUntil: string) => ({ messages: [question, answer({ proposals: [{ ...items, applied: { at: AT, backUntil, workItems: [{ id: DOC, key: 'AGT-12' }] } }] })] })
    const open = view(card(until(60_000)), { onTakeBack: () => {} })
    expect(open).toContain('data-proposal-take-back="p2"')
    expect(textOf(open)).toContain(en('specs.agent.chat.proposal.takeBackNote'))
    expect(open).toContain('href="/o/acme/specs/AGT/items/AGT-12"')
    // a day later, and where the chat is only read
    expect(view(card(until(-1)), { onTakeBack: () => {} })).not.toContain('data-proposal-take-back')
    expect(view(card(until(60_000)))).not.toContain('data-proposal-take-back')

    const back = view({ messages: [question, answer({ proposals: [{ ...items, takenBack: { at: AT, gone: 1, stays: [{ id: DOC, name: 'AGT-12' }] } }] })] }, { onTakeBack: () => {} })
    expect(sentences(back)).toContain('Taken back. AGT-12 stays: somebody worked on it since.')
    expect(back).toContain('data-proposal-apply="p2"')
    expect(back).not.toContain('data-proposal-take-back')
  })

  test('WI-1: the items extracted from a design, numbered, each with its purpose, acceptance and out of scope to open; the line names the design', () => {
    const extracted: AgentChatProposal = {
      id: 'p1',
      kind: 'work_items',
      summary: 'Six parts of the checkout design',
      specId: DOC,
      source: { documentId: DOC, title: 'Checkout: <Design>' },
      items: [
        { title: 'Show the cart summary', purpose: 'Buyers see what they pay for.\nBefore paying.', acceptance: ['The total matches the lines', 'Taxes are shown'], outOfScope: 'Discount codes (a later item).' },
        { title: 'Prendre les paiements par carte 💳 <b>now</b>' },
        { title: 'Record the order', acceptance: ['One row per order'], criteria: ['1.2', '3.1'] },
      ],
      applied: null,
    }
    const html = view({ messages: [question, answer({ proposals: [extracted] })] })
    expect(html).toMatch(/Record the order[\s\S]*data-proposal-item-criteria=""[\s\S]*1\.2, 3\.1/)
    expect(html.match(/data-proposal-item-criteria=""/g)).toHaveLength(1)
    expect(textOf(html)).toContain(en('specs.agent.chat.proposal.itemCriteria'))
    expect(textOf(html)).toContain(en('specs.agent.chat.proposal.workItemsFrom_other', { count: 3, title: 'Checkout: <Design>' }))
    expect(html).toContain('data-proposal-items=""')
    expect(html.match(/data-proposal-item="\d"/g)).toEqual(['data-proposal-item="0"', 'data-proposal-item="1"', 'data-proposal-item="2"'])
    // an item with a description opens it; an item with only a title is just its title
    expect(html.match(/<details>/g)).toHaveLength(2)
    expect(html).toContain('<summary class="min-h-6 cursor-pointer py-0.5 break-words">Show the cart summary</summary>')
    expect(html).toContain('data-proposal-item-purpose=""')
    expect(html).toContain('data-proposal-item-out-of-scope=""')
    expect(html.match(/data-proposal-item-acceptance=""/g)).toHaveLength(2)
    for (const k of ['itemPurpose', 'itemAcceptance', 'itemOutOfScope']) expect(textOf(html)).toContain(en(`specs.agent.chat.proposal.${k}`))
    expect(textOf(html)).toContain('The total matches the lines')
    // what the agent wrote is text, never markup
    expect(html).toContain('Prendre les paiements par carte 💳 &lt;b&gt;now&lt;/b&gt;')
    expect(html).not.toContain('<b>now</b>')
    expect(html).toContain('data-proposal-apply="p1"')

    const done = view({ messages: [question, answer({ proposals: [{ ...extracted, applied: { at: AT, workItems: [{ id: DOC, key: 'SHOP-7' }], duplicates: [{ key: 'SHOP-1', title: 'Show the cart summary' }, { key: 'SHOP-2', title: 'Record the order' }] } }] })] })
    expect(done).not.toContain('data-proposal-apply')
    expect(sentences(done)).toContain(`${en('specs.agent.chat.proposal.created', { keys: 'SHOP-7' })} ${en('specs.agent.chat.proposal.duplicates_other', { count: 2, keys: 'SHOP-1, SHOP-2' })}`)
  })

  test('BRN-6: an item imported from a ticket shows the ticket it links to, with its host, in a new tab; an item without one shows none', () => {
    const imported: AgentChatProposal = {
      id: 'p1',
      kind: 'work_items',
      summary: 'Open tickets of the Cart capability',
      specId: null,
      items: [
        { title: 'Keep the cart for 30 days', purpose: 'From SHOP-14.', link: { url: 'https://acme-shop.atlassian.net/browse/SHOP-14', title: 'SHOP-14' } },
        { title: 'Panier partagé 🛒 <b>vite</b>', link: { url: 'https://acme-shop.atlassian.net/browse/SHOP-15' } },
        { title: 'Show the cart badge' },
      ],
      applied: null,
    }
    const html = view({ messages: [question, answer({ proposals: [imported] })] })
    expect(html.match(/data-proposal-item-link=""/g)).toHaveLength(2)
    expect(html).toContain('href="https://acme-shop.atlassian.net/browse/SHOP-14" target="_blank" rel="noopener noreferrer nofollow"')
    expect(textOf(html)).toContain(`${en('specs.agent.chat.proposal.itemLink')} SHOP-14 (acme-shop.atlassian.net)`)
    // without a title, the address itself; the title stays text
    expect(textOf(html)).toContain(`${en('specs.agent.chat.proposal.itemLink')} https://acme-shop.atlassian.net/browse/SHOP-15 (acme-shop.atlassian.net)`)
    expect(html).toContain('Panier partagé 🛒 &lt;b&gt;vite&lt;/b&gt;')
    // the words are apart in the text itself, not only on screen: tags taken out without a space for each
    const lines = [...html.matchAll(/<p[^>]*data-proposal-item-link=""[^>]*>([\s\S]*?)<\/p>/g)].map((m) => m[1]!.replace(/<[^>]*>/g, ''))
    expect(lines).toEqual([`${en('specs.agent.chat.proposal.itemLink')} SHOP-14 (acme-shop.atlassian.net)`, `${en('specs.agent.chat.proposal.itemLink')} https://acme-shop.atlassian.net/browse/SHOP-15 (acme-shop.atlassian.net)`])
  })

  test('JSY-1.2: an item that starts in another state than usual says which, and a blocked one why; the others say nothing', () => {
    const imported: AgentChatProposal = {
      id: 'p1',
      kind: 'work_items',
      summary: 'The open tickets of Basket',
      specId: null,
      items: [
        { title: 'Share a basket', status: 'in_progress' },
        { title: 'Show the right total', status: 'blocked', blockedReason: 'Waits for <i>tax</i> rates 🧾' },
        { title: 'Show the cart badge' },
      ],
      applied: null,
    }
    const html = view({ messages: [question, answer({ proposals: [imported] })] })
    expect([...html.matchAll(/data-proposal-item-status="(\w+)"/g)].map((match) => match[1])).toEqual(['in_progress', 'blocked'])
    expect(textOf(html)).toContain(`Share a basket ${en('specs.agent.chat.proposal.itemStatus', { status: en('specs.workItems.status.inProgress') })}`)
    // the reason opens with the item, and stays text
    expect(html.match(/<details>/g)).toHaveLength(1)
    expect(html).toMatch(/<details><summary[^>]*>Show the right total[\s\S]*data-proposal-item-blocked=""[\s\S]*Waits for &lt;i&gt;tax&lt;\/i&gt; rates 🧾/)
  })

  test('WLK-6: lines for a Done when are read whole before they are written, as text, with what happens to those that stand there', () => {
    const proposal: AgentChatProposal = {
      id: 'p3',
      kind: 'work_item_changes',
      summary: 'Criteria for the basket',
      changes: [
        { item: { id: DOC, key: 'BOOK-21', title: 'Show the basket' }, version: 3, addDoneWhen: ['An empty basket says “Your basket is empty”.', 'The total holds <b>tax</b>.'], reason: 'It has none yet.' },
        { item: { id: '01a2273d-97a2-7000-9e62-0000000000d2', key: 'BOOK-22', title: 'Share it' }, version: 1, addDoneWhen: ['The link works for a day.'], reason: 'It has none yet.' },
      ],
      applied: null,
    }
    const html = view({ messages: [question, answer({ proposals: [proposal] })] })
    expect(textOf(html)).toContain('BOOK-21 Show the basket gets 2 new lines under “Done when”:')
    expect(textOf(html)).toContain('BOOK-22 Share it gets a new line under “Done when”:')
    expect([...html.matchAll(/<ul[^>]*data-proposal-change-lines=""[^>]*>([\s\S]*?)<\/ul>/g)].map((m) => m[1]!.match(/<li/g)!.length)).toEqual([2, 1])
    expect(html).toContain('The total holds &lt;b&gt;tax&lt;/b&gt;.')
    // only what this card does: no word of phases or of canceling
    expect(html.match(/<p[^>]*data-proposal-note=""[^>]*>([\s\S]*?)<\/p>/)![1]).toBe(en('specs.agent.chat.proposal.itemChangesNoteLines'))
    expect(html).toMatch(/<button[^>]*data-proposal-apply="p3"[^>]*>Apply changes<\/button>/)
  })

  test('WI-2: work item changes list each item with a link, what happens to it and why; Apply changes; once applied, the keys changed', () => {
    const ref = (n: number, title: string) => ({ id: `01a2273d-97a2-7000-9e62-0000000000${String(n).padStart(2, '0')}`, key: `BOOK-${n}`, title })
    const proposal: AgentChatProposal = {
      id: 'p3',
      kind: 'work_item_changes',
      summary: 'Plan <the> unphased items',
      changes: [
        { item: ref(21, 'Reading streaks 📚'), version: 3, phase: { id: DOC, name: 'Core <reading>' }, reason: 'It waits for BOOK-14, which is in Core reading.' },
        { item: ref(22, 'Old idea'), version: 1, phase: null, reason: 'Not planned yet.' },
        { item: ref(24, 'Sign in with email'), version: 2, cancel: true, duplicateOf: ref(7, 'Email sign-in'), reason: '<script>alert(1)</script>' },
        { item: ref(25, 'Dark mode'), version: 1, cancel: true, reason: 'Out of scope now.' },
      ],
      applied: null,
    }
    const html = view({ messages: [question, answer({ proposals: [proposal] })] })
    expect(html).toContain('data-proposal-kind="work_item_changes"')
    expect(textOf(html)).toContain('Changes 4 work items')
    expect(html.match(/data-proposal-change="BOOK-\d+"/g)).toEqual(['data-proposal-change="BOOK-21"', 'data-proposal-change="BOOK-22"', 'data-proposal-change="BOOK-24"', 'data-proposal-change="BOOK-25"'])
    // each key opens its item
    expect(html).toContain('href="/o/acme/specs/AGT/items/BOOK-21"')
    expect(html).toContain('href="/o/acme/specs/AGT/items/BOOK-25"')
    expect(textOf(html)).toContain('BOOK-21 Reading streaks 📚 goes in Core <reading>')
    expect(textOf(html)).toContain('BOOK-22 Old idea leaves its phase')
    expect(textOf(html)).toContain('BOOK-24 Sign in with email merged into BOOK-7 (Email sign-in)')
    expect(textOf(html)).toContain('BOOK-25 Dark mode canceled')
    expect(textOf(html)).toContain('It waits for BOOK-14, which is in Core reading.')
    // cancels and merges stand out; what the agent wrote is text, never markup
    expect(html.match(/font-medium text-destructive/g)).toHaveLength(2)
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain('Core &lt;reading&gt;')
    expect(textOf(html)).toContain(`${en('specs.agent.chat.proposal.itemChangesNoteBoth')} ${en('specs.agent.chat.proposal.itemChangesNoteMerge')} ${en('specs.agent.chat.proposal.itemChangesNoteRestore')}`)
    expect(html).toMatch(/<button[^>]*data-proposal-apply="p3"[^>]*>Apply changes<\/button>/)
    // while the answer streams the button waits
    expect(view({ messages: [question, answer({ status: 'streaming', proposals: [proposal] })] })).toMatch(/<button[^>]*disabled=""[^>]*data-proposal-apply="p3"/)
    // RPO-7.2: an area's answer that was interrupted keeps what it had proposed, and that can be created
    const kept = view({ messages: [question, answer({ status: 'failed', errorCode: 'lost', proposals: [proposal] })] })
    expect(kept).toContain('data-proposal-apply="p3"')
    expect(kept).not.toMatch(/<button[^>]*disabled=""[^>]*data-proposal-apply="p3"/)

    const done = view({ messages: [question, answer({ proposals: [{ ...proposal, applied: { at: AT, changed: [ref(21, ''), ref(22, ''), ref(24, ''), ref(25, '')].map((r) => ({ id: r.id, key: r.key })) } }] })] })
    expect(done).not.toContain('data-proposal-apply')
    expect(done).not.toContain('data-proposal-note')
    expect(textOf(done)).toContain('Changed BOOK-21, BOOK-22, BOOK-24, BOOK-25.')
    // the list stays, so the person can read what was changed
    expect(done).toContain('data-proposal-change="BOOK-24"')
  })

  test('AGT-2.2: a document shows its text before Create and a link once made; a delete is red; each names its item', () => {
    const doc: AgentChatProposal = {
      id: 'p1',
      kind: 'document',
      summary: 'A design for billing',
      documentType: 'system_design',
      title: 'Billing <service>',
      name: 'billing-service',
      specType: null,
      flow: null,
      scope: 'service',
      markdown: '## Billing\n\n<script>alert(1)</script> Monthly 💳',
      applied: null,
    }
    const item = { type: 'work_item' as const, id: DOC, label: 'AGT-7 Lock after five tries' }
    const del: AgentChatProposal = { id: 'p2', kind: 'delete', summary: 'A duplicate', target: item, applied: null }
    const move: AgentChatProposal = { id: 'p3', kind: 'move', summary: 'Belongs to sign-in', target: item, to: null, applied: null }
    const html = view({ messages: [question, answer({ proposals: [doc, del, move] })] })
    expect(textOf(html)).toContain('New system design document: Billing <service>')
    expect(html).toContain('data-proposal-text=""')
    expect(textOf(html)).toContain(en('specs.agent.chat.proposal.documentTextNote'))
    // a one-page summary has its text at once: there is nothing to review in it
    const page = textOf(view({ messages: [question, answer({ proposals: [{ ...doc, documentType: 'product', scope: null, onePage: { of: { kind: 'product', id: null }, words: 90, sources: 3 } }] })] }))
    expect(page).toContain(en('specs.agent.chat.proposal.onePageTextNote'))
    expect(page).not.toContain('suggestions')
    // the text is drawn as the page will show it, without the signs it is written in: a source is its name, not its address
    const drawn = view({ messages: [question, answer({ proposals: [{ ...doc, documentType: 'product', scope: null, onePage: { of: { kind: 'product', id: null }, words: 90, sources: 3 }, markdown: '# Basket shop\n\n## What it is\n\n- A **saved** basket. [Saved basket](../specs/basket/requirements.md)\n- See [the law](https://law.example/basket)' }] })] })
    for (const sign of ['#', '**', '](', '../specs']) expect(textOf(drawn).slice(textOf(drawn).indexOf('Basket shop'))).not.toContain(sign)
    expect(drawn).toMatch(/role="heading"[^>]*><span>Basket shop</)
    expect(drawn).toMatch(/data-answer-unsafe-link="">Saved basket</)
    expect(drawn).toContain('href="https://law.example/basket"')
    // the agent's text is shown as text, never as markup
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; Monthly 💳')
    expect(html).toContain('data-proposal-kind="delete"')
    expect(html).toMatch(/<button[^>]*data-proposal-apply="p2"[^>]*>Delete…<\/button>/)
    expect(textOf(html)).toContain('Delete the work item AGT-7 Lock after five tries')
    expect(textOf(html)).toContain('Move AGT-7 Lock after five tries to the top level')


    const made = view({
      messages: [
        question,
        answer({ proposals: [{ ...doc, applied: { at: AT, created: { type: 'system_design', id: DOC, specId: null, specSlug: null, name: 'billing-service' }, suggestionIds: [DOC], skipped: 0 } }, { ...del, applied: { at: AT } }] }),
      ],
    })
    expect(made).not.toContain('data-proposal-text')
    expect(made).toContain('href="/o/acme/specs/AGT/design/billing-service"')
    expect(textOf(made)).toContain('Created Billing <service>. Added as 1 suggestion for review.')
    expect(textOf(made)).toContain(en('specs.agent.chat.proposal.deleted'))
  })

  test('BIG-2: with the switch a page can be read whole before Create, alone or with the others; without it the card is as before', () => {
    const doc = (id: string, over: object = {}): AgentChatProposal => ({ id, kind: 'document', summary: 'A page', documentType: 'feature', title: `Page ${id}`, name: `page-${id}`, specType: null, flow: null, scope: null, markdown: '## Overview\n\nText.', applied: null, ...over })
    const made = { at: AT, withText: true, created: { type: 'feature', id: DOC, specId: null, specSlug: null, name: 'page-p2' }, skipped: 0 }
    const messages = (...proposals: AgentChatProposal[]) => ({ messages: [question, answer({ proposals })] })
    const at = answer().id
    const two = messages(doc('p1'), doc('p2', { applied: made }), doc('p3', { documentType: 'note', title: 'Notes.md' }))
    const on = view(two, { withText: true, onApplyAll: async () => true })
    expect(on).toContain(`href="/o/acme/specs/AGT/take-over?chat=${CHAT}&amp;answer=${at}&amp;page=${at}.p1"`)
    expect(on).toContain(`href="/o/acme/specs/AGT/take-over?chat=${CHAT}&amp;answer=${at}"`)
    expect(textOf(on)).toContain('Read all 2 pages')
    // what is there already is opened by its own link, and a note is made as it is
    expect(on.match(/data-proposal-read=/g)).toHaveLength(1)
    expect(textOf(on)).toContain('Created Page p2, with its text.')
    expect(textOf(on)).toContain(en('specs.agent.chat.proposal.pageTextNote'))
    expect(textOf(on)).toContain(en('specs.agent.chat.proposal.noteTextNote'))
    expect(textOf(on)).not.toContain('as suggestions')
    // one page alone has only its own link
    expect(view(messages(doc('p1')), { withText: true })).not.toContain('data-proposals-read-all')
    // Create all is one press on the server where the pages have their text
    const calls = { client: { call: async () => { throw new Error('nothing is asked before the press') } } as never, orgId: DOC, projectId: DOC }
    const all = view(messages(doc('p1'), doc('p2'), doc('p3', { documentType: 'note', title: 'Notes.md' })), { withText: true, onApplyAll: async () => true, takes: calls })
    expect(textOf(all)).toContain(en('specs.agent.chat.proposal.createAll', { count: 3 }))
    expect(all.match(/data-proposals-create-all/g)).toHaveLength(1)
    const off = view(two, { onApplyAll: async () => true })
    expect(off).not.toContain('take-over')
    expect(textOf(off)).toContain(en('specs.agent.chat.proposal.documentTextNote'))
  })

  test("FB-3: a feedback proposal shows the quote, the new brief and the agent's reason as text, with its button; once applied, what changed and a link to the theme", () => {
    const THEME = '01a2273d-97a2-7000-9e62-0000000000e3'
    const triage: AgentChatProposal = {
      id: 'p7',
      kind: 'feedback',
      summary: 'FB-17 into THM-1 Checkout is slow, with a quote',
      change: {
        tool: 'triage_feedback',
        item: { id: DOC, number: 17, title: 'Stuck <b>at</b> payment', status: 'new', themeId: null },
        theme: { id: THEME, number: 1, title: 'Checkout is slow' },
        newTheme: null,
        quote: { text: 'Got **stuck** <img src=x onerror=alert(1)> 🛒', start: 0, end: 40 },
        also: [{ theme: null, newTheme: { title: 'Dark <i>mode</i>', description: null, feature: null }, quote: { text: 'and it is *too* bright', start: 41, end: 63 } }],
        coveredBy: null,
      },
      reason: 'The payment step hangs, as [THM-1](javascript:alert(1)) says.',
      applied: null,
    }
    const brief: AgentChatProposal = {
      id: 'p8',
      kind: 'feedback',
      summary: 'THM-1: a new brief',
      change: { tool: 'update_feedback_theme', theme: { id: THEME, number: 1, title: 'Checkout is slow' }, brief: '## What people say\n\nPaying takes a minute.' },
      reason: null,
      applied: null,
    }
    const merge: AgentChatProposal = {
      id: 'p9',
      kind: 'feedback',
      summary: 'Merge THM-4 into THM-1',
      change: { tool: 'merge_feedback_themes', into: { id: THEME, number: 1, title: 'Checkout is slow' }, themes: [{ id: DOC, number: 4, title: 'Checkout takes too long' }] },
      reason: 'Both ask for a faster checkout.',
      applied: null,
    }
    const html = view({ messages: [question, answer({ proposals: [triage, brief, merge] })] })
    expect(html.match(/data-proposal-kind="feedback"/g)?.length).toBe(3)
    expect(textOf(html)).toContain('Put FB-17 “Stuck <b>at</b> payment” in THM-1 “Checkout is slow”.')
    // the quote and the reason are text: no markup, no link, no image
    expect(html.match(/data-proposal-quote=""/g)?.length).toBe(2)
    // FDB-1: the second wish of the message, with the theme that will quote it
    expect(textOf(html)).toContain('It asks for something else too: quote it in a new theme “Dark <i>mode</i>”.')
    expect(textOf(html)).toMatch(/Quote for “Dark <i>mode<\/i>”\s*and it is \*too\* bright/)
    expect(textOf(html)).toContain('Got **stuck** <img src=x onerror=alert(1)> 🛒')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<b>at</b>')
    expect(html).not.toContain('href="javascript')
    expect(textOf(html)).toContain('Why: The payment step hangs, as [THM-1](javascript:alert(1)) says.')
    // the new brief folded, to read before pressing; the merge says what follows
    expect(html).toMatch(/<details[^>]*data-proposal-brief="">/)
    expect(textOf(html)).toContain('Paying takes a minute.')
    expect(textOf(html)).toContain('Their feedback items and quotes move to THM-1, and they are archived.')
    expect(html).toMatch(/<button[^>]*data-proposal-apply="p7"[^>]*>Triage<\/button>/)
    expect(html).toMatch(/<button[^>]*data-proposal-apply="p8"[^>]*>Update theme<\/button>/)
    expect(html).toMatch(/<button[^>]*data-proposal-apply="p9"[^>]*>Merge themes<\/button>/)
    // SCP-8: a drafted business case, field by field, each number with its mark and markup as text; gone once it was applied
    const drafted: AgentChatProposal = {
      ...brief,
      change: {
        tool: 'update_feedback_theme',
        theme: { id: THEME, number: 1, title: 'Checkout is slow' },
        case: { problem: 'Paying <img src=x onerror=alert(1)> hangs.', people: { amount: 40, basis: 'given', from: 'FB-17' }, valueAmount: { amount: 12, unit: 'hours a month', basis: 'guess', from: null } },
        caseSeen: null,
      },
    }
    const card = view({ messages: [question, answer({ proposals: [drafted] })] })
    expect(card).not.toContain('<img')
    for (const words of ['The drafted case', 'Paying <img src=x onerror=alert(1)> hangs.', '40 (Given by FB-17)', '12 hours a month (A guess)']) expect(textOf(card)).toContain(words)
    expect(card).toMatch(/<button[^>]*data-proposal-apply="p8"[^>]*>Update theme<\/button>/)

    const done = view({
      messages: [
        question,
        answer({
          proposals: [
            { ...triage, applied: { at: AT, theme: { id: THEME, number: 1 } } },
            { ...brief, applied: { at: AT, theme: { id: THEME, number: 1 } } },
            { ...merge, applied: { at: AT, theme: { id: THEME, number: 1 }, moved: { items: 4, quotes: 2 } } },
          ],
        }),
      ],
    })
    expect(done).not.toContain('data-proposal-apply=')
    expect(textOf(done)).toContain('FB-17 is in THM-1 now.')
    expect(textOf(done)).toContain('THM-1 updated.')
    expect(textOf(done)).toContain('Merged into THM-1: 4 feedback items, 2 quotes moved.')
    expect(done.match(/href="\/o\/acme\/specs\/AGT\/feedback\/themes\/THM-1"/g)?.length).toBe(3)
    // once applied, the brief and the merge's note are not offered again; the quote stays as the record
    expect(done).not.toContain('data-proposal-brief')
    expect(done).not.toContain('data-proposal-note')
    expect(done).toContain('data-proposal-quote=""')
  })

  test('RUL-8: a case for a rule of a feature says which one, on which side of its limit, and shows its words', () => {
    const rule = { ruleId: DOC, ref: 'R-1', text: 'Shipping is free from 50 EUR.', key: 'k', limit: '50 EUR', side: 'at' as const }
    const proposal: AgentChatProposal = {
      id: 'p9',
      kind: 'test_cases',
      summary: 'Cases for shipping',
      specId: null,
      specTitle: null,
      feature: { id: DOC, title: 'Shipping' },
      cases: [{ title: 'Exactly 50 EUR', steps: [{ action: 'Order for 50 EUR', expected: 'Shipping is 0' }], criteria: [], rules: [rule, { ruleId: DOC.replace(/.$/, '0'), ref: null, text: 'A name is <b>needed</b>.', key: 'n' }] }],
      applied: null,
    }
    const html = view({ testsWrite: true, messages: [question, answer({ proposals: [proposal] })] })
    expect(textOf(html)).toContain('1 test case for the rules of “Shipping”')
    expect(textOf(html)).toContain('Checks R-1 (At 50 EUR), A rule without an id')
    expect(textOf(html)).toContain('R-1 Shipping is free from 50 EUR.')
    expect(html).toContain('data-proposal-case-rules="2"')
    expect(html).not.toContain('<b>needed</b>')
  })

  test('TST-2.1: proposed test cases list each case with its criteria, steps and expected results; Create drafts only for a person who may create cases', () => {
    const proposal: AgentChatProposal = {
      id: 'p9',
      kind: 'test_cases',
      summary: 'Cases for <sign-in>',
      specId: DOC,
      specTitle: 'Sign-in',
      cases: [
        {
          title: 'Lock after five tries 🔒',
          description: 'Checks the lockout',
          preconditions: 'An account owner@acme.test',
          steps: [
            { action: 'Enter a wrong password five times', expected: 'The sixth try is refused' },
            { action: '<script>alert(1)</script>', expected: 'Nothing runs' },
          ],
          criteria: ['1.1', '1.2'],
        },
        { title: 'Unlock after an hour', steps: [{ action: 'Wait an hour', expected: 'Sign-in works' }], criteria: [] },
      ],
      applied: null,
    }
    const editor = view({ testsWrite: true, messages: [question, answer({ proposals: [proposal] })] })
    expect(editor).toContain('data-proposal-kind="test_cases"')
    expect(textOf(editor)).toContain('2 test cases for Sign-in')
    expect(textOf(editor)).toContain('Lock after five tries 🔒')
    expect(textOf(editor)).toContain('Checks 1.1, 1.2')
    expect(textOf(editor)).toContain('Checks no acceptance criterion')
    expect(textOf(editor)).toContain('Checks the lockout')
    expect(textOf(editor)).toContain('An account owner@acme.test')
    expect(textOf(editor)).toContain('Expected: The sixth try is refused')
    expect(editor.match(/data-proposal-step="/g)?.length).toBe(3)
    expect(editor).toContain('aria-label="2 steps"')
    expect(editor).toContain('aria-label="1 step"')
    // the agent's text is text, never markup
    expect(editor).not.toContain('<script>')
    expect(editor).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(textOf(editor)).toContain(en('specs.agent.chat.proposal.testCasesNote'))
    expect(editor).toMatch(/<button[^>]*data-proposal-apply="p9"[^>]*>Create drafts<\/button>/)

    // a commenter or a viewer: no button, and a note saying who can
    const commenter = view({ testsWrite: false, messages: [question, answer({ proposals: [proposal] })] })
    expect(commenter).not.toContain('data-proposal-apply="p9"')
    expect(textOf(commenter)).toContain(en('specs.agent.chat.proposal.testCasesNotAllowed'))
    expect(textOf(commenter)).toContain('Lock after five tries 🔒')
    // rights not read yet: no button either (never shown and then refused)
    const unknown = view({ testsWrite: null, messages: [question, answer({ proposals: [proposal] })] })
    expect(unknown).not.toContain('data-proposal-apply="p9"')
    expect(textOf(unknown)).toContain(en('specs.agent.chat.proposal.testCasesNote'))
    // the other kinds keep their button whatever the tests rights
    const suggestion: AgentChatProposal = { id: 'p1', kind: 'suggestion', documentId: DOC, documentTitle: null, summary: 'S', changes: [{ find: 'a', replace: 'b' }], applied: null }
    expect(view({ testsWrite: false, messages: [question, answer({ proposals: [suggestion] })] })).toContain('data-proposal-apply="p1"')

    // once made: the keys and a link to the Draft list; no note and no button
    const made = view({ testsWrite: true, messages: [question, answer({ proposals: [{ ...proposal, applied: { at: AT, testCases: [{ id: DOC, number: 4 }, { id: CHAT, number: 5 }] } }] })] })
    expect(sentences(made)).toContain('Created Draft test cases TC-4, TC-5.')
    expect(made).toContain('href="/o/acme/specs/AGT/tests?status=draft"')
    expect(made).not.toContain('data-proposal-apply="p9"')
    expect(made).not.toContain('data-proposal-note')
  })

  test('KB-4: a proposed note that links work items proposed with it says to create them first; one without such links, or created, does not', () => {
    const items: AgentChatProposal = { id: 'p1', kind: 'work_items', summary: 'Action items', specId: null, items: [{ title: 'Beta sign-up page', purpose: 'Owner: Tom', type: 'feature' }], applied: null } as AgentChatProposal
    const note: AgentChatProposal = {
      id: 'p2',
      kind: 'document',
      summary: 'Meeting notes',
      documentType: 'note',
      title: 'Planning meeting 2026-12-15',
      name: 'planning-meeting-2026-12-15',
      specType: null,
      flow: null,
      scope: null,
      markdown: '## Action items\n\n- [Beta sign-up page](proposal:p1/1). Owner: Tom.',
      applied: null,
    }
    const html = view({ messages: [question, answer({ proposals: [items, note] })] })
    expect(html).toContain('data-proposal-links=""')
    expect(textOf(html)).toContain(en('specs.agent.chat.proposal.noteLinksNote'))
    expect(textOf(html)).toContain(en('specs.agent.chat.proposal.noteTextNote'))
    // no link to a proposal, a document that is not a note, or a note already created: no line
    expect(view({ messages: [question, answer({ proposals: [{ ...note, markdown: '## Action items\n\n- Beta sign-up page' }] })] })).not.toContain('data-proposal-links')
    expect(view({ messages: [question, answer({ proposals: [{ ...note, documentType: 'product' }] })] })).not.toContain('data-proposal-links')
    const made = view({ messages: [question, answer({ proposals: [{ ...note, applied: { at: AT, created: { type: 'note', id: DOC, specId: null, specSlug: null, name: 'planning-meeting-2026-12-15' }, suggestionIds: [], skipped: 0 } }] })] })
    expect(made).not.toContain('data-proposal-links')
  })

  test('a proposal cannot be applied while its answer streams', () => {
    const suggestion: AgentChatProposal = { id: 'p1', kind: 'suggestion', documentId: DOC, documentTitle: null, summary: 'S', changes: [{ find: 'a', replace: 'b' }], applied: null }
    expect(view({ messages: [question, answer({ status: 'streaming', proposals: [suggestion] })] })).toMatch(/<button[^>]*disabled=""[^>]*data-proposal-apply="p1"/)
  })
})

describe('why an action was refused stands where the person pressed it', () => {
  const change: AgentChatProposal = { id: 'p1', kind: 'suggestion', documentId: DOC, documentTitle: null, summary: 'S', changes: [{ find: 'a', replace: 'b' }], applied: null }
  const messages = [question, answer({ proposals: [change, { ...change, id: 'p2' }] })]
  const shown = 'data-chat-problem="specs.agent.chat.errors.applyStale"'
  const stale = { key: 'specs.agent.chat.errors.applyStale' }

  test("a proposal's refusal is inside that proposal, below its button, once", () => {
    const html = view({ messages, problem: { ...stale, at: { messageId: messages[1]!.id, proposalId: 'p2' } } })
    expect(html.split(shown)).toHaveLength(2)
    expect(html.indexOf(shown)).toBeGreaterThan(html.indexOf('data-proposal-apply="p2"'))
    expect(html.indexOf(shown)).toBeLessThan(html.indexOf('data-chat-form=""'))
    // the first proposal has none
    expect(html.slice(html.indexOf('data-chat-proposal="p1"'), html.indexOf('data-chat-proposal="p2"'))).not.toContain('data-chat-problem')
  })

  test("the question's refusal is right above the box; the chat's own, and one of a proposal that is gone, above the chat", () => {
    const asked = view({ messages, problem: { ...stale, at: 'question' } })
    expect(asked.split(shown)).toHaveLength(2)
    expect(asked.indexOf(shown)).toBeGreaterThan(asked.indexOf('data-proposal-apply="p2"'))
    expect(asked.indexOf(shown)).toBeLessThan(asked.indexOf('data-chat-form=""'))
    for (const problem of [stale, { ...stale, at: { messageId: messages[1]!.id, proposalId: 'p9' } }]) {
      const html = view({ messages, problem })
      expect(html.split(shown)).toHaveLength(2)
      expect(html.indexOf(shown)).toBeLessThan(html.indexOf('data-chat-messages=""'))
    }
  })
})

describe('the chat', () => {
  test('Delete chat asks first', () => {
    expect(view()).toContain('data-chat-delete=""')
    const asking = view({}, { confirmingDelete: CHAT })
    expect(asking).toContain('data-chat-delete-yes=""')
    expect(textOf(asking)).toContain(en('specs.agent.chat.deleteConfirm'))
  })

  test('no chats yet, a problem, and a chat being read', () => {
    const empty = { chats: [], chatId: null, messages: [] }
    expect(textOf(view(empty))).toContain(en('specs.agent.drawer.empty'))
    expect(textOf(view(empty, { layout: 'split' }))).toContain(en('specs.agent.chat.noChats'))
    // beside an open chat the list never says that there is none (an archived chat, or a colleague's)
    for (const layout of [undefined, 'split'] as const) {
      const beside = textOf(view({ chats: [] }, layout ? { layout } : {}))
      expect(beside).toContain(en('specs.agent.chat.noOthers'))
      expect(beside).not.toContain(en('specs.agent.drawer.empty'))
    }
    // a list that could not be read is not an empty one
    expect(textOf(view({ ...empty, chatsFailed: true }, { layout: 'split' }))).toContain(en('specs.agent.chat.chatsFailed'))
    expect(textOf(view({ ...empty, chatsFailed: true }, { layout: 'split' }))).not.toContain(en('specs.agent.chat.noChats'))
    expect(view({ problem: { key: 'specs.agent.chat.errors.featureDisabled' } })).toContain('data-chat-problem="specs.agent.chat.errors.featureDisabled"')
    expect(textOf(view({ opening: true }))).toContain(en('specs.agent.chat.loading'))
    // an area's chat is not in the list: its title is unknown while it opens, which is not to be without one
    expect(textOf(view({ opening: true, chats: [], messages: [] }))).not.toContain(en('specs.agent.chat.untitled'))
    expect(textOf(view({ chats: [{ ...chat, title: '' }] }))).toContain(en('specs.agent.chat.untitled'))
  })
})

describe('AGT-1: the Agent page and the drawer', () => {
  test('the Agent page puts the chat list beside the chat (one column on a phone); the drawer stacks them', () => {
    const page = view({}, { layout: 'split' })
    expect(page).toContain('data-agent-chat-layout="split"')
    // the list comes first, then the chat's column with its messages and question box
    expect(page).toMatch(/data-chat-split=""[\s\S]*data-chat-list=""[\s\S]*data-chat-column=""[\s\S]*data-chat-messages=""[\s\S]*data-chat-question=""/)
    expect(page).toContain('md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]')
    // a long list scrolls in its own column on the page
    expect(page).toContain('md:max-h-[60vh]')
    const drawer = view()
    expect(drawer).toContain('data-agent-chat-layout="stack"')
    expect(drawer).toContain('data-chat-history-toggle')
    expect(page).not.toContain('data-chat-history-toggle')
    // neither has a second heading: the way to the help stands with the settings of the chat
    for (const shown of [page, drawer]) expect(shown.match(/data-chat-help/g)).toHaveLength(1)
    expect(drawer).not.toContain('data-chat-split')
    expect(drawer).not.toContain('md:max-h-[60vh]')
  })

  test('beside a document the question box has its place at the lower end from the start, with the starts of a new chat above it (PGE-3)', () => {
    const [above, dock] = view({ chatId: null, messages: [] }, { layout: 'dock', starters: true }).split('data-chat-dock=""')
    expect(above).toContain('data-spec-starters=""')
    for (const part of ['data-chat-form=""', 'data-chat-question=""', 'data-chat-send=""']) expect([above!.includes(part), dock!.includes(part)]).toEqual([false, true])
    // what everybody reads before the first question is on the page
    expect(dock).not.toMatch(/class="sr-only" data-chat-hint=""/)
    expect(view({}, { layout: 'dock', setup: 'Connect a model' })).not.toContain('data-chat-dock')
    expect(view({ chatId: null, messages: [] }, { starters: true })).not.toContain('data-chat-dock')
  })

  test('the chip shows above the question box, not in place of the setup card', () => {
    const chip = createElement('span', { 'data-test-chip': '' }, 'About AGT-7')
    expect(view({}, { chip })).toMatch(/data-test-chip=""[\s\S]*data-chat-question=""/)
    expect(view({}, { chip, setup: createElement('div', { 'data-agent-setup': 'x' }) })).not.toContain('data-test-chip')
  })
})

describe('GRN-2: the Questions card', () => {
  const QUESTIONS: NonNullable<AgentChatMessage['questions']> = [
    { id: 'q1', kind: 'choice', text: 'Which database? <b>bold</b>', options: [{ id: 'a', label: 'PostgreSQL' }, { id: 'b', label: 'SQLite' }], recommended: 'a', other: true },
    { id: 'q2', kind: 'choice', text: 'Lock after how many tries?', options: [{ id: 'a', label: '3' }, { id: 'b', label: '5' }], recommended: null, other: false },
    { id: 'q3', kind: 'text', text: 'Who signs off the design?' },
  ]
  const asked = answer({ questions: QUESTIONS })
  const reply = (answers: NonNullable<AgentChatMessage['answers']>) => answer({ id: '01a2273d-97a2-7000-9e62-0000000000c1', role: 'person', text: 'My answers to your questions: …', costUsd: null, answers })

  test('open: each question in its group with its legend, the recommended option marked in words, Submit waiting and Skip all ready', () => {
    const html = view({ messages: [question, asked] })
    expect(html).toContain('data-questions-state="open"')
    expect(textOf(html)).toContain(en('specs.agent.chat.questions.title', { count: 3 }))
    // the question's text is text, never markup
    expect(html).toContain('1. Which database? &lt;b&gt;bold&lt;/b&gt;')
    expect(html).toMatch(/<fieldset[^>]*data-question="q1"[^>]*><legend[^>]*>1\. Which database\?/)
    expect(html.match(/type="radio"/g)).toHaveLength(5)
    expect(html).toContain('data-question-recommended="q1:a"')
    expect(textOf(html)).toContain(`PostgreSQL ${en('specs.agent.chat.questions.recommended')}`)
    expect(html).not.toContain('data-question-recommended="q2:')
    // another answer for q1 only, its box only once chosen; q3's box has its label
    expect(html).toContain('data-question-option="q1:other"')
    expect(html).not.toContain('data-question-option="q2:other"')
    expect(html).not.toContain('data-question-other-text')
    expect(html).toMatch(/<label for="([^"]+)"[^>]*>3\. Who signs off the design\?<\/label><textarea id="\1"/)
    expect(html).toMatch(/<label for="([^"]+)"[^>]*>[^<]*<\/label><textarea id="\1"[^>]*data-questions-note=""/)
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-questions-submit=""/)
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*data-questions-skip=""/)
    expect(textOf(html)).toContain(en('specs.agent.chat.questions.nothingYet'))
    // the live region says the agent asks
    expect(liveWords([question, asked], (k, v) => en(k, v))).toBe(en('specs.agent.chat.questions.asked', { count: 3 }))
  })

  test('GRN-3.1: a card of defaults opens with each default chosen and marked Default, says so, and Submit is ready', () => {
    const defaults = answer({
      questions: [
        { id: 'q1', kind: 'choice', text: 'Can an Owner cancel an invitation?', options: [{ id: 'a', label: 'Yes' }, { id: 'b', label: 'No' }], recommended: 'a', other: true, preselected: true },
        { id: 'q2', kind: 'choice', text: 'Lock after how many tries?', options: [{ id: 'a', label: '3' }, { id: 'b', label: '5' }], recommended: 'b', other: false },
      ],
    })
    const html = view({ messages: [question, defaults] })
    // q1's default is checked; q2 (recommended, not preselected) has nothing checked
    expect(html.match(/type="radio"[^>]*checked=""/g)).toHaveLength(1)
    expect(html).toMatch(/<input type="radio" name="[^"]+-q1"[^>]*checked="" value="a"/)
    expect(html).toContain('data-question-default="q1:a"')
    expect(html).not.toContain('data-question-default="q2:')
    const text = textOf(html)
    expect(text).toContain(`Yes ${en('specs.agent.chat.questions.default')}`)
    expect(text).toContain(`5 ${en('specs.agent.chat.questions.recommended')}`)
    expect(text).toContain(en('specs.agent.chat.questions.defaultsChosen'))
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*data-questions-submit=""/)
    expect(text).not.toContain(en('specs.agent.chat.questions.nothingYet'))
    // a card without defaults does not say so
    expect(view({ messages: [question, asked] })).not.toContain('data-questions-defaults')
    // answered with the default: the read-only card says Default
    const kept = view({ messages: [question, defaults, reply({ messageId: defaults.id, skipped: false, answers: [{ questionId: 'q1', optionId: 'a' }] })] })
    expect(textOf(kept)).toContain(`${en('specs.agent.chat.questions.yourAnswer', { answer: 'Yes' })} ${en('specs.agent.chat.questions.default')}`)
  })

  test('while a request of the chat is on its way, every control waits', () => {
    const html = view({ messages: [question, asked], busy: true })
    expect(html.match(/type="radio"[^>]*disabled=""/g)).toHaveLength(5)
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-questions-skip=""/)
  })

  test('answered: the answers read-only, the note, and a short line in place of the message the agent reads', () => {
    const html = view({ messages: [question, asked, reply({ messageId: asked.id, skipped: false, answers: [{ questionId: 'q1', optionId: 'a' }, { questionId: 'q3', text: '{{note}} $t(specs.agent.chat.send) <i>Priya</i>' }], note: 'Keep it simple.' })] })
    expect(html).toContain('data-questions-state="answered"')
    expect(html).not.toContain('type="radio"')
    expect(html).not.toContain('data-questions-submit')
    const text = textOf(html)
    expect(text).toContain(en('specs.agent.chat.questions.answeredTitle'))
    expect(text).toContain(`${en('specs.agent.chat.questions.yourAnswer', { answer: 'PostgreSQL' })} ${en('specs.agent.chat.questions.recommended')}`)
    expect(text).toContain(en('specs.agent.chat.questions.notAnswered'))
    // what the person typed shows as typed: no interpolation, no markup
    expect(html).toContain('{{note}} $t(specs.agent.chat.send) &lt;i&gt;Priya&lt;/i&gt;')
    expect(text).toContain(en('specs.agent.chat.questions.yourNote', { note: 'Keep it simple.' }))
    expect(html).toContain('data-chat-answers="answered"')
    expect(text).toContain(en('specs.agent.chat.questions.sentAnswers', { count: 2 }))
    expect(text).not.toContain('My answers to your questions')
    // the live region speaks of the next answer, not of the card
    expect(liveWords([question, asked, reply({ messageId: asked.id, skipped: true, answers: [] })], (k, v) => en(k, v))).toBe(en('specs.agent.chat.answered'))
  })

  test('skipped, or a note alone; closed by a later question', () => {
    const skipped = view({ messages: [question, asked, reply({ messageId: asked.id, skipped: true, answers: [] })] })
    expect(skipped).toContain('data-questions-skipped=""')
    expect(textOf(skipped)).toContain(en('specs.agent.chat.questions.sentSkip'))
    expect(textOf(view({ messages: [question, asked, reply({ messageId: asked.id, skipped: false, answers: [], note: 'Defaults.' })] }))).toContain(en('specs.agent.chat.questions.sentNote'))
    const later = answer({ id: '01a2273d-97a2-7000-9e62-0000000000c1', role: 'person', text: 'Forget it, use SQLite.', costUsd: null })
    const closed = view({ messages: [question, asked, later] })
    expect(closed).toContain('data-questions-state="closed"')
    expect(textOf(closed)).toContain(en('specs.agent.chat.questions.closed'))
    expect(textOf(closed)).toContain('Forget it, use SQLite.')
    expect(closed).not.toContain('type="radio"')
  })

  test('a streaming answer shows no card yet; a chat waiting for answers has its dot, named for screen readers', () => {
    expect(view({ messages: [question, answer({ status: 'streaming', questions: QUESTIONS, finishedAt: null })] })).not.toContain('data-chat-questions')
    const waiting = view({ chats: [{ ...chat, needsInput: true }], messages: [question, asked] })
    expect(waiting).toMatch(/data-chat-item="[^"]+"[^>]*><span[^>]*data-chat-needs-input=""><span aria-hidden="true"[^>]*><\/span><span class="sr-only">Needs your input<\/span>/)
    expect(view()).not.toContain('data-chat-needs-input')
  })
})

describe('AGT-4.3: the box’s chips and files', () => {
  const ID = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
  const box = { onOpenPicker: () => {}, onRemoveReference: () => {}, onAddFiles: () => {}, onRemoveFile: () => {}, referencesOn: true, filesOn: true, orgId: ID(1) }
  const fileOf = (over: Partial<ChatState['files'][number]>): ChatState['files'][number] => ({ key: 'f1', chatId: CHAT, attachmentId: ID(5), name: 'brief.pdf', sizeBytes: 2 * 1024 * 1024, contentType: 'application/pdf', status: 'ready', percent: 100, reason: null, ...over })

  test('@ Add item and Attach files show while their switches are on; the file input takes the platform’s types', () => {
    const html = view({}, box)
    expect(html).toContain('data-chat-mention=""')
    expect(html).toContain('aria-haspopup="dialog"')
    expect(html).toContain('data-chat-attach=""')
    expect(html).toMatch(/<input[^>]*type="file"[^>]*multiple=""[^>]*accept="[^"]*application\/pdf[^"]*\.md[^"]*"/)
    expect(html).toContain(en('specs.agent.chat.questionPlaceholderRefs'))
    const off = view({}, { ...box, referencesOn: false, filesOn: false })
    expect(off).not.toContain('data-chat-mention=""')
    expect(off).not.toContain('data-chat-attach=""')
    expect(off).not.toContain('type="file"')
    // a caller without the box (a test, the page before AGT-4.3) has neither
    expect(view()).not.toContain('data-chat-mention=""')
  })

  test('chips show their kind and words with ×; a gone one is marked and Ask waits for its removal', () => {
    const refs: ChatState['references'] = [
      { key: 'a', ref: { kind: 'workItem', id: ID(12) }, kind: 'workItem', label: 'NEX-12 Ask for the code' },
      { key: 'b', ref: { kind: 'document', id: ID(20), passage: 'x' }, kind: 'passage', label: 'Requirements: “The account <locks>”', gone: true },
    ]
    const html = view({ references: refs, draft: 'Why?' }, box)
    expect(textOf(html)).toContain('Work item')
    expect(textOf(html)).toContain('NEX-12 Ask for the code')
    expect(html).toContain('&lt;locks&gt;')
    expect(html).not.toContain('<locks>')
    expect(html).toContain(`aria-label="${en('specs.agent.chat.refs.remove', { label: 'NEX-12 Ask for the code' })}"`)
    expect(html).toContain('data-chat-ref-gone=""')
    expect(textOf(html)).toContain(en('specs.agent.chat.refs.gone'))
    expect(textOf(html)).toContain(en('specs.agent.chat.refs.removeGone'))
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-chat-send=""/)
  })

  test('a file uploads with its percent and a progress bar; Ask waits; a refused one says why and is removed before the question goes', () => {
    const uploading = view({ draft: 'Draft requirements', files: [fileOf({ status: 'uploading', percent: 42, attachmentId: ID(5) })] }, box)
    expect(textOf(uploading)).toContain('Uploading 42%')
    expect(uploading).toMatch(/<progress[^>]*max="100"[^>]*value="42"/)
    expect(textOf(uploading)).toContain('2.0 MB')
    expect(textOf(uploading)).toContain(en('specs.agent.chat.files.wait'))
    expect(uploading).toMatch(/<button[^>]*disabled=""[^>]*data-chat-send=""/)
    const refused = view({ draft: 'Q', files: [fileOf({ status: 'refused', reason: 'secret_in_attachment' })] }, box)
    expect(textOf(refused)).toContain(en('specs.agent.chat.files.reason.secret_in_attachment'))
    expect(refused).toContain('data-chat-file="refused"')
    // #1111: a question about "the attached file" went to the agent without it: the file is taken out first
    for (const status of ['refused', 'failed', 'interrupted'] as const) {
      const html = view({ draft: 'Q', files: [fileOf({ status, reason: status === 'interrupted' ? null : 'upload' })] }, box)
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-chat-send=""/)
      expect(textOf(html)).toContain(en('specs.agent.chat.files.removeFailed'))
    }
    expect(view({ draft: 'Q', files: [] }, box)).not.toMatch(/<button[^>]*disabled=""[^>]*data-chat-send=""/)
    expect(refused).toContain(`aria-label="${en('specs.agent.chat.files.remove', { name: 'brief.pdf' })}"`)
  })

  test('DRD-1: a file without text says so in its chip, before it is sent and after', () => {
    const readingReport = [{ code: 'no_text' as const, count: 1, places: [] }]
    const ready = view({ draft: 'Q', files: [fileOf({ status: 'ready', attachmentId: ID(5), readingReport })] }, box)
    expect(textOf(ready)).toContain('No text was found in this file. It may be a scan.')
    expect(ready).toContain('<span class="sr-only">brief.pdf: </span>')
    // it says so and holds nothing back
    expect(ready).not.toMatch(/<button[^>]*disabled=""[^>]*data-chat-send=""/)
    expect(view({ draft: 'Q', files: [fileOf({ status: 'ready', attachmentId: ID(5) })] }, box)).not.toContain('data-knowledge-reading-note')
    const attachment = { id: ID(5), name: 'brief.pdf', contentType: 'application/pdf' as const, sizeBytes: 10, width: null, height: null }
    const sent = (a: typeof attachment & { readingReport?: typeof readingReport }) => view({ messages: [{ ...question, attachments: [a] }] }, box)
    expect(textOf(sent({ ...attachment, readingReport }))).toContain('No text was found in this file. It may be a scan.')
    expect(sent(attachment)).not.toContain('data-knowledge-reading-note')
  })

  test('what the box refused is said in its live region', () => {
    const html = view({ notices: [{ key: 'specs.agent.chat.files.refused.tooLarge', values: { name: 'big.pdf', max: 25 } }] }, box)
    expect(html).toMatch(/aria-live="polite" data-chat-notices="">.*big\.pdf.*25 MB/)
  })

  test('a sent question shows its chips: items link in the app, a file opens its download in a new tab', () => {
    const sent: AgentChatMessage = {
      ...question,
      references: [
        { kind: 'workItem', id: ID(12), key: 'NEX-12', title: 'Ask for the code' },
        { kind: 'document', id: ID(20), headingId: null, heading: null, title: 'Requirements', documentKind: 'requirements', specId: ID(30), specSlug: 'sign-in', documentName: null, passage: { quote: 'The account locks', chars: 5000 } },
      ],
      attachments: [{ id: ID(5), name: 'brief.pdf', contentType: 'application/pdf', sizeBytes: 10 * 1024 * 1024, width: null, height: null }],
    }
    const html = view({ messages: [sent, answer()] }, box)
    expect(html).toContain('href="/o/acme/specs/AGT/items/NEX-12"')
    expect(html).toContain('href="/o/acme/specs/AGT/s/sign-in/requirements"')
    expect(textOf(html)).toContain('Requirements: “The account locks”')
    expect(html).toMatch(new RegExp(`href="/api/v1/orgs/${ID(1)}/agent-chats/${CHAT}/attachments/${ID(5)}/file"[^>]*target="_blank"[^>]*rel="noopener noreferrer"`))
    expect(textOf(html)).toContain('10.0 MB')
  })
})

describe('AGT-3.2: skills', () => {
  const S = (n: number, name: string, title: string, category: ChatSkill['category'], over: Partial<ChatSkill> = {}): ChatSkill => ({ id: `01a2273d-97a2-7000-9e62-0000000005${String(n).padStart(2, '0')}`, name, title, description: null, category, builtin: false, ...over })
  const review = S(1, 'review-requirements', 'Review requirements', 'requirements', { description: 'Check that each requirement has a criterion.' })
  const rules = S(2, 'requirements-writing-rules', 'Requirements writing rules', 'requirements', { builtin: true })
  const design = S(3, 'review-design', 'Review design', 'design')
  const ready: SkillsState = { status: 'ready', skills: [review, rules, design] }
  const offer = (over: Partial<NonNullable<AskAgentViewProps['skills']>> = {}): Partial<AskAgentViewProps> => ({ skills: { state: ready, categories: ['requirements'], load: () => {}, ...over }, onChooseSkill: () => {} })

  test("the page's skills above the box, the chosen one with its ×, and the hint; nothing of it while skills are off", () => {
    const html = view({ draft: 'Review it' }, offer())
    expect(html).toMatch(/role="group" aria-labelledby="[^"]+" data-chat-skill-suggestions=""/)
    expect(html).toContain('data-chat-skill-suggestion="requirements-writing-rules"')
    expect(html).toContain('data-chat-skill-suggestion="review-requirements"')
    // only the page's categories
    expect(html).not.toContain('data-chat-skill-suggestion="review-design"')
    expect(html).toContain('aria-pressed="false"')
    expect(html).toContain('aria-autocomplete="list"')
    expect(textOf(html)).toContain('Type / to choose a skill.')
    expect(html).not.toContain('data-chat-skill=')
    const chosen = view({ draft: 'Review it', skill: review }, offer())
    expect(chosen).toMatch(/data-chat-skill="review-requirements"/)
    expect(textOf(chosen)).toContain('Skill: Review requirements')
    expect(chosen).toContain('aria-label="Remove the skill Review requirements"')
    expect(chosen).toMatch(/aria-pressed="true"[^>]*data-chat-skill-suggestion="review-requirements"/)
    // the empty box says that words are still missing
    expect(view({ draft: '', skill: review }, offer())).toContain('placeholder="Say what the agent should do with “Review requirements”…"')
    // a page that suggests none, and skills off
    expect(view({}, offer({ categories: [] }))).not.toContain('data-chat-skill-suggestions')
    const off = view({ draft: 'Review it' })
    for (const bit of ['data-chat-skill', 'aria-autocomplete', 'data-chat-skill-hint']) expect(off).not.toContain(bit)
    // skills turned off after one was chosen: no menu, suggestions or hint, but the chosen one stays with its ×, so
    // the person can remove what the send is refused for
    const offChosen = view({ draft: 'Review it', skill: review }, { skills: null, onChooseSkill: () => {} })
    expect(offChosen).toMatch(/data-chat-skill="review-requirements"/)
    expect(offChosen).toContain('aria-label="Remove the skill Review requirements"')
    for (const bit of ['data-chat-skill-suggestions', 'aria-autocomplete', 'data-chat-skill-hint']) expect(offChosen).not.toContain(bit)
  })

  test('#1854: in a chat that is under way the box and Cancel have a place of their own; a new chat and the Agent page keep theirs', () => {
    const progress = { steps: {}, onRead: () => {}, onGoOn: () => {}, connectingAgain: false } as unknown as NonNullable<AskAgentViewProps['progress']>
    const written = { ...offer(), progress }
    const messages = [question, answer({ status: 'streaming', finishedAt: null })]
    const docked = view({ messages }, written)
    const [before, dock] = docked.split('data-chat-dock=""')
    expect(dock).toBeDefined()
    // Cancel, what the question is about and the box, in this order
    const parts = ['data-chat-streaming=""', 'data-chat-cancel=""', 'data-chat-form=""', 'data-chat-question=""']
    expect(parts.map((part) => dock!.indexOf(part))).toEqual(parts.map((part) => dock!.indexOf(part)).sort((a, b) => a - b))
    for (const part of parts) expect([before!.includes(part), dock!.includes(part)]).toEqual([false, true])
    // while it answers nothing is suggested; after it the skills stand in the chat, over the box
    expect(docked).not.toContain('data-chat-skill-suggestions')
    const done = view({ messages: messages.map((m) => ({ ...m, status: 'done' as const })) }, written)
    expect(done.indexOf('data-chat-skill-suggestions=""')).toBeGreaterThan(0)
    expect(done.indexOf('data-chat-skill-suggestions=""')).toBeLessThan(done.indexOf('data-chat-dock=""'))
    // what everybody read before the first question is there for a screen reader, and what is wrong for everybody
    expect(done).toMatch(/class="sr-only" data-chat-hint=""/)
    expect(done).toMatch(/<label for="[^"]+" class="sr-only"/)
    expect(view({ messages, draft: 'x'.repeat(3200) }, written)).not.toMatch(/class="sr-only" data-chat-hint=""/)
    expect(view({ messages, draft: 'x'.repeat(3199) }, written)).toMatch(/class="sr-only" data-chat-hint=""/)
    // the words of the buttons that are pictures only
    for (const words of ['@ Add item', 'Attach files']) expect(view({ messages }, { ...written, onOpenPicker: () => {}, onAddFiles: () => {} })).toContain(`title="${words}"`)
    const elsewhere: Parameters<typeof view>[] = [[{ messages: [] }, written], [{ messages }, offer()], [{ messages }, { ...written, layout: 'split' }], [{ messages }, { ...written, setup: 'Connect a model' }]]
    for (const [state, over] of elsewhere) expect(view(state, over)).not.toContain('data-chat-dock')
  })

  test('a question names the skill it chose; an ended answer the skills it used, a deleted one marked; a streaming one none yet', () => {
    const skills = [
      { id: review.id, name: review.name, title: review.title, deleted: false },
      { id: design.id, name: 'gone', title: 'Gone soon', deleted: true },
    ]
    const asked = { ...question, skills: [skills[0]!] }
    const html = view({ messages: [asked, answer({ skills })] })
    expect(html).toMatch(/data-chat-message-skill="">Skill: Review requirements<\/p>/)
    expect(html).toMatch(/data-answer-skills="">Used skills: Review requirements, Gone soon \(deleted\)<\/p>/)
    expect(view({ messages: [asked, answer({ skills: [skills[0]!] })] })).toMatch(/data-answer-skills="">Used skill: Review requirements<\/p>/)
    expect(view({ messages: [asked, answer({ skills, status: 'streaming', finishedAt: null })] })).not.toContain('data-answer-skills')
    expect(view()).not.toMatch(/data-chat-message-skill|data-answer-skills/)
  })

  test('the menu: groups by category with their names, the active option selected, built-in and descriptions; its states', () => {
    const menu = (state: SkillsState, query = '', active = 0) => render(createElement(SkillMenuList, { id: 'm', state, groups: filterSkills(state.skills, query), active, query, onPick: () => {} }))
    const html = menu(ready)
    expect(html).toMatch(/role="listbox" aria-label="Skills"/)
    // the list scrolls, so Tab reaches it (axe: scrollable-region-focusable); it names its own active option
    expect(html).toMatch(/id="m" role="listbox" aria-label="Skills" tabindex="0" aria-activedescendant="m-o0"[^>]*data-chat-skill-menu=""/)
    expect(menu(ready, '', 2)).toMatch(/aria-activedescendant="m-o2"/)
    expect(html).toMatch(/role="group" aria-labelledby="m-requirements"/)
    expect(textOf(html)).toContain('Requirements')
    expect(textOf(html)).toContain('Design')
    // the first option is active, by its id
    expect(html).toMatch(/id="m-o0" role="option" aria-selected="true"/)
    expect(html).toMatch(/id="m-o1" role="option" aria-selected="false"/)
    expect(textOf(html)).toContain('Built in')
    expect(textOf(html)).toContain('Check that each requirement has a criterion.')
    expect(textOf(html)).toContain('/review-requirements')
    expect(menu(ready, 'design', 0)).not.toContain('data-chat-skill-option="review-requirements"')
    expect(textOf(menu(ready, 'zzz'))).toContain('No skill matches “zzz”.')
    // a status is no list and takes no focus
    expect(menu(ready, 'zzz')).not.toMatch(/role="listbox"|tabindex|aria-activedescendant/)
    expect(textOf(menu({ status: 'loading', skills: [] }))).toContain('Reading the skills…')
    expect(textOf(menu({ status: 'failed', skills: [] }))).toContain('The skills could not be read. Type / again to try once more.')
    expect(textOf(menu({ status: 'ready', skills: [] }))).toContain('There are no skills here yet. Add them on the Skills page.')
    // a list read before stays while it is read again
    expect(menu({ status: 'loading', skills: [review] })).toContain('data-chat-skill-option="review-requirements"')
  })
})
