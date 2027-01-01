/** The changes of the canvas (STU-5): saved one by one, taken back and done again, also with other people and without a network. */
import { describe, expect, test } from 'bun:test'
import type { Command } from '@nexgile/agent-spec/edit'
import { edit } from '@nexgile/agent-spec/edit'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import type { Undecided } from '@nexgile/agent-spec/merge'
import { textsOf, bytes, Keeper, Service, until } from './made-up'
import { errorAnswer } from '../../../shell/__tests__/fake-fetch'
import { messageOf, newHistory, saveStateOf, withPlace } from '../edit-store'

const FLOW = 'workflows/refund.yaml'
const FILES = bytes({
  'agent-package.yaml': 'format: nexgile.package/v1\nid: refunds\ntitle: Refunds\n',
  [FLOW]: 'id: refund\ntitle: Refund\nsteps:\n  # first\n  - id: look\n    title: Look\n    kind: read\n    read: get-invoice\n  - id: done\n    title: Done\n    kind: end\n    result: booked\n',
})
const title = (step: string, value: string): Command => ({ do: 'setField', file: FLOW, step, path: ['title'], value })
const back = (words: string) => `Took back: ${words}`
const again = (words: string) => `Did again: ${words}`
const flow = (service: Service) => service.versions.at(-1)!.get(FLOW)!
const withTitle = (files: PackageFiles, step: string, value: string): PackageFiles => {
  const done = edit(files, title(step, value))
  if (!done.ok) throw new Error(JSON.stringify(done.problem))
  return done.files
}
const isSaved = ({ now }: ReturnType<Service['person']>) => () => now().code.changes.size === 0 && !now().code.saving && !now().code.unanswered

describe('each finished change', () => {
  test('is a version with its words, and nothing else of the file is different', async () => {
    const service = new Service(FILES)
    const olivia = service.person()
    expect(olivia.store.do(title('look', 'Look at the invoice'), 'Changed the title of "Look".')).toMatchObject({ ok: true })
    // At once on the page, before the service has answered
    expect(textsOf(olivia.now().code.files).get(FLOW)).toContain('title: Look at the invoice')
    await until(isSaved(olivia))
    expect(service.versions.length).toBe(2)
    expect(flow(service)).toBe(textsOf(FILES).get(FLOW)!.replace('title: Look\n', 'title: Look at the invoice\n'))
    expect([service.messages[1], olivia.told(), olivia.now().code.saved?.version]).toEqual(['Changed the title of "Look".', 1, 2])
  })
  test('that came while another one was on its way goes into the next version', async () => {
    const service = new Service(FILES)
    const olivia = service.person()
    for (const [index, words] of ['a', 'b', 'c'].entries()) olivia.store.do(title('look', words), `Change ${index}.`)
    await until(isSaved(olivia))
    expect(service.messages.slice(1).join(' ')).toBe('Change 0. Change 1. Change 2.')
    expect(flow(service)).toContain('title: c\n')
    expect(service.versions.length).toBeLessThanOrEqual(3)
  })
  test('that is taken back and done again while the first of both is on its way is not called saved before the service has it', async () => {
    const service = new Service(FILES)
    const olivia = service.person()
    const seen: Array<[state: string, title: string]> = []
    olivia.store.do(title('look', 'new'), 'New.')
    await until(isSaved(olivia))
    let isAgain = false
    olivia.store.subscribe(() => {
      // what the page draws: it does so when the store is done with one step
      queueMicrotask(() => seen.push([saveStateOf(olivia.now(), false), flow(service).match(/title: (\w+)\n    kind: read/)![1]!]))
      // the version without the change is on its way when it comes again
      if (isAgain || !olivia.now().code.saving) return
      isAgain = true
      olivia.store.redo(again)
      expect([olivia.now().code.changes.size, saveStateOf(olivia.now(), false)]).toEqual([0, 'saving'])
    })
    olivia.store.undo(back)
    await until(() => isAgain && isSaved(olivia)())
    expect(flow(service)).toContain('title: new\n')
    expect(seen.filter(([state, now]) => state === 'saved' && now !== 'new')).toEqual([])
    expect(seen.at(-1)).toEqual(['saved', 'new'])
  })
  test('of several commands is one, or none of them', async () => {
    const service = new Service(FILES)
    const olivia = service.person()
    const refused = olivia.store.do([title('look', 'x'), title('nobody', 'y')], 'Two.')
    expect(refused).toMatchObject({ ok: false, problem: { code: 'not_there' } })
    expect([olivia.now().code.changes.size, olivia.now().undo]).toEqual([0, null])
    olivia.store.do([title('look', 'x'), title('look', 'y'), title('done', 'z')], 'Three.')
    await until(isSaved(olivia))
    expect([service.versions.length, olivia.now().undo]).toEqual([2, 'Three.'])
    expect(olivia.store.undo(back)).toBe('done')
    await until(isSaved(olivia))
    expect([flow(service), service.messages[2]]).toEqual([textsOf(FILES).get(FLOW)!, 'Took back: Three.'])
  })
  test('that changes nothing makes no version and nothing to take back', async () => {
    const service = new Service(FILES)
    const olivia = service.person()
    olivia.store.do(title('look', 'Look'), 'Nothing.')
    expect([service.requests, olivia.now().undo]).toEqual([[], null])
  })
})

