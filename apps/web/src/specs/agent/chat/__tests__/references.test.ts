/**
 * AGT-4.3: the box's chips without React: what the @ picker and Add to chat add (each once, at most 30, passages at
 * most 64 KB in UTF-8), the files the box refuses before anything is sent (type, empty, over 25 MB, past 20), the name
 * a file is created with, and where a sent question's chips lead.
 */
import { describe, expect, test } from 'bun:test'
import { AGENT_CHAT_LIMITS, type AgentChatMessageReference, type MentionTarget } from '@nexgile/platform-client'
import { matchPeople } from '../../../design-docs/MentionPicker'
import {
  addReference,
  attachmentFileHref,
  attachmentNameOf,
  fileRefusal,
  fileStatusKey,
  messageRefHref,
  messageRefKind,
  messageRefLabel,
  messageRefLabels,
  passageBytesOf,
  passageQuote,
  referenceKey,
  refOfItem,
  refOfMember,
  refOfPassage,
  refOfTarget,
  storableText,
  type DraftReference,
} from '../references'

const ID = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const place = { orgSlug: 'acme', projectKey: 'NEX' }

const target = (over: Partial<MentionTarget>): MentionTarget => ({
  kind: 'work_item',
  ref: 'NEX-12',
  documentId: null,
  documentKind: null,
  documentName: null,
  specSlug: null,
  specTitle: null,
  title: 'Ask for the code',
  status: 'todo',
  path: null,
  itemId: ID(12),
  ...over,
})

describe('the picker’s choices', () => {
  test('each kind becomes its reference by id, with the chip’s words', () => {
    expect(refOfTarget(target({}))).toEqual({ key: `workItem:${ID(12)}`, ref: { kind: 'workItem', id: ID(12) }, kind: 'workItem', label: 'NEX-12 Ask for the code' })
    expect(refOfTarget(target({ kind: 'feedback', ref: 'FB-7', title: 'Slow login', itemId: ID(7) }))?.ref).toEqual({ kind: 'feedbackItem', id: ID(7) })
    expect(refOfTarget(target({ kind: 'theme', ref: 'THM-2', title: 'Speed', itemId: ID(2) }))?.label).toBe('THM-2 Speed')
    expect(refOfTarget(target({ kind: 'knowledge', ref: ID(3), title: 'Brief.pdf', itemId: ID(3) }))).toMatchObject({ ref: { kind: 'knowledgeFile', id: ID(3) }, label: 'Brief.pdf' })
  })

  test('a document, whole or at a heading; a heading slug the platform would refuse is left out', () => {
    const doc = target({ kind: 'document', ref: null, documentId: ID(20), specTitle: 'Sign-in', title: 'Requirements', itemId: null })
    expect(refOfTarget(doc)).toEqual({ key: `document:${ID(20)}#`, ref: { kind: 'document', id: ID(20) }, kind: 'document', label: 'Sign-in: Requirements' })
    expect(refOfTarget(doc, { text: 'Lock out', slug: 'lock-out' })).toEqual({
      key: `document:${ID(20)}#lock-out`,
      ref: { kind: 'document', id: ID(20), headingId: 'lock-out' },
      kind: 'heading',
      label: 'Sign-in: Requirements › Lock out',
    })
    // the whole document is not the same chip as one of its headings
    expect(refOfTarget(doc)!.key).not.toBe(refOfTarget(doc, { text: 'Lock out', slug: 'lock-out' })!.key)
    expect(refOfTarget(doc, { text: 'x', slug: 'a'.repeat(101) })!.ref).toEqual({ kind: 'document', id: ID(20) })
    expect(refOfTarget(doc, { text: 'x', slug: 'has space' })!.kind).toBe('document')
  })

  test('what the picker says beside one of two of one name stands on its chip too', () => {
    const basket = target({ kind: 'document', ref: null, documentId: ID(20), title: 'Basket', itemId: null })
    expect(refOfTarget(basket, null, 'basket-2')!.label).toBe('Basket (basket-2)')
    expect(refOfTarget(basket, { text: 'Rules', slug: 'rules' }, 'basket-2')!.label).toBe('Basket (basket-2) › Rules')
    expect(refOfTarget(basket, null, null)!.label).toBe('Basket')
    expect(refOfTarget(target({ kind: 'knowledge', ref: ID(3), title: 'Brief.pdf', itemId: ID(3) }), null, "Organisation's knowledge")!.label).toBe("Brief.pdf (Organisation's knowledge)")
  })

  test('a component, or an item without its id (an older platform), is no reference', () => {
    expect(refOfTarget(target({ kind: 'component', ref: 'Button', itemId: null }))).toBeNull()
    expect(refOfTarget(target({ itemId: null }))).toBeNull()
    expect(refOfTarget(target({ kind: 'document', documentId: null, itemId: null }))).toBeNull()
  })

  test('a member, and an item of a list', () => {
    expect(refOfMember({ userId: ID(9), name: 'Ana Ruiz' })).toEqual({ key: `member:${ID(9)}`, ref: { kind: 'member', id: ID(9) }, kind: 'member', label: 'Ana Ruiz' })
    expect(refOfItem('feedbackItem', { id: ID(7), key: 'FB-7', title: 'Slow login' })).toMatchObject({ ref: { kind: 'feedbackItem', id: ID(7) }, label: 'FB-7 Slow login' })
  })

  test('members match by any word of their name, letter case and accents aside, those it starts first', () => {
    const people = [
      { userId: ID(1), name: 'Zoë Adams' },
      { userId: ID(2), name: 'Ana Ruiz' },
      { userId: ID(3), name: 'Juana Diaz' },
    ]
    expect(matchPeople(people, 'ana').map((p) => p.name)).toEqual(['Ana Ruiz', 'Juana Diaz'])
    expect(matchPeople(people, 'ZOE').map((p) => p.name)).toEqual(['Zoë Adams'])
    expect(matchPeople(people, '  ')).toEqual([])
  })
})

