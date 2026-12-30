/**
 * SPC-05: mentions while writing a comment: when `@` opens the list, who is in it, what picking someone shows in the box
 * (`@Name`) and writes into the body (`@[Name](user:<id>)`, the form the server checks), the list as a listbox, and the composer's draft and
 * characters left.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { COMMENT_LIMITS, commentMentions } from '@nexgile/platform-client'
import { setupI18n } from '@nexgile/shared/i18n'
import { render, textOf } from '../../__tests__/fixtures'
import { CommentComposer, MentionPicker } from '../MentionPicker'
import { membersOf } from '../model'
import { projectCommentPeople } from '../people'
import { appendMention, charactersLeft, commentSince, insertMention, mentionCandidates, mentionQuery, mentionTyped, NO_COMMENT, shownComment, withAuthors, writtenComment } from '../model'
import { ANA, BEN, CHEN, comment, memoryDrafts, thread } from './fixtures'

setupI18n()

const PEOPLE = [
  { userId: CHEN, name: 'Chen Wei' },
  { userId: BEN, name: 'Ben Ortiz' },
  { userId: ANA, name: 'Ana Silva' },
]

describe('typing a mention', () => {
  test('`@` at a word start opens it, with what follows; an email address, two spaces or a line end close it', () => {
    expect(mentionQuery('Ask @', 5)).toEqual({ start: 4, query: '' })
    expect(mentionQuery('Ask @be', 7)).toEqual({ start: 4, query: 'be' })
    expect(mentionQuery('@Ben O', 6)).toEqual({ start: 0, query: 'Ben O' })
    expect(mentionQuery('mail ana@acme.test', 18)).toBeNull()
    expect(mentionQuery('Ask @be  now', 12)).toBeNull()
    expect(mentionQuery('Ask @be\nnow', 11)).toBeNull()
    expect(mentionQuery('no mention', 10)).toBeNull()
    // Japanese puts no space before it, and its input method writes a wide one
    expect(mentionQuery('確認お願いします＠佐', 10)).toEqual({ start: 8, query: '佐' })
    expect(insertMention({ text: '確認＠佐', named: {} }, 2, 4, { userId: 'u1', name: '佐藤 花子' }).text).toBe('確認@佐藤 花子 ')
    // only what is before the caret counts
    expect(mentionQuery('Ask @be later', 7)).toEqual({ start: 4, query: 'be' })
  })

  test('the people whose name has a word starting with it, by name, at most eight', () => {
    expect(mentionCandidates(PEOPLE, '').map((p) => p.name)).toEqual(['Ana Silva', 'Ben Ortiz', 'Chen Wei'])
    expect(mentionCandidates(PEOPLE, 'or').map((p) => p.name)).toEqual(['Ben Ortiz'])
    expect(mentionCandidates(PEOPLE, 'WEI').map((p) => p.name)).toEqual(['Chen Wei'])
    expect(mentionCandidates(PEOPLE, 'x')).toEqual([])
    const many = Array.from({ length: 20 }, (_, i) => ({ userId: `${i}`, name: `Person ${String(i).padStart(2, '0')}` }))
    expect(mentionCandidates(many, 'p')).toHaveLength(8)
    // as people type a name whose accent or apostrophe is not on their keys
    const written = [{ userId: 'z', name: 'Zoë Zimmer' }, { userId: 'o', name: 'Pat O’Connor' }, { userId: 'b', name: 'Branch 10' }, { userId: 'c', name: 'Branch 9' }]
    expect(['zoe', 'oconn', "o'c", 'branch'].map((q) => mentionCandidates(written, q).map((p) => p.name))).toEqual([['Zoë Zimmer'], ['Pat O’Connor'], ['Pat O’Connor'], ['Branch 9', 'Branch 10']])
    // somebody whose account is deleted is named in the comments there are, and in no new one
    expect(mentionCandidates([...PEOPLE, { userId: 'x', name: 'Ann Gone', gone: true }], 'an').map((p) => p.name)).toEqual(['Ana Silva'])
  })

  test('a guest who wrote a comment can be mentioned, though no list of the project names them', () => {
    const guest = '01a2273d-97a2-7000-9e62-00000000d0d0'
    const threads = [
      thread({ comments: [comment(), comment({ authorUserId: guest, authorName: 'Gina Guest' }), comment({ authorUserId: guest, authorName: 'Gina Guest' })] }),
      // an account that is gone, and a comment nobody wrote
      thread({ comments: [comment({ authorName: null }), comment({ authorUserId: null, authorName: null })] }),
    ]
    expect(withAuthors(PEOPLE, threads)).toEqual([...PEOPLE, { userId: guest, name: 'Gina Guest' }])
    expect(withAuthors([], threads).map((p) => p.name)).toEqual(['Ana Silva', 'Gina Guest'])
    expect(withAuthors(PEOPLE, [])).toBe(PEOPLE)
  })

  test('picking shows the name in the box and writes the mention the server reads, with the caret after it', () => {
    const { caret, ...next } = insertMention({ text: 'Ask @be now', named: {} }, 4, 7, PEOPLE[1]!)
    expect(next).toEqual({ text: 'Ask @Ben Ortiz  now', named: { 'Ben Ortiz': BEN } })
    expect(caret).toBe('Ask @Ben Ortiz '.length)
    expect(writtenComment(next)).toBe(`Ask @[Ben Ortiz](user:${BEN})  now`)
    expect(commentMentions(writtenComment(next))).toEqual([BEN])
    // a name with brackets cannot break out of the token
    const odd = appendMention({ text: 'Hi', named: {} }, { userId: ANA, name: 'Ana ] (x) [y$1' })
    expect(odd.text).toBe('Hi @Ana  (x) [y$1 ')
    expect(commentMentions(writtenComment(odd))).toEqual([ANA])
  })

  test('no id shows in the box: a kept draft and an edited comment show the names, and are written back as they were', () => {
    const body = `@[Ben Ortiz](user:${BEN}), and @[Ana](user:${ANA}) (not ana@acme.test), see [the plan](https://x.test) and @[Ben Ortiz](user:${BEN})`
    const shown = shownComment(body)
    expect(shown.text).toBe('@Ben Ortiz, and @Ana (not ana@acme.test), see [the plan](https://x.test) and @Ben Ortiz')
    expect(writtenComment(shown)).toBe(body)
    // words typed around a name do not change whom it names, a name that is no longer whole names nobody
    expect(writtenComment({ ...shown, text: 'Well, @Ben Ortiz? @Anabel and @Ben' })).toBe(`Well, @[Ben Ortiz](user:${BEN})? @Anabel and @Ben`)
  })

  test('once a comment is sent, what was written behind it stays, with its mentions; without that the box is empty', () => {
    const sent = appendMention(NO_COMMENT, PEOPLE[2]!)
    expect(commentSince(sent, sent)).toEqual(NO_COMMENT)
    const goneOn = appendMention({ ...sent, text: `${sent.text}And ` }, PEOPLE[1]!)
    expect(writtenComment(commentSince(sent, goneOn)).trim()).toBe(`And @[Ben Ortiz](user:${BEN})`)
  })

  test('one name inside another, two people of one name, and a mention against a word', () => {
    const both = appendMention(appendMention(NO_COMMENT, { userId: ANA, name: 'Ana' }), { userId: BEN, name: 'Ana Silva' })
    expect(both.text).toBe('@Ana @Ana Silva ')
    expect(commentMentions(writtenComment(both))).toEqual([ANA, BEN])
    const same = appendMention(appendMention(NO_COMMENT, { userId: ANA, name: 'Ana' }), { userId: BEN, name: 'Ana' })
    expect(same.text).toBe(`@Ana @[Ana](user:${BEN}) `)
    expect(commentMentions(writtenComment(same))).toEqual([ANA, BEN])
    // as `projectCommentPeople` tells the two apart: no id stands in the box, and both ways back name the same two
    const [editor, viewer] = ['Anna Berg (Editor, since 3 Mar 2026)', 'Anna Berg (Viewer, since 3 Mar 2026)']
    const told = appendMention(appendMention(NO_COMMENT, { userId: ANA, name: editor }), { userId: BEN, name: viewer })
    expect(told.text).toBe(`@${editor} @${viewer} `)
    expect(commentMentions(writtenComment(told))).toEqual([ANA, BEN])
    expect(shownComment(writtenComment(told)).text).toBe(told.text)
    expect(mentionTyped({ ...told, text: `@${editor} please` }, `@${editor} please`.length)).toBeNull()
    expect(mentionCandidates([{ userId: ANA, name: editor }, { userId: BEN, name: viewer }], 'berg').map((p) => p.userId)).toEqual([ANA, BEN])
    // whoever types the bare name of two has mentioned nobody: the list was open, and none was picked
    expect(commentMentions(writtenComment({ ...told, text: 'Hello @Anna Berg' }))).toEqual([])
    const against = `@[Ana](user:${ANA})s and x@[Ben](user:${BEN})`
    expect(writtenComment(shownComment(against))).toBe(against)
  })

  test('the list stays closed behind a name that was picked, and opens for the next one', () => {
    const shown = { text: 'Ask @Ben Ortiz to look, @ch', named: { 'Ben Ortiz': BEN } }
    expect(mentionTyped(shown, 'Ask @Ben Ortiz to'.length)).toBeNull()
    expect(mentionTyped(shown, 'Ask @Ben Or'.length)).toEqual({ start: 4, query: 'Ben Or' })
    expect(mentionTyped(shown, shown.text.length)).toEqual({ start: 24, query: 'ch' })
  })

  test('a Chinese sentence goes on right behind the name', () => {
    const named = { '张敏 Zhang Min': ANA, 王芳: BEN }
    const text = '请@张敏 Zhang Min确认，@王芳也看一下'
    const body = `请@[张敏 Zhang Min](user:${ANA})确认，@[王芳](user:${BEN})也看一下`
    // before, both names stayed plain text and nobody was told
    expect(writtenComment({ text, named })).toBe(body)
    expect(shownComment(body)).toEqual({ text, named })
    expect(mentionTyped({ text, named }, text.length)).toBeNull()
    expect(writtenComment({ text: '@王芳s', named })).toBe('@王芳s')
  })

  test('characters left count the trimmed body against the limit', () => {
    expect(charactersLeft('')).toBe(COMMENT_LIMITS.bodyChars)
    expect(charactersLeft('  hi  ')).toBe(COMMENT_LIMITS.bodyChars - 2)
    expect(charactersLeft('x'.repeat(COMMENT_LIMITS.bodyChars + 1))).toBe(-1)
  })
})

describe('who can be mentioned', () => {
  test("the project's members, page by page, and the guests who may open the document", async () => {
    const asked: unknown[] = []
    const client = {
      call: async (route: string, input: { query: { cursor?: string } }) => {
        asked.push([route, input])
        return input.query.cursor
          ? { items: [{ userId: BEN, displayName: 'Ben Ortiz' }, { userId: 'nameless', displayName: null }], nextCursor: null }
          : { items: [{ userId: ANA, displayName: 'Ana Silva' }], nextCursor: 'more', documentGuests: [{ userId: CHEN, displayName: 'Chen Wei', domain: 'client.example' }], guestsReadDocument: true }
      },
    } as unknown as Parameters<typeof projectCommentPeople>[0]
    const people = await projectCommentPeople(client, 'org', 'project', 'document')
    expect(people.guestsRead).toBe(true)
    expect(membersOf(people).map((p) => p.name)).toEqual(['Ana Silva', 'Ben Ortiz'])
    expect(people.mention).toEqual([
      { userId: ANA, name: 'Ana Silva' },
      { userId: CHEN, name: 'Chen Wei (client.example)' },
      { userId: BEN, name: 'Ben Ortiz' },
    ])
    expect(asked).toEqual([
      ['specs.members.list', { params: { orgId: 'org', projectId: 'project' }, query: { limit: 100, documentId: 'document' } }],
      ['specs.members.list', { params: { orgId: 'org', projectId: 'project' }, query: { limit: 100, documentId: 'document', cursor: 'more' } }],
    ])
  })
})

test('of two members of one name each is told by their role and the day, never by an address; a page of the list may lie between them', async () => {
  const [marta, martaToo] = [CHEN.replace(/.$/, '7'), CHEN.replace(/.$/, '8')]
  const since = { addedAt: '2026-03-03T10:00:00.000Z' }
  const client = {
    call: async (_route: string, input: { query: { cursor?: string } }) =>
      input.query.cursor
        ? { items: [{ userId: BEN, displayName: 'anna berg', role: 'viewer', addedAt: '2026-11-09T10:00:00.000Z', email: 'two@acme.test' }, { userId: martaToo, displayName: 'مرتا', role: 'viewer', ...since }], nextCursor: null }
        : { items: [{ userId: ANA, displayName: 'Anna Berg', role: 'editor', ...since, email: 'one@acme.test' }, { userId: CHEN, displayName: 'Chen Wei', role: 'viewer', ...since }, { userId: marta, displayName: 'مرتا', role: 'editor', ...since }], nextCursor: 'more' },
  } as unknown as Parameters<typeof projectCommentPeople>[0]
  const { mention } = await projectCommentPeople(client, 'org', 'project', null)
  const names = Object.fromEntries(mention.map((p) => [p.userId, p.name]))
  expect(names[CHEN]).toBe('Chen Wei')
  expect(names[ANA]).toMatch(/^Anna Berg \(Editor, since .*2026\)$/)
  expect(names[BEN]).toMatch(/^anna berg \(Viewer, since .*2026\)$/)
  // what is saved in a comment has no invisible marks
  expect(names[marta]).toMatch(/^مرتا \(Editor, since .*2026\)$/)
  expect(names[martaToo]).toMatch(/^مرتا \(Viewer, since .*2026\)$/)
  expect(JSON.stringify(mention)).not.toContain('acme.test')
})

describe('the list and the text box', () => {
  test('a listbox of options, the active one selected; none says so', () => {
    const markup = render(createElement(MentionPicker, { id: 'm', candidates: PEOPLE, active: 1, onPick: () => undefined }))
    expect(markup).toContain('role="listbox"')
    expect(markup).toContain('aria-label="People to mention"')
    expect((markup.match(/role="option"/g) ?? []).length).toBe(3)
    expect(markup).toContain(`id="m-1" role="option" aria-selected="true"`)
    expect(markup).toContain(`data-mention-option="${BEN}"`)
    const none = render(createElement(MentionPicker, { id: 'm', candidates: [], active: 0, onPick: () => undefined }))
    expect(textOf(none)).toBe('No member has that name.')
    // more match than are listed: it says so, below the list
    expect(markup).not.toContain('data-mention-more')
    expect(textOf(render(createElement(MentionPicker, { id: 'm', candidates: PEOPLE, active: 1, hasMore: true, onPick: () => undefined })))).toEndWith('More people match. Type more of the name.')
  })

  test('the composer starts from the kept draft, or an edit from its body; send is off while empty or too long', () => {
    const base = { label: 'Reply to this thread', sendLabel: 'Reply', people: PEOPLE, busy: false, onSend: async () => true }
    const kept = render(createElement(CommentComposer, { ...base, drafts: memoryDrafts({ k: 'half a reply' }), draftKey: 'k' }))
    expect(kept).toContain('half a reply')
    expect(kept).toContain('aria-label="Reply to this thread"')
    expect(kept).not.toContain('disabled=""')
    const edit = render(createElement(CommentComposer, { ...base, drafts: memoryDrafts(), draftKey: 'k', initial: 'the old body' }))
    expect(edit).toContain('the old body')
    const named = render(createElement(CommentComposer, { ...base, drafts: memoryDrafts(), draftKey: 'k', initial: `Ask @[Ben Ortiz](user:${BEN})` }))
    expect([named.includes('Ask @Ben Ortiz<'), named.includes(BEN)]).toEqual([true, false])
    const empty = render(createElement(CommentComposer, { ...base, drafts: memoryDrafts(), draftKey: 'k' }))
    expect(empty).toMatch(/<button[^>]*disabled=""[^>]*data-comment-send=""/)
    const long = render(createElement(CommentComposer, { ...base, drafts: memoryDrafts({ k: 'x'.repeat(COMMENT_LIMITS.bodyChars + 3) }), draftKey: 'k' }))
    expect(long).toContain('data-comment-left="-3"')
    expect(textOf(long)).toContain('3 characters too many')
    expect(long).toMatch(/<button[^>]*disabled=""[^>]*data-comment-send=""/)
  })
})
