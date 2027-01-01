/** Folders of this computer for the cloud (CLI-7), as the program shows them outside of its windows: the bar of the system, the dot, a message, the lid. */
import { describe, expect, it } from 'bun:test'
import { type FolderQuestion, type LocalFoldersState, NO_LOCAL_FOLDERS } from '@nexgile/shared/local-folders'
import { FoldersForTheCloud } from '../local-folders'
import { drawDot, withDot } from '../tray-dot'
import { buildTrayMenuTemplate, TRAY_MENU_IDS, type TrayLocalFolders } from '../tray-menu'


const words = (key: string, values: Record<string, unknown> = {}) => {
  const { interpolation: _, ...rest } = values
  return Object.keys(rest).length > 0 ? `${key}(${Object.values(rest).join(', ')})` : key
}

function program({ isInFront = false } = {}) {
  const did: string[] = []
  const messages: Array<{ title: string; body: string; click(): void }> = []
  const front = { is: isInFront }
  const made = new FoldersForTheCloud({
    refreshTray: () => did.push('tray'),
    isInFront: () => front.is,
    show: () => did.push('window'),
    notify: (title, body, click) => {
      messages.push({ title, body, click })
      return { close: () => did.push(`closed ${title}`) }
    },
    translate: words,
    log: { warn: (...said) => did.push(`warn ${said.join(' ')}`) },
  })
  return { made, did, messages, front }
}

const share = { id: 's1', address: 'https://cloud.test', organisation: { id: 'o1', name: 'Acme' }, folders: [], mayRun: true, asksBeforeWrite: false, until: new Date(Date.now() + 3_600_000).toISOString(), line: 'open' as const, running: 0 }
const state = (more: Partial<LocalFoldersState> = {}): LocalFoldersState => ({ ...NO_LOCAL_FOLDERS, isOffered: true, share, ...more })
const question = (id: string, kind: 'run' | 'write' = 'run'): FolderQuestion => ({ id, kind, about: 'npm test', folder: '/w', chat: 'Numbers & more', workspace: 'Shop', until: Date.now() + 60_000, isSandboxed: true, isNew: false })

describe('the message about a question', () => {
  it('comes once for each question, and goes when it is answered', () => {
    const { made, did, messages } = program()
    made.changed(state({ questions: [question('q1')] }))
    made.changed(state({ questions: [question('q1'), question('q2', 'write')] }))
    expect(messages.map(({ title }) => title)).toEqual(['chat.localFolders.notify.run', 'chat.localFolders.notify.write'])
    expect(messages[0]!.body).toContain('Numbers & more')
    messages[0]!.click()
    expect(did).toContain('window')
    made.changed(state({ questions: [question('q2', 'write')] }))
    expect(did).toContain('closed chat.localFolders.notify.run')
    expect(did).not.toContain('closed chat.localFolders.notify.write')
  })
  it('says neither the command nor the path: a message can stand on a locked screen', () => {
    const { made, messages } = program()
    made.changed(state({ questions: [question('q1')] }))
    expect(JSON.stringify(messages)).not.toContain('npm test')
  })
  it('does not come while a window is in front, which shows the question', () => {
    const { made, messages, front } = program({ isInFront: true })
    made.changed(state({ questions: [question('q1')] }))
    front.is = false
    made.changed(state({ questions: [question('q1')] }))
    expect(messages).toEqual([])
  })
})

