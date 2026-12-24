/** A person's edits while the agent or somebody else saves versions: neither side's work is lost. */
import { describe, expect, it } from 'bun:test'
import { mergeSheetContents, setCell, type SheetContent } from '@nexgile/shared/artifact-types/sheet'
import type { ArtifactEditOutcome } from '../../renderer-registry'
import { ArtifactEditKeeper } from '../artifact-edits'

const START: SheetContent = { sheets: [{ name: 'Sheet1', cells: { A1: { v: 'start' } } }] }
const typed = (content: SheetContent, key: string, v: string) => setCell(content, 0, key, { v })
const cells = (content: SheetContent | null) => Object.fromEntries(Object.entries(content?.sheets[0]!.cells ?? {}).map(([key, cell]) => [key, cell.v]))

/** The keeper with a stored version that refuses a write made on an older one, as the workspace does. */
function harness() {
  let version = START
  let shown: SheetContent | null = null
  const written: SheetContent[] = []
  const answers: Array<(outcome: ArtifactEditOutcome) => void> = []
  const keeper = new ArtifactEditKeeper<SheetContent>({
    stored: START,
    merge: mergeSheetContents,
    write: (content) => {
      written.push(content)
      return new Promise(resolve => answers.push(resolve))
    },
    onDraft: (draft) => { shown = draft },
  })
  return {
    keeper,
    written,
    shown: () => shown ?? version,
    /** A version comes in. */
    arrives: (content: SheetContent) => { version = content; keeper.follow(content) },
    answer: async (outcome: ArtifactEditOutcome) => { answers.shift()!(outcome); await Promise.resolve(); await Promise.resolve() },
  }
}

describe('ArtifactEditKeeper', () => {
  it('puts edits not saved yet into the version somebody else saves, and saves both', async () => {
    const h = harness()
    h.keeper.change(typed(h.shown(), 'B1', 'mine'))
    h.arrives(typed(START, 'C1', 'theirs'))
    expect(cells(h.shown())).toEqual({ A1: 'start', B1: 'mine', C1: 'theirs' })
    void h.keeper.save()
    expect(cells(h.written[0]!)).toEqual({ A1: 'start', B1: 'mine', C1: 'theirs' })
  })

  it('saves again on top of the newer version when it came a moment too late', async () => {
    for (const newerFirst of [true, false]) {
      const h = harness()
      h.keeper.change(typed(h.shown(), 'B1', 'mine'))
      void h.keeper.save()
      const newer = typed(START, 'C1', 'theirs')
      if (newerFirst) h.arrives(newer)
      await h.answer('stale')
      if (!newerFirst) h.arrives(newer)
      expect(h.written).toHaveLength(2)
      expect(cells(h.written[1]!)).toEqual({ A1: 'start', B1: 'mine', C1: 'theirs' })
      expect(cells(h.shown())).toEqual({ A1: 'start', B1: 'mine', C1: 'theirs' })
    }
  })

  it('shows the version again once it holds the edits, and what is typed while they are saved stays', async () => {
    const h = harness()
    h.keeper.change(typed(h.shown(), 'B1', 'one'))
    const first = h.shown()
    void h.keeper.save()
    h.keeper.change(typed(h.shown(), 'B2', 'two'))
    h.arrives(first)
    await h.answer('saved')
    expect(cells(h.shown())).toEqual({ A1: 'start', B1: 'one', B2: 'two' })
    void h.keeper.save()
    const second = h.shown()
    await h.answer('saved')
    h.arrives(second)
    // Nothing of the person's is left: the next version is drawn as it is
    h.arrives(START)
    expect(h.shown()).toBe(START)
  })

  it('keeps an edit that could not be written, for the next save', async () => {
    const h = harness()
    h.keeper.change(typed(h.shown(), 'B1', 'mine'))
    void h.keeper.save()
    await h.answer('failed')
    expect(h.written).toHaveLength(1)
    void h.keeper.save()
    expect(cells(h.written[1]!)).toEqual({ A1: 'start', B1: 'mine' })
  })

  it('writes nothing when nothing changed', () => {
    const h = harness()
    void h.keeper.save()
    h.arrives(typed(START, 'C1', 'theirs'))
    expect(h.written).toEqual([])
  })
})
