import { describe, expect, it } from 'bun:test'
import { createAttachmentSync } from '../attachment-sync'

type File = { path: string }
type Update = (list: File[]) => File[]

/**
 * The box and the page as React renders them: what is asked for during one render is there at the next. `box` and
 * `page` ask for a change; `settle` renders until nothing changes any more, and says how many renders it took.
 */
function screen(initial: File[] = []) {
  let state = { box: initial, page: initial }
  let asked: { box: Update[]; page: Update[] } = { box: [], page: [] }
  const sync = createAttachmentSync(initial)
  const render = () => {
    const { box, page } = asked
    asked = { box: [], page: [] }
    state = { box: box.reduce((list, update) => update(list), state.box), page: page.reduce((list, update) => update(list), state.page) }
    const { take, save } = sync.rendered(state.box, state.page)
    if (take) asked.box.push(() => take)
    if (save) asked.page.push(() => save)
  }
  return {
    box: (update: Update) => void asked.box.push(update),
    page: (update: Update) => void asked.page.push(update),
    render,
    settle() {
      let renders = 0
      do render()
      while (++renders < 50 && asked.box.length + asked.page.length > 0)
      return renders
    },
    get state() {
      return { box: state.box.map(f => f.path), page: state.page.map(f => f.path) }
    },
  }
}

const note = { path: 'note.txt' }
const plan = { path: 'plan.md' }

describe('the files of the message box and of its page', () => {
  it('hands the person\'s changes to the page, and takes the page\'s: another chat, a draft read late', () => {
    const s = screen()
    s.box(list => [...list, note])
    expect(s.settle()).toBeLessThan(4)
    expect(s.state).toEqual({ box: ['note.txt'], page: ['note.txt'] })
    s.page(() => [])
    expect(s.settle()).toBeLessThan(4)
    expect(s.state).toEqual({ box: [], page: [] })
    s.page(() => [plan])
    expect(s.settle()).toBeLessThan(4)
    expect(s.state).toEqual({ box: ['plan.md'], page: ['plan.md'] })
  })

  it('keeps the file of a message that did not reach the workspace, whenever it comes back during the send', () => {
    for (let rendersBefore = 0; rendersBefore < 5; rendersBefore++) {
      const s = screen()
      s.box(list => [...list, note])
      s.settle()
      // The send clears both lists; the refused message brings the file back a few renders later
      s.box(() => [])
      s.page(() => [])
      for (let i = 0; i < rendersBefore; i++) s.render()
      s.page(() => [{ ...note }])
      expect(s.settle(), `after ${rendersBefore} renders`).toBeLessThan(6)
      expect(s.state, `after ${rendersBefore} renders`).toEqual({ box: ['note.txt'], page: ['note.txt'] })
    }
  })

  it('keeps two files added one right after the other', () => {
    const s = screen()
    s.box(list => [...list, note])
    s.render()
    s.box(list => [...list, plan])
    expect(s.settle()).toBeLessThan(5)
    expect(s.state).toEqual({ box: ['note.txt', 'plan.md'], page: ['note.txt', 'plan.md'] })
  })

  it('saves nothing at the first render, so a draft that is still being read stays', () => {
    const empty: File[] = []
    expect(createAttachmentSync(empty).rendered(empty, [])).toEqual({})
    const s = screen()
    s.render()
    s.page(list => (list.length === 0 ? [note] : list))
    s.settle()
    expect(s.state).toEqual({ box: ['note.txt'], page: ['note.txt'] })
  })
})
