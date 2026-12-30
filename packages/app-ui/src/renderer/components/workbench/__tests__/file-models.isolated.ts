import { describe, expect, it, mock } from 'bun:test'
import type { WorkbenchTextFile } from '@nexgile/shared/protocol'

/** As much of Monaco's text model as the store uses. */
function textModel(text: string) {
  let value = text
  let version = 1
  let disposed = false
  return {
    getValue: () => value,
    setText: (next: string) => { value = next; version++ },
    pushEditOperations: (_before: unknown, edits: Array<{ text: string }>) => { value = edits[0]!.text; version++ },
    getFullModelRange: () => null,
    getAlternativeVersionId: () => version,
    setEOL: () => {},
    onDidChangeContent: () => ({ dispose: () => {} }),
    isDisposed: () => disposed,
    dispose: () => { disposed = true },
  }
}
mock.module('../monaco', () => ({
  languageForPath: () => 'plaintext',
  monaco: { editor: { createModel: textModel, EndOfLineSequence: { LF: 0 } }, Uri: { file: (path: string) => path } },
}))
mock.module('../language-client', () => ({ reportSavedFiles: () => {}, trackModel: () => {}, untrackModel: () => {} }))
;(globalThis as { window?: unknown }).window = { electronAPI: {} }

const { FileModelStore } = await import('../file-models')

const PATH = '/work/s6a_proxy.proto'

function setup() {
  let disk: WorkbenchTextFile | Error = { content: 'one', mtimeMs: 1, eol: 'LF' } as WorkbenchTextFile
  const store = new FileModelStore(
    async () => { if (disk instanceof Error) throw disk; return disk },
    async () => ({ ok: true, mtimeMs: 9, size: 3 }),
  )
  return { store, set: (next: WorkbenchTextFile | Error) => { disk = next }, file: (content: string, mtimeMs: number) => ({ content, mtimeMs, eol: 'LF' }) as WorkbenchTextFile }
}

describe('open files that nobody watched: a lost connection (#1123), a closed editor (#1110)', () => {
  it('a file that could not be read is read when the connection is back', async () => {
    const { store, set, file } = setup()
    set(new Error('Not connected (channel: workbench:readTextFile)'))
    await store.open(PATH)
    expect(store.get(PATH)!.status).toBe('error')
    set(file('one', 1))
    await store.readChangedFiles()
    expect(store.get(PATH)).toMatchObject({ status: 'ready', error: undefined })
    expect(store.get(PATH)!.model!.getValue()).toBe('one')
  })

  it('a change on disk that cannot be read for want of a connection leaves the text, and is read after', async () => {
    const { store, set, file } = setup()
    await store.open(PATH)
    set(new Error('Connection lost'))
    await store.handleDiskChanges([PATH])
    expect(store.get(PATH)!.status).toBe('ready')
    expect(store.get(PATH)!.model!.getValue()).toBe('one')
    set(file('two', 2))
    await store.readChangedFiles()
    expect(store.get(PATH)!.model!.getValue()).toBe('two')
  })

  it('a file that is gone says so', async () => {
    const { store, set } = setup()
    await store.open(PATH)
    set(new Error("ENOENT: no such file or directory, stat '/work/s6a_proxy.proto'"))
    await store.handleDiskChanges([PATH])
    expect(store.get(PATH)!.status).toBe('error')
  })

  it('a file that went away in the meantime says so', async () => {
    const { store, set } = setup()
    await store.open(PATH)
    set(new Error("ENOENT: no such file or directory, stat '/work/s6a_proxy.proto'"))
    await store.readChangedFiles()
    expect(store.get(PATH)!.status).toBe('error')
  })

  it('unsaved edits stay, and the change on disk is said, also when the file went away', async () => {
    for (const change of [{ content: 'two', mtimeMs: 2, eol: 'LF' } as WorkbenchTextFile, new Error('ENOENT: no such file or directory')]) {
      const { store, set } = setup()
      await store.open(PATH)
      ;(store.get(PATH)!.model as unknown as ReturnType<typeof textModel>).setText('mine')
      await store.readChangedFiles()
      expect(store.get(PATH)!.changedOnDisk).toBe(false)
      set(change)
      await store.readChangedFiles()
      expect(store.get(PATH)).toMatchObject({ status: 'ready', changedOnDisk: true })
      expect(store.get(PATH)!.model!.getValue()).toBe('mine')
    }
  })
})

describe('files that the watcher says have changed', () => {
  const typed = (store: InstanceType<typeof FileModelStore>, text: string) => (store.get(PATH)!.model as unknown as ReturnType<typeof textModel>).setText(text)

  it("the editor's own save is no change on disk: who goes on typing is not told of one", async () => {
    const { store, set, file } = setup()
    await store.open(PATH)
    typed(store, 'mine')
    expect(await store.save(PATH)).toEqual({ status: 'saved' })
    set(file('mine', 9))
    typed(store, 'mine and more')
    await store.handleDiskChanges([PATH])
    expect(store.get(PATH)!.changedOnDisk).toBe(false)
    expect(store.get(PATH)!.model!.getValue()).toBe('mine and more')
    // The agent writes it after the save: that one is said
    set(file("the agent's", 10))
    await store.handleDiskChanges([PATH])
    expect(store.get(PATH)!.changedOnDisk).toBe(true)
    expect(store.get(PATH)!.model!.getValue()).toBe('mine and more')
  })

  it('what is typed while the changed file is being read is not overwritten', async () => {
    const { store, set, file } = setup()
    await store.open(PATH)
    set(file('two', 2))
    const reading = store.handleDiskChanges([PATH])
    typed(store, 'one, and mine')
    await reading
    expect(store.get(PATH)!.model!.getValue()).toBe('one, and mine')
    expect(store.get(PATH)!.changedOnDisk).toBe(true)
    expect(store.isDirty(PATH)).toBe(true)
  })

  it('a clean file takes the change over, also one within the same tick of the clock, and one that comes after a failed read', async () => {
    const { store, set, file } = setup()
    await store.open(PATH)
    set(file('two', 1))
    await store.handleDiskChanges([PATH])
    expect(store.get(PATH)!.model!.getValue()).toBe('two')
    set(new Error('ENOENT: no such file or directory'))
    await store.handleDiskChanges([PATH])
    expect(store.get(PATH)!.status).toBe('error')
    set(file('three', 3))
    await store.handleDiskChanges([PATH])
    expect(store.get(PATH)).toMatchObject({ status: 'ready', changedOnDisk: false })
    expect(store.get(PATH)!.model!.getValue()).toBe('three')
    expect(store.isDirty(PATH)).toBe(false)
  })
})
