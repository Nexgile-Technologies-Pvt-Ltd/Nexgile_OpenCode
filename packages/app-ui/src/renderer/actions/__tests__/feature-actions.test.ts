/**
 * THR-01 (#142), THR-24 (#165): the Threads commands (the Coding Agent's eight, plus OpenCode's
 * three that open a project tab) are hidden while Threads is turned off; nothing else is.
 * CLI-8 (#2377): the same for the two commands of the list of all work, while no organisation of the person has it.
 */

import { describe, expect, it } from 'bun:test'
import { actions, type ActionId } from '../definitions'
import { isActionHidden } from '../types'
import { ACTION_LABEL_KEYS } from '../labels'

const ids = Object.keys(actions) as ActionId[]

const THREADS_COMMANDS: ActionId[] = [
  'threads.openChat', 'threads.openThreads', 'threads.openOverview',
  // The Coding Agent's "Commands": Move This Chat to a Thread (THR-11), then Open, New Project,
  // Pause, Resume, Open Wide, Back to Sidebar, Continue This Chat as a Project (THR-24).
  'threads.moveChatToThread',
  'threads.open', 'threads.newProject', 'threads.pause', 'threads.resume', 'threads.openWide', 'threads.backToSidebar',
  'threads.continueChatAsProject',
]

describe('feature actions', () => {
  it('the Threads commands belong to the threads feature', () => {
    const threads = ids.filter(id => actions[id].category === 'Threads')
    expect(threads).toEqual(THREADS_COMMANDS)
    for (const id of threads) expect(ACTION_LABEL_KEYS[id]).toMatch(/^shortcuts\.action\.(openProject|threads|moveChatToThread$)/)
  })

  it('hides them, and only them, while Threads is off', () => {
    const hiddenOff = ids.filter(id => isActionHidden(actions[id], { threads: false, allWork: true }))
    expect(hiddenOff).toEqual(THREADS_COMMANDS)
    expect(ids.filter(id => isActionHidden(actions[id], { threads: true, allWork: true }))).toEqual([])
  })

  it('hides the commands of the list of all work, and only them, while no organisation has it', () => {
    const own: ActionId[] = ['work.open', 'work.next']
    expect(ids.filter(id => isActionHidden(actions[id], { threads: true, allWork: false }))).toEqual(own)
    for (const id of own) expect(ACTION_LABEL_KEYS[id]).toMatch(/^allWork\./)
  })

  it('no other action has the key for the next one that waits', () => {
    expect(ids.filter(id => actions[id].defaultHotkey === actions['work.next'].defaultHotkey)).toEqual(['work.next'])
  })
})