describe('a text that was typed', () => {
  const SCRIPT = 'scripts/days.py'
  const CODE = 'def run(input):\n    days = 1\n    rate = 2\n\n    return {"days": days}\n'
  const files = bytes({ ...Object.fromEntries(textsOf(FILES)), [SCRIPT]: CODE })
  const code = (service: Service) => service.versions.at(-1)!.get(SCRIPT)

  test('is one change, however long the person wrote, and can be taken back', async () => {
    const service = new Service(files)
    const olivia = service.person()
    expect(olivia.store.write(SCRIPT, CODE, CODE.replace('days = 1', 'days = 3'), 'Changed the code of "Days".')).toBe(true)
    await until(isSaved(olivia))
    expect([service.versions.length, code(service), service.messages[1], olivia.now().undo]).toEqual([2, CODE.replace('days = 1', 'days = 3'), 'Changed the code of "Days".', 'Changed the code of "Days".'])
    expect(olivia.store.undo(back)).toBe('done')
    await until(isSaved(olivia))
    expect(code(service)).toBe(CODE)
    expect(olivia.store.redo(again)).toBe('done')
    expect(textsOf(olivia.now().code.files).get(SCRIPT)).toContain('days = 3')
  })
  test('that is the same as before is no change, and one for a file that is gone is not done', async () => {
    const service = new Service(files)
    const olivia = service.person()
    expect([olivia.store.write(SCRIPT, CODE, CODE, 'Nothing.'), olivia.now().undo, service.requests]).toEqual([true, null, []])
    expect([olivia.store.write('scripts/gone.py', 'a', 'b', 'Gone.'), olivia.now().undo]).toEqual([false, null])
  })
  test('is joined with what somebody else saved in the meantime, and taking it back leaves that', async () => {
    const service = new Service(files)
    const olivia = service.person()
    const theirs = CODE.replace('def run(input):\n', '# days\ndef run(input):\n')
    service.add(bytes({ ...Object.fromEntries(textsOf(FILES)), [SCRIPT]: theirs }))
    olivia.store.follow(service.newest)
    olivia.store.write(SCRIPT, CODE, CODE.replace('"days": days', '"days": days * rate'), 'Mine.')
    expect(textsOf(olivia.now().code.files).get(SCRIPT)).toBe(theirs.replace('"days": days', '"days": days * rate'))
    olivia.store.undo(back)
    expect(textsOf(olivia.now().code.files).get(SCRIPT)).toBe(theirs)
  })
  test('is asked about where both changed the same line, and nothing is saved before the answer', async () => {
    const service = new Service(files)
    const olivia = service.person()
    service.add(bytes({ ...Object.fromEntries(textsOf(FILES)), [SCRIPT]: CODE.replace('days = 1', 'days = 7') }))
    olivia.store.follow(service.newest)
    olivia.store.write(SCRIPT, CODE, CODE.replace('days = 1', 'days = 3'), 'Mine.')
    expect(olivia.now().code.toDecide.get(SCRIPT)).toMatchObject({ kind: 'places', places: [{ theirs: '    days = 7\n' }] })
    expect(await olivia.store.whenSaved()).toBeNull()
    expect(service.requests).toEqual([])
    olivia.store.decidePlace(SCRIPT, 0, true)
    expect(textsOf(olivia.now().code.files).get(SCRIPT)).toContain('days = 7')
  })
})