describe('Add to chat on a passage', () => {
  test('the selected text goes whole; its chip quotes its start on one line', () => {
    const text = 'The account locks\nafter five failed attempts. '.repeat(10)
    const ref = refOfPassage(ID(20), 'Sign-in: Requirements', text)!
    expect(ref.ref).toEqual({ kind: 'document', id: ID(20), passage: text })
    expect(ref.kind).toBe('passage')
    expect(ref.label.startsWith('Sign-in: Requirements: “The account locks after five')).toBe(true)
    expect(ref.label.endsWith('…”')).toBe(true)
    // without the document's title, the quote alone
    expect(refOfPassage(ID(20), null, 'Short.')!.label).toBe('“Short.”')
  })

  test('only white space is nothing to add; NUL and half a surrogate pair are left out', () => {
    expect(refOfPassage(ID(20), 'Doc', ' \n\t ')).toBeNull()
    expect(storableText('a\u0000b\ud800c\udc00d😀')).toBe('abcd😀')
    expect(refOfPassage(ID(20), 'Doc', 'x\u0000y')!.ref).toEqual({ kind: 'document', id: ID(20), passage: 'xy' })
  })

  test('two passages of one document are two chips; the same passage twice is one', () => {
    const a = refOfPassage(ID(20), 'Doc', 'First part.')!
    const b = refOfPassage(ID(20), 'Doc', 'Second part.')!
    expect(a.key).not.toBe(b.key)
    expect(refOfPassage(ID(20), 'Doc', 'First part.')!.key).toBe(a.key)
    expect(passageQuote('x'.repeat(100))).toBe(`${'x'.repeat(60)}…`)
  })
})

describe('what the box takes', () => {
  const item = (n: number): DraftReference => refOfItem('workItem', { id: ID(n), key: `NEX-${n}`, title: `Item ${n}` })

  test('the same item once, and 30 at most', () => {
    let refs: DraftReference[] = []
    for (let n = 1; n <= AGENT_CHAT_LIMITS.referencesPerMessage; n++) {
      const out = addReference(refs, item(n))
      expect(out.refused).toBeNull()
      refs = out.refs
    }
    expect(refs).toHaveLength(30)
    expect(addReference(refs, item(1)).refused).toBe('duplicate')
    const over = addReference(refs, item(31))
    expect(over.refused).toBe('tooMany')
    expect(over.refs).toHaveLength(30)
  })

  test('passages count their UTF-8 bytes against 64 KB in all, as the platform does', () => {
    const max = AGENT_CHAT_LIMITS.passageBytes
    const whole = refOfPassage(ID(20), 'Doc', 'a'.repeat(max))!
    expect(addReference([], whole).refused).toBeNull()
    // é is two bytes in UTF-8: half as many characters fill it
    const accented = refOfPassage(ID(21), 'Doc', 'é'.repeat(max / 2 + 1))!
    expect(addReference([], accented).refused).toBe('passageTooLong')
    const first = addReference([], refOfPassage(ID(20), 'Doc', 'b'.repeat(max - 10))!).refs
    expect(passageBytesOf(first)).toBe(max - 10)
    expect(addReference(first, refOfPassage(ID(21), 'Doc', 'c'.repeat(11))!).refused).toBe('passageTooLong')
    expect(addReference(first, refOfPassage(ID(21), 'Doc', 'c'.repeat(10))!).refused).toBeNull()
    // other items do not count against the passages
    expect(addReference(first, item(1)).refused).toBeNull()
  })

  test('keys name the kind and id, so a work item and a theme with one id are two chips', () => {
    expect(referenceKey({ kind: 'workItem', id: ID(1) })).not.toBe(referenceKey({ kind: 'theme', id: ID(1) }))
  })
})

