/** THR-01 (#142): the Threads commands are hidden while Threads is turned off; nothing else is. */

import { describe, expect, it } from 'bun:test'
import { actions, type ActionId } from '../definitions'
import { isActionHidden } from '../types'
import { ACTION_LABEL_KEYS } from '../labels'

const ids = Object.keys(actions) as ActionId[]

describe('feature actions', () => {
  it('the Threads commands belong to the threads feature', () => {
    const threads = ids.filter(id => actions[id].category === 'Threads')
    expect(threads).toEqual(['threads.openChat', 'threads.openThreads', 'threads.openOverview', 'threads.moveChatToThread'])
    for (const id of threads) expect(ACTION_LABEL_KEYS[id]).toMatch(/^shortcuts\.action\.(openProject|moveChatToThread$)/)
  })

  it('hides them, and only them, while Threads is off', () => {
    const hiddenOff = ids.filter(id => isActionHidden(actions[id], { threads: false }))
    expect(hiddenOff).toEqual(['threads.openChat', 'threads.openThreads', 'threads.openOverview', 'threads.moveChatToThread'])
    expect(ids.filter(id => isActionHidden(actions[id], { threads: true }))).toEqual([])
  })
})