describe('the version that holds everything', () => {
  test('is there at once when nothing is waiting, and after the last save otherwise', async () => {
    const service = new Service(FILES)
    const olivia = service.person()
    expect(await olivia.store.whenSaved()).toBe(1)
    olivia.store.do(title('look', 'One'), 'One.')
    olivia.store.do(title('look', 'Two'), 'Two.')
    const version = await olivia.store.whenSaved()
    expect([version, service.versions.length]).toEqual([service.versions.length, version!])
    expect(flow(service)).toContain('title: Two\n')
  })
  test('is none while the service refuses, or does not answer', async () => {
    for (const answer of [errorAnswer(403, 'forbidden'), errorAnswer(503, 'unavailable')]) {
      const service = new Service(FILES)
      service.answers = [answer]
      const olivia = service.person({ wait: () => new Promise(() => {}) })
      olivia.store.do(title('look', 'One'), 'One.')
      expect(await olivia.store.whenSaved()).toBeNull()
      olivia.store.close()
    }
  })
})

describe('undo and redo', () => {
  test('go back and forth, and a new change ends what could be done again', async () => {
    const service = new Service(FILES)
    const { store, now } = service.person()
    store.do(title('look', 'One'), 'One.')
    store.do(title('look', 'Two'), 'Two.')
    const at = () => /title: (.*)\n {4}kind: read/.exec(textsOf(now().code.files).get(FLOW)!)![1]
    expect([store.undo(back), at(), now().undo, now().redo]).toEqual(['done', 'One', 'One.', 'Two.'])
    expect([store.undo(back), at(), now().undo, now().redo]).toEqual(['done', 'Look', null, 'One.'])
    expect(store.undo(back)).toBe('nothing')
    expect([store.redo(again), at(), store.redo(again), at(), store.redo(again)]).toEqual(['done', 'One', 'done', 'Two', 'nothing'])
    expect([store.undo(back), at()]).toEqual(['done', 'One'])
    store.do(title('done', 'End'), 'End.')
    expect([now().redo, now().undo]).toEqual([null, 'End.'])
  })
  test('a new file goes and comes back', async () => {
    const service = new Service(FILES)
    const olivia = service.person()
    olivia.store.do({ do: 'addThing', part: 'agents', id: 'reader', value: { id: 'reader', title: 'Reader' } }, 'New agent.')
    olivia.store.undo(back)
    expect(olivia.store.files.has('agents/reader.yaml')).toBe(false)
    olivia.store.redo(again)
    await until(isSaved(olivia))
    expect(service.versions.at(-1)!.get('agents/reader.yaml')).toBe('id: reader\ntitle: Reader\n')
  })
  test('take back only the own change, also when somebody else changed the same step since', async () => {
    const service = new Service(FILES)
    const olivia = service.person()
    olivia.store.do(title('look', 'Mine'), 'Mine.')
    await until(isSaved(olivia))
    const theirs = edit(service.newest.files, { do: 'setField', file: FLOW, step: 'look', path: ['description'], value: 'Theirs' })
    if (!theirs.ok) throw new Error()
    service.add(theirs.files)
    olivia.store.follow(service.newest)
    expect(olivia.store.undo(back)).toBe('done')
    await until(isSaved(olivia))
    expect(flow(service)).toContain('title: Look\n    description: Theirs\n    kind: read')
    expect(olivia.store.redo(again)).toBe('done')
  })
  test('go on after a look at another view, also over versions that were put together meanwhile', async () => {
    const service = new Service(FILES)
    const history = newHistory()
    const before = service.person({ history })
    for (const name of ['One', 'Two', 'Three']) {
      before.store.do(title('look', name), `${name}.`)
      await until(isSaved(before))
    }
    before.store.undo(back)
    await until(isSaved(before))
    before.store.close()

    const { store, now, ...rest } = service.person({ history })
    expect([now().undo, now().redo]).toEqual(['Two.', 'Three.'])
    expect([store.undo(back), store.undo(back), store.undo(back), now().undo, now().redo]).toEqual(['done', 'done', 'nothing', null, 'One.'])
    await until(isSaved({ store, now, ...rest }))
    expect(flow(service)).toBe(textsOf(FILES).get(FLOW)!)
    expect([store.redo(again), store.redo(again), store.redo(again), now().redo]).toEqual(['done', 'done', 'done', null])
    // another project begins with nothing
    expect(new Service(FILES).person().now()).toMatchObject({ undo: null, redo: null })
  })
  test('a place that somebody else has changed since stays as it is, and the step before that can be taken back', async () => {
    const service = new Service(FILES)
    const olivia = service.person()
    olivia.store.do(title('done', 'First'), 'First.')
    olivia.store.do(title('look', 'Mine'), 'Mine.')
    await until(isSaved(olivia))
    const theirs = edit(service.newest.files, title('look', 'Theirs'))
    if (!theirs.ok) throw new Error()
    service.add(theirs.files)
    olivia.store.follow(service.newest)
    expect([olivia.store.undo(back), olivia.now().undo, olivia.now().redo]).toEqual(['changed_since', 'First.', null])
    expect(textsOf(olivia.store.files).get(FLOW)).toContain('title: Theirs')
    expect(olivia.store.undo(back)).toBe('done')
    await until(isSaved(olivia))
    expect(flow(service)).toContain('title: Theirs')
    expect(flow(service)).toContain('title: Done')
  })
})