describe('files', () => {
  const MB = 1024 * 1024
  test('the platform’s types (by the extension when the browser gives none), not empty, at most 25 MB, 20 a question', () => {
    expect(fileRefusal({ name: 'brief.pdf', type: 'application/pdf', size: 10 }, 0)).toBeNull()
    expect(fileRefusal({ name: 'notes.md', type: '', size: 10 }, 0)).toBeNull()
    expect(fileRefusal({ name: 'shot.png', type: 'image/png', size: 10 }, 0)).toBeNull()
    expect(fileRefusal({ name: 'app.exe', type: 'application/x-msdownload', size: 10 }, 0)).toBe('type')
    expect(fileRefusal({ name: 'movie.mp4', type: 'video/mp4', size: 10 }, 0)).toBe('type')
    expect(fileRefusal({ name: 'empty.txt', type: 'text/plain', size: 0 }, 0)).toBe('empty')
    expect(fileRefusal({ name: 'big.pdf', type: 'application/pdf', size: 25 * MB }, 0)).toBeNull()
    expect(fileRefusal({ name: 'big.pdf', type: 'application/pdf', size: 25 * MB + 1 }, 0)).toBe('tooLarge')
    expect(fileRefusal({ name: 'big.pdf', type: 'application/pdf', size: 26 * MB }, 0)).toBe('tooLarge')
    expect(fileRefusal({ name: 'a.pdf', type: 'application/pdf', size: 10 }, 19)).toBeNull()
    expect(fileRefusal({ name: 'a.pdf', type: 'application/pdf', size: 10 }, 20)).toBe('tooMany')
  })

  test('a name the platform takes: one line, no control characters, 200 characters with its extension kept', () => {
    expect(attachmentNameOf('  Q3\nplan\u0007.pdf ')).toBe('Q3 plan .pdf')
    expect(attachmentNameOf('\u0000\u0001', 'image.png')).toBe('image.png')
    expect(attachmentNameOf('')).toBe('file')
    expect(attachmentNameOf('invoice_\u202Egnp.exe')).toBe('invoice_gnp.exe')
    const long = attachmentNameOf(`${'n'.repeat(300)}.docx`)
    expect(long).toHaveLength(200)
    expect(long.endsWith('n.docx')).toBe(true)
    // never half of a surrogate pair at the cut
    const emoji = attachmentNameOf(`${'😀'.repeat(150)}.pdf`)
    expect(emoji.length).toBeLessThanOrEqual(200)
    expect(emoji.endsWith('😀.pdf')).toBe(true)
    expect(storableText(emoji)).toBe(emoji)
  })

  test('a file’s state in words; a reason the box does not know reads as unknown', () => {
    expect(fileStatusKey({ status: 'uploading', reason: null })).toBe('specs.agent.chat.files.status.uploading')
    expect(fileStatusKey({ status: 'refused', reason: 'secret_in_attachment' })).toBe('specs.agent.chat.files.reason.secret_in_attachment')
    expect(fileStatusKey({ status: 'failed', reason: 'something_new' })).toBe('specs.agent.chat.files.reason.unknown')
    expect(fileStatusKey({ status: 'failed', reason: 'toString' })).toBe('specs.agent.chat.files.reason.unknown')
    expect(fileStatusKey({ status: 'failed', reason: null })).toBe('specs.agent.chat.files.reason.unknown')
  })

  test('a sent file opens through the platform’s redirect, its ids escaped', () => {
    expect(attachmentFileHref(ID(1), ID(2), { id: ID(3) })).toBe(`/api/v1/orgs/${ID(1)}/agent-chats/${ID(2)}/attachments/${ID(3)}/file`)
  })
})

