import { describe, expect, it } from 'bun:test'
import { createElement } from 'react'
import { turnCardPropsEqual, type TurnCardProps } from '../TurnCard'

const activities: TurnCardProps['activities'] = []
const turn = (over: Partial<TurnCardProps> = {}) => ({ sessionId: 's1', turnId: 't1', activities, isStreaming: false, isComplete: true, ...over }) as TurnCardProps
const undo = (checkpoint: string, disabled = false) => createElement('button', { title: checkpoint, disabled })

describe('a turn that is not drawn again', () => {
  it('stays as it is while nothing it shows changed', () => {
    const changesAction = undo('two')
    expect(turnCardPropsEqual(turn(), turn())).toBe(true)
    expect(turnCardPropsEqual(turn({ changesAction }), turn({ changesAction }))).toBe(true)
  })

  // Undo came with the checkpoint of the turn before, was drawn once and kept that one: the server refused it with
  // "A message was sent in this chat in the meantime", as often as one pressed
  it('is drawn again when its Undo comes, goes, or is of another turn', () => {
    expect(turnCardPropsEqual(turn(), turn({ changesAction: undo('one') }))).toBe(false)
    expect(turnCardPropsEqual(turn({ changesAction: undo('one') }), turn())).toBe(false)
    expect(turnCardPropsEqual(turn({ changesAction: undo('one', true) }), turn({ changesAction: undo('two') }))).toBe(false)
  })

  it('is drawn again when a link points at one of its steps, and when it does no more', () => {
    expect(turnCardPropsEqual(turn(), turn({ shownStep: 'm3' }))).toBe(false)
    expect(turnCardPropsEqual(turn({ shownStep: 'm3' }), turn({ shownStep: 'm4' }))).toBe(false)
    expect(turnCardPropsEqual(turn({ shownStep: 'm3' }), turn())).toBe(false)
  })
})