describe('two people', () => {
  test('change different steps at the same time: both changes stay, and each has the other one', async () => {
    const service = new Service(FILES)
    const [olivia, eddie] = [service.person(), service.person()]
    olivia.store.do(title('look', 'Olivia'), 'Olivia.')
    eddie.store.do(title('done', 'Eddie'), 'Eddie.')
    await until(() => isSaved(olivia)() && isSaved(eddie)())
    olivia.store.follow(service.newest)
    eddie.store.follow(service.newest)
    for (const one of [olivia, eddie]) expect(textsOf(one.store.files).get(FLOW)).toBe(flow(service))
    expect([flow(service).includes('title: Olivia'), flow(service).includes('title: Eddie'), service.versions.length]).toEqual([true, true, 3])
  })
  test('change the same: nothing is saved before the person has decided, and then it goes on', async () => {
    const service = new Service(FILES)
    const [olivia, eddie] = [service.person(), service.person()]
    olivia.store.do(title('look', 'Olivia'), 'Olivia.')
    await until(isSaved(olivia))
    eddie.store.do(title('look', 'Eddie'), 'Eddie.')
    await until(() => eddie.now().code.toDecide.size === 1)
    expect([flow(service).includes('Olivia'), service.versions.length]).toEqual([true, 2])
    expect(eddie.told()).toBe(1)
    const { files, base } = eddie.now().code
    expect([textsOf(files).get(FLOW)!.includes('title: Eddie'), base.version]).toEqual([true, 2])
    // Theirs is taken: the text is what the version says
    eddie.store.decidePlace(FLOW, 0, true)
    await until(isSaved(eddie))
    expect([service.versions.length, textsOf(eddie.store.files).get(FLOW)]).toEqual([2, flow(service)])
  })
  test('change the same in two places: each one is decided by itself, and the own words stay where the person keeps them', async () => {
    const service = new Service(FILES)
    const [olivia, eddie] = [service.person(), service.person()]
    olivia.store.do([title('look', 'Olivia looks at it'), title('done', 'Olivia')], 'Olivia.')
    await until(isSaved(olivia))
    eddie.store.do([title('look', 'Eddie'), title('done', 'Eddie is done with it')], 'Eddie.')
    await until(() => eddie.now().code.toDecide.size === 1)
    const about = eddie.now().code.toDecide.get(FLOW)!
    expect(about.kind === 'places' && about.places.map(({ theirs }) => theirs.trim())).toEqual(['title: Olivia looks at it', 'title: Olivia'])
    eddie.store.decidePlace(FLOW, 0, true)
    expect([eddie.now().code.toDecide.size, service.versions.length]).toEqual([1, 2])
    eddie.store.decidePlace(FLOW, 5, true)
    eddie.store.decidePlace('agent-package.yaml', 0, true)
    expect(eddie.now().code.toDecide.size).toBe(1)
    eddie.store.decidePlace(FLOW, 0, false)
    await until(isSaved(eddie))
    expect(flow(service)).toBe(textsOf(FILES).get(FLOW)!.replace('title: Look\n', 'title: Olivia looks at it\n').replace('title: Done\n', 'title: Eddie is done with it\n'))
  })
  test('one of them deletes the file: it goes or stays as the other one decides', async () => {
    for (const takeTheirs of [true, false]) {
      const service = new Service(FILES)
      const [olivia, eddie] = [service.person(), service.person()]
      olivia.store.do({ do: 'removeThing', part: 'workflows', id: 'refund', anyway: true }, 'Olivia.')
      await until(isSaved(olivia))
      eddie.store.do(title('look', 'Eddie'), 'Eddie.')
      await until(() => eddie.now().code.toDecide.size === 1)
      eddie.store.decideFile(FLOW, takeTheirs)
      await until(isSaved(eddie))
      expect(service.versions.at(-1)!.get(FLOW)?.includes('title: Eddie')).toBe(takeTheirs ? undefined : true)
    }
  })
  test('the text after a decision, and where the other places stand in it then', () => {
    const places = [{ from: 2, to: 4, theirs: 'xyz' }, { from: 6, to: 8, theirs: '' }, { from: 9, to: 9, theirs: '!' }] as unknown as Undecided[]
    const first = withPlace('ab12cd34ef', places, 0, true)
    expect(first).toMatchObject({ text: 'abxyzcd34ef', places: [{ from: 7, to: 9 }, { from: 10, to: 10 }] })
    expect(withPlace(first.text, first.places, 0, true)).toMatchObject({ text: 'abxyzcdef', places: [{ from: 8, to: 8 }] })
    expect(withPlace('ab12cd34ef', places, 1, false)).toMatchObject({ text: 'ab12cd34ef', places: [{ from: 2, to: 4 }, { from: 9, to: 9 }] })
    expect(withPlace('ab12cd34ef', places, 2, true)).toMatchObject({ text: 'ab12cd34e!f', places: [{ from: 2, to: 4 }, { from: 6, to: 8 }] })
  })
})