describe('the bar of the system', () => {
  const build = (localFolders: TrayLocalFolders | null, did: string[] = []) => buildTrayMenuTemplate(
    { runningSessions: 0, scheduledCount: 0, nextRunAt: null, schedulesPaused: false, localFolders },
    { openWindow: () => did.push('open'), newSession() {}, setSchedulesPaused() {}, quit() {}, stopLocalFolders: () => did.push('stop') },
    words,
    () => '10:00',
  )
  it('says nothing while nothing is shared', () => {
    const { made } = program()
    made.changed({ ...NO_LOCAL_FOLDERS, isOffered: true })
    expect(made.inTheBar()).toBeNull()
    expect(build(null)[0]!.id).toBe(TRAY_MENU_IDS.openWindow)
  })
  it('says until when, what was last done, that a question waits, and stops with one click', () => {
    const { made } = program()
    made.changed(state({ calls: [{ id: 'c1', at: Date.now(), kind: 'read', about: 'Reports/R&D.xlsx', chat: 'Numbers', workspace: 'Shop', state: 'done' }], questions: [question('q1')] }))
    const did: string[] = []
    const menu = build(made.inTheBar(), did)
    expect(menu.slice(0, 4).map(({ id }) => id)).toEqual([TRAY_MENU_IDS.localFolders, TRAY_MENU_IDS.localFoldersLast, TRAY_MENU_IDS.localFoldersQuestion, TRAY_MENU_IDS.stopLocalFolders])
    expect(menu[0]!.label).toContain('chat.localFolders.until.')
    // `&` alone would be the sign of a key in a menu
    expect(menu[1]!.label).toContain('R&&D.xlsx')
    ;(menu[2]!.click as () => void)()
    ;(menu[3]!.click as () => void)()
    expect(did).toEqual(['open', 'stop'])
  })
  it('a long command does not make a menu as wide as the screen', () => {
    const { made } = program()
    made.changed(state({ calls: [{ id: 'c1', at: Date.now(), kind: 'run', about: 'x'.repeat(5_000), chat: 'Numbers', workspace: 'Shop', state: 'done' }] }))
    expect(build(made.inTheBar()).find(({ id }) => id === TRAY_MENU_IDS.localFoldersLast)!.label!.length).toBeLessThanOrEqual(80)
  })
  it('says when the cloud cannot reach this computer', () => {
    const { made } = program()
    made.changed(state({ share: { ...share, line: 'waits' } }))
    expect(build(made.inTheBar())[0]!.label).toBe('tray.localFoldersWaits')
  })
  it('is built again only when it says something else', () => {
    const { made, did } = program()
    made.changed(state())
    made.changed(state())
    made.changed(state({ share: { ...share, running: 1 } }))
    expect(did).toEqual(['tray'])
    made.changed({ ...NO_LOCAL_FOLDERS, isOffered: true })
    expect(did).toEqual(['tray', 'tray'])
  })
})

describe('the lid, Stop and the end of the app', () => {
  it('goes to the folders, and does nothing before they are there', async () => {
    const { made, did } = program()
    const heard = new Map<string, () => void>()
    made.watchPower({ on: (event, listener) => heard.set(event, listener) })
    heard.get('suspend')!()
    made.stop()
    await made.close()
    made.made({ stop: async () => { did.push('stop') }, sleeps: () => did.push('sleeps'), wakes: () => did.push('wakes'), close: async () => { did.push('close') } })
    heard.get('suspend')!()
    heard.get('resume')!()
    made.stop()
    await made.close()
    expect(did).toEqual(['sleeps', 'wakes', 'stop', 'close'])
  })
  it('a Stop that fails is written down and breaks nothing', async () => {
    const { made, did } = program()
    made.made({ stop: async () => { throw new Error('no disk') }, sleeps() {}, wakes() {}, close: async () => { throw new Error('no disk') } })
    made.stop()
    await made.close()
    expect(did.filter((one) => one.includes('no disk'))).toHaveLength(2)
  })
})

describe('the dot', () => {
  const at = (drawn: Uint8Array, width: number, x: number, y: number) => [...drawn.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)]
  it('is drawn at the lower right, with a gap, and leaves the rest and the picture that came in as they are', () => {
    for (const size of [16, 22, 32, 44]) {
      const icon = new Uint8Array(size * size * 4).fill(200)
      const drawn = drawDot(icon, size, size, [1, 2, 3])
      const middle = Math.floor(size - size * 0.24)
      expect(at(drawn, size, middle, middle)).toEqual([1, 2, 3, 255])
      expect(at(drawn, size, 0, 0)).toEqual([200, 200, 200, 200])
      expect(at(drawn, size, size - 1, 0)).toEqual([200, 200, 200, 200])
      // between the dot and the icon there is a ring with nothing in it
      expect(Math.min(...Array.from({ length: size }, (_, x) => at(drawn, size, x, middle)[3]!))).toBeLessThan(60)
      expect(icon.every((one) => one === 200)).toBe(true)
    }
  })
  it('comes in every size of the icon, and as a stencil on macOS', () => {
    const sizes: number[] = []
    let isTemplate = false
    const icon = { getScaleFactors: () => [1, 2], getSize: () => ({ width: 16, height: 16 }), toBitmap: ({ scaleFactor = 1 } = {}) => Buffer.alloc((16 * scaleFactor) ** 2 * 4) }
    const made = { addRepresentation: ({ width, buffer }: { width: number; buffer: Buffer }) => { sizes.push(width, buffer.length) }, setTemplateImage: (is: boolean) => { isTemplate = is } }
    expect(withDot(icon as unknown as Parameters<typeof withDot>[0], made as unknown as Parameters<typeof withDot>[1], true)).toBe(made as never)
    expect(sizes).toEqual([16, 16 * 16 * 4, 32, 32 * 32 * 4])
    expect(isTemplate).toBe(true)
  })
})
