/** A comment sent in one tab leaves the drafts of a tab that the browser copied from it, and only the same words do. */
import { describe, expect, test } from 'bun:test'
import { createDraftTabs, forgetIn, type SentDraft } from '../draft-tabs'
import { sessionDrafts } from '../model'

const KEY = 'nexgile.specs.comment.draft.d.new'

function storage(entries: Record<string, string> = {}) {
  const items = new Map(Object.entries(entries))
  return { items, getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) }
}

/** Two tabs: each has its own storage, and hears the other. */
function tabs() {
  const hear: Array<Array<(event: MessageEvent) => void>> = [[], []]
  return [0, 1].map((own) => {
    const kept = storage({ [KEY]: 'Is this for all shops?' })
    const channel = {
      postMessage: (data: unknown) => hear[1 - own]!.forEach((listener) => listener({ data: structuredClone(data) } as MessageEvent)),
      addEventListener: (_type: string, listener: (event: MessageEvent) => void) => void hear[own]!.push(listener),
    } as unknown as BroadcastChannel
    const between = createDraftTabs(channel, forgetIn(kept))
    return { kept, drafts: sessionDrafts(kept, between), beside: sessionDrafts(kept, between), channel }
  })
}

describe('a tab that was copied', () => {
  test('forgets the draft that the other tab sent, in every part of the page, and its boxes hear of it', () => {
    const [a, b] = tabs()
    const heard: SentDraft[] = []
    const leave = b!.drafts.onSent!((sent) => {
      // the draft is gone before a box hears of it
      expect(b!.drafts.get(KEY)).toBe('')
      heard.push(sent)
    })
    // written here too, so that a memory of it would show
    b!.drafts.set(KEY, 'Is this for all shops?')
    a!.drafts.sent!(KEY, 'Is this for all shops?')
    a!.drafts.set(KEY, '')
    expect(heard).toEqual([{ key: KEY, text: 'Is this for all shops?' }])
    expect(b!.drafts.get(KEY)).toBe('')
    expect(b!.beside.get(KEY)).toBe('')
    leave()
    a!.drafts.sent!(KEY, 'Another')
    expect(heard).toHaveLength(1)
  })

  test('keeps words that went on, and the draft of another thread', () => {
    const [a, b] = tabs()
    b!.drafts.set(KEY, 'Is this for all shops? And from when?')
    b!.drafts.set('nexgile.specs.comment.draft.d.t1', 'Is this for all shops?')
    a!.drafts.sent!(KEY, 'Is this for all shops?')
    expect(b!.drafts.get(KEY)).toBe('Is this for all shops? And from when?')
    expect(b!.drafts.get('nexgile.specs.comment.draft.d.t1')).toBe('Is this for all shops?')
  })

  test('a browser without a channel, a closed one, a storage that refuses, and a word of something else do no harm', () => {
    const hear: Array<(event: MessageEvent) => void> = []
    const closed = createDraftTabs(
      {
        postMessage: () => {
          throw new Error('closed')
        },
        addEventListener: (_type: string, listener: (event: MessageEvent) => void) => void hear.push(listener),
      } as unknown as BroadcastChannel,
      forgetIn({
        getItem: () => {
          throw new Error('denied')
        },
        removeItem: () => undefined,
      }),
    )
    expect(() => closed.tell({ key: KEY, text: 'x' })).not.toThrow()
    for (const data of [null, 'x', { key: KEY }, { key: KEY, text: 'x' }]) expect(() => hear[0]!({ data } as MessageEvent)).not.toThrow()
    expect(() => createDraftTabs(null, forgetIn(null)).tell({ key: KEY, text: 'x' })).not.toThrow()
  })
})