test('while somebody writes a text that is saved when they leave it, the store says so', () => {
  const olivia = new Service(FILES).person()
  let times = 0
  olivia.store.subscribe(() => { times++ })
  olivia.store.writing(true)
  olivia.store.writing(true)
  expect([olivia.now().isWriting, times]).toEqual([true, 1])
  olivia.store.writing(false)
  expect([olivia.now().isWriting, times]).toEqual([false, 2])
})

describe('without a network', () => {
  test('the work goes on, and everything is saved when it is back, once', async () => {
    const service = new Service(FILES)
    service.answers = ['gone', 'gone', errorAnswer(503, 'unavailable'), 'gone', 'gone', 'gone']
    const olivia = service.person()
    const seen: boolean[] = []
    olivia.store.subscribe(() => seen.push(olivia.now().isWaiting))
    olivia.store.do(title('look', 'One'), 'One.')
    olivia.store.do(title('done', 'Two'), 'Two.')
    await until(isSaved(olivia))
    expect([service.versions.length, service.messages[1], seen.includes(true), olivia.now().isWaiting]).toEqual([2, 'One. Two.', true, false])
    expect(olivia.waits).toEqual([1_000, 2_000, 5_000, 10_000, 10_000, 10_000])
    expect(olivia.now().code.refused).toBeNull()
  })
  test('an answer that got lost makes no second version', async () => {
    const service = new Service(FILES)
    service.answers = ['lost']
    const olivia = service.person()
    olivia.store.do(title('look', 'One'), 'One.')
    await until(isSaved(olivia))
    expect([service.versions.length, service.requests.filter((one) => one.startsWith('POST')).length]).toEqual([2, 2])
  })
  /** Somebody whose first save arrives while its answer does not. `meanwhile` is what they do before the next try. */
  const afterLostAnswer = async (meanwhile: (olivia: ReturnType<Service['person']>, service: Service) => void) => {
    const service = new Service(FILES)
    service.answers = ['lost']
    const asked: number[] = []
    const olivia = service.person({ wait: (_ms, wake) => wake })
    olivia.store.subscribe(() => asked.push(olivia.now().code.toDecide.size))
    olivia.store.do(title('look', 'One'), 'One.')
    await until(() => olivia.now().isWaiting)
    meanwhile(olivia, service)
    olivia.store.save()
    await until(isSaved(olivia))
    return { service, olivia, asked: Math.max(...asked), look: () => textsOf(service.newest.files).get(FLOW)!.match(/title: (.+)\n    kind: read/)![1] }
  }
  test('what is written further after an answer that got lost is a version on top of it, and nobody is asked about their own words', async () => {
    const { service, olivia, asked, look } = await afterLostAnswer(({ store }) => {
      store.do(title('look', 'Two'), 'Two.')
      store.do(title('done', 'Three'), 'Three.')
    })
    expect([asked, service.messages, look()]).toEqual([0, ['', 'One.', 'Two. Three.'], 'Two'])
    expect([olivia.now().code.base.version, saveStateOf(olivia.now(), false)]).toEqual([3, 'saved'])
  })
  test('the same when the page has heard of that version meanwhile', async () => {
    const { service, olivia, asked, look } = await afterLostAnswer(({ store }, { newest }) => {
      store.follow(newest)
      store.do(title('look', 'Two'), 'Two.')
    })
    expect([asked, service.versions.length, look(), olivia.now().code.brought, olivia.now().code.newer]).toEqual([0, 3, 'Two', null, null])
  })
  test('what was taken back after an answer that got lost is taken back in the project too', async () => {
    const first = textsOf(FILES).get(FLOW)!
    const service = new Service(FILES)
    service.answers = ['lost']
    const olivia = service.person({ wait: (_ms, wake) => wake })
    olivia.store.do(title('look', 'One'), 'One.')
    await until(() => olivia.now().isWaiting)
    olivia.store.undo((words) => `Back: ${words}`)
    // Nobody may read "Saved" here, and the version that the lost save has made does not come back onto the page
    expect([olivia.now().code.changes.size, saveStateOf(olivia.now(), false)]).not.toEqual([0, 'saved'])
    olivia.store.follow(service.newest)
    await until(isSaved(olivia))
    expect(textsOf(olivia.now().code.files).get(FLOW)).toBe(first)
    expect([textsOf(service.newest.files).get(FLOW), service.messages]).toEqual([first, ['', 'One.', 'Back: One.']])
  })
  test('somebody else saves meanwhile too: what goes together is joined, and only their words are asked about', async () => {
    const { service, asked, look } = await afterLostAnswer(({ store }, own) => {
      own.add(withTitle(own.newest.files, 'done', 'Theirs'))
      store.do(title('look', 'Two'), 'Two.')
    })
    expect([asked, look(), textsOf(service.newest.files).get(FLOW)]).toEqual([0, 'Two', expect.stringContaining('title: Theirs')])

    const both = new Service(FILES)
    both.answers = ['lost']
    const olivia = both.person({ wait: (_ms, wake) => wake })
    olivia.store.do(title('look', 'One'), 'One.')
    await until(() => olivia.now().isWaiting)
    both.add(withTitle(both.newest.files, 'look', 'Theirs'))
    olivia.store.do(title('look', 'Two'), 'Two.')
    await until(() => olivia.now().code.toDecide.size > 0)
    expect(JSON.stringify([...olivia.now().code.toDecide.values()])).toContain('Theirs')
    expect(JSON.stringify([...olivia.now().code.toDecide.values()])).not.toContain('title: One')
  })
  test('the page is opened again after an answer that got lost: what was written further goes on, and nobody is asked', async () => {
    const service = new Service(FILES)
    service.answers = ['lost', 'gone', 'gone']
    const keeper = new Keeper()
    const olivia = service.person({ keeper, wait: (_ms, wake) => wake })
    const old = service.newest
    olivia.store.do(title('look', 'One'), 'One.')
    await until(() => olivia.now().isWaiting)
    olivia.store.do(title('look', 'Two'), 'Two.')
    await until(() => service.answers.length === 1)
    olivia.store.close()
    await until(() => keeper.held.size === 0)
    expect([service.versions.length, old.version]).toEqual([2, 1])
    service.answers = []
    const later = service.person({ keeper })
    await until(() => later.now().code.kept.length === 1)
    await later.store.goOnWith(later.now().code.kept[0]!)
    await until(isSaved(later))
    expect([later.now().code.toDecide.size, service.versions.length, textsOf(service.newest.files).get(FLOW)]).toEqual([0, 3, expect.stringContaining('title: Two')])
  })
  test('it is tried at once when the person wants it, or when there is a network again', async () => {
    const service = new Service(FILES)
    service.answers = ['gone']
    const code = service.person({ wait: (_ms, wake) => wake })
    code.store.do(title('look', 'One'), 'One.')
    await until(() => code.now().isWaiting)
    expect(service.versions.length).toBe(1)
    code.store.save()
    await until(isSaved(code))
    expect([service.versions.length, code.now().isWaiting]).toEqual([2, false])
  })
  test('what is not saved when the page goes stays in this browser, and is offered again', async () => {
    const service = new Service(FILES)
    service.answers = ['gone', 'gone', 'gone']
    const keeper = new Keeper()
    const olivia = service.person({ keeper, wait: (_ms, wake) => wake })
    olivia.store.do(title('look', 'One'), 'One.')
    await until(() => olivia.now().isWaiting)
    olivia.store.close()
    await until(() => keeper.held.size === 0)
    const later = service.person({ keeper })
    await until(() => later.now().code.kept.length === 1)
    expect(later.now().code.kept[0]!.changes).toEqual([[FLOW, expect.stringContaining('title: One')]])
  })
  test('a save that is on its way when the page goes comes to its end, and nothing is offered', async () => {
    const service = new Service(FILES)
    const olivia = service.person()
    olivia.store.do(title('look', 'One'), 'One.')
    olivia.store.close()
    await until(() => service.versions.length === 2 && olivia.keeper.held.size === 0)
    expect(olivia.keeper.drafts.size).toBe(0)
  })
})