describe('a sent question’s chips', () => {
  const doc = (over: Partial<Extract<AgentChatMessageReference, { kind: 'document' }>> = {}): AgentChatMessageReference => ({
    kind: 'document',
    id: ID(20),
    headingId: null,
    heading: null,
    title: 'Requirements',
    documentKind: 'requirements',
    specId: ID(30),
    specSlug: 'sign-in',
    documentName: null,
    passage: null,
    ...over,
  })

  test('each kind leads to its page', () => {
    expect(messageRefHref(doc(), place)).toBe('/o/acme/specs/NEX/s/sign-in/requirements')
    expect(messageRefHref(doc({ headingId: 'lock-out', heading: 'Lock out' }), place)).toBe('/o/acme/specs/NEX/s/sign-in/requirements#lock-out')
    expect(messageRefHref(doc({ documentKind: 'product', specId: null, specSlug: null, documentName: 'product' }), place)).toBe('/o/acme/specs/NEX/product/product')
    expect(messageRefHref(doc({ documentKind: 'knowledge', specId: null, specSlug: null }), place)).toBe(`/o/acme/specs/knowledge/${ID(20)}`)
    expect(messageRefHref({ kind: 'workItem', id: ID(12), key: 'NEX-12', title: 'Ask' }, place)).toBe('/o/acme/specs/NEX/items/NEX-12')
    expect(messageRefHref({ kind: 'feedbackItem', id: ID(7), number: 7, title: 'Slow' }, place)).toBe('/o/acme/specs/NEX/feedback/FB-7')
    expect(messageRefHref({ kind: 'theme', id: ID(2), number: 2, title: 'Speed' }, place)).toBe('/o/acme/specs/NEX/feedback/themes/THM-2')
    expect(messageRefHref({ kind: 'knowledgeFile', id: ID(3), name: 'Brief.pdf' }, place)).toBe(`/o/acme/specs/NEX/knowledge?file=${ID(3)}`)
    expect(messageRefHref({ kind: 'member', id: ID(9), name: 'Ana' }, place)).toBe('/o/acme/specs/NEX/settings/members')
    // a spec document without its slug, and no place: text only
    expect(messageRefHref(doc({ specSlug: null }), place)).toBeNull()
    expect(messageRefHref(doc(), null)).toBeNull()
  })

  test('their words and kind', () => {
    expect(messageRefLabel(doc())).toBe('Requirements')
    expect(messageRefLabel(doc({ headingId: 'lock-out', heading: 'Lock out' }))).toBe('Requirements › Lock out')
    expect(messageRefLabel(doc({ passage: { quote: 'The account locks', chars: 5000 } }))).toBe('Requirements: “The account locks”')
    expect(messageRefKind(doc({ passage: { quote: 'x', chars: 1 } }))).toBe('passage')
    expect(messageRefKind(doc({ headingId: 'a', heading: 'A' }))).toBe('heading')
    expect(messageRefLabel({ kind: 'feedbackItem', id: ID(7), number: 7, title: 'Slow' })).toBe('FB-7 Slow')
    expect(messageRefLabel({ kind: 'theme', id: ID(2), number: 2, title: 'Speed' })).toBe('THM-2 Speed')
    expect(messageRefLabel({ kind: 'member', id: ID(9), name: 'Ana' })).toBe('Ana')
  })

  test('two documents that would say the same: each by the short name of its spec, or its own; one document twice, and what has no such name, stay as they are', () => {
    const feature = (n: number, name: string) => doc({ id: ID(n), title: 'Basket', documentKind: 'feature', specId: null, specSlug: null, documentName: name })
    expect(messageRefLabels([doc(), doc({ id: ID(21), specSlug: 'sign-out' }), feature(30, 'basket'), feature(31, 'basket-2')])).toEqual(['Requirements (sign-in)', 'Requirements (sign-out)', 'Basket (basket)', 'Basket (basket-2)'])
    expect(messageRefLabels([doc(), doc(), doc({ id: ID(21), headingId: 'a', heading: 'A' })])).toEqual(['Requirements', 'Requirements', 'Requirements › A'])
    expect(messageRefLabels([{ kind: 'member', id: ID(9), name: 'Ana' }, { kind: 'member', id: ID(10), name: 'Ana' }])).toEqual(['Ana', 'Ana'])
  })
})