describe('what a person has to know', () => {
  test('a refusal ends the tries, is told, and the next change tries again', async () => {
    const service = new Service(FILES)
    service.answers = [errorAnswer(403, 'forbidden')]
    const olivia = service.person()
    olivia.store.do(title('look', 'One'), 'One.')
    await until(() => olivia.now().code.refused !== null)
    expect([service.requests.length, olivia.told(), olivia.waits]).toEqual([1, 1, []])
    olivia.store.do(title('look', 'Two'), 'Two.')
    await until(isSaved(olivia))
    expect(service.messages[1]).toBe('One. Two.')
  })
  test('a change that comes while a save is being refused is tried by itself', async () => {
    const service = new Service(FILES)
    service.answers = [errorAnswer(403, 'forbidden')]
    const olivia = service.person()
    olivia.store.do(title('look', 'One'), 'One.')
    olivia.store.do(title('look', 'Two'), 'Two.')
    await until(isSaved(olivia))
    expect([service.requests.length, flow(service).includes('title: Two')]).toEqual([2, true])
  })
  test('a key or a password is not saved before the person says so, and is not asked about twice', async () => {
    const service = new Service(FILES)
    const olivia = service.person({ secretsIn: async ({ files }) => textsOf(files).get(FLOW)!.split('\n').flatMap((line, index) => (line.includes('sk-') ? [{ file: FLOW, line: index + 1 }] : [])) })
    olivia.store.do(title('look', 'sk-12345'), 'One.')
    await until(() => olivia.now().secrets.length > 0)
    olivia.store.do(title('done', 'Two'), 'Two.')
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect([service.versions.length, olivia.now().secrets]).toEqual([1, [{ file: FLOW, line: 6 }]])
    olivia.store.allowSecrets()
    await until(isSaved(olivia))
    olivia.store.do(title('done', 'Three'), 'Three.')
    await until(isSaved(olivia))
    expect(service.versions.length).toBe(3)
    olivia.store.do(title('look', 'sk-67890'), 'Four.')
    await until(() => olivia.now().secrets.length > 0)
    // Taken out again: nothing has to be asked any more
    olivia.store.leaveSecrets()
    olivia.store.do(title('look', 'Look'), 'Five.')
    await until(isSaved(olivia))
    expect(service.versions.some((files) => files.get(FLOW)!.includes('sk-67890'))).toBe(false)
  })
  test('the words of a version have room, and no line breaks or signs that turn the writing around', () => {
    expect(messageOf(['One.', 'Two.', 'One.'])).toBe('One. Two.')
    expect(messageOf(['Changed "a\n\u202Eb".'])).toBe('Changed "a b".')
    expect(messageOf(['x'.repeat(600)])).toHaveLength(500)
    expect(messageOf(['One.', 'x'.repeat(498), 'Two.'])).toBe('One.')
  })
})
