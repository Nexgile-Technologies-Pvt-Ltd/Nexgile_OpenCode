/** The texts of a person's editor around the calls of an agent (CLI-3): nothing typed is lost, nothing old is read, and nothing of the agent is undone. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EditorFiles, readAnswer } from '../files.ts'
import { aged, MadeUpEditor } from './made-up-editor.ts'

let root = ''
let editor: MadeUpEditor
let files: EditorFiles
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'editor-files-'))
  editor = new MadeUpEditor()
  files = new EditorFiles(editor)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))
const at = (name: string) => join(root, name)
const disk = (name: string) => readFileSync(at(name), 'utf8')
/** A tool of the agent that changes a file, as the engine runs one. */
async function change(name: string, text: (now: string) => string, call = 'call', meanwhile = () => {}) {
  const before = await files.beforeChange(call, at(name))
  if (before.refusal !== undefined) return before
  writeFileSync(at(name), text(disk(name)))
  meanwhile()
  await files.afterChange(call, at(name))
  return before
}

describe('a file with text that is not saved', () => {
  it('is known to the agent as the person sees it, and is saved before it is changed', async () => {
    aged(at('a.ts'), 'one\ntwo\n')
    editor.type(at('a.ts'), 'one\ntwo and a half\n')
    expect(await files.look(at('a.ts'))).toEqual({ kind: 'unsaved', text: 'one\ntwo and a half\n' })
    expect(disk('a.ts')).toBe('one\ntwo\n')

    expect(await change('a.ts', now => now.replace('one', 'ONE'))).toEqual({ isSaved: true })
    expect(disk('a.ts')).toBe('ONE\ntwo and a half\n')
    expect(await editor.read(at('a.ts'))).toBe('ONE\ntwo and a half\n')
    expect(await files.look(at('a.ts'))).toEqual({ kind: 'same' })
  })

  it('is never written over: what was typed while the tool ran stays in the editor', async () => {
    aged(at('a.ts'), 'one\n')
    editor.type(at('a.ts'), 'one, typed\n')
    await change('a.ts', () => 'changed by the agent\n', 'call', () => editor.type(at('a.ts'), 'one, typed, and more\n'))
    expect(await editor.read(at('a.ts'))).toBe('one, typed, and more\n')
    expect(disk('a.ts')).toBe('changed by the agent\n')
    expect(editor.calls).toEqual(['write a.ts'])
  })

  it('refuses the change where the editor does not save it, in words that say why', async () => {
    aged(at('a.ts'), 'one\n')
    editor.type(at('a.ts'), 'typed\n')
    editor.refuses = 'the disk is full'
    expect(await change('a.ts', () => 'agent\n')).toMatchObject({ isSaved: false, refusal: expect.stringContaining('the disk is full') })
    expect(disk('a.ts')).toBe('one\n')

    editor.refuses = null
    editor.write = undefined
    expect(files.canWrite).toBe(false)
    expect((await change('a.ts', () => 'agent\n')).refusal).toContain('Ask the person to save it')
    expect(disk('a.ts')).toBe('one\n')
    // Once it is saved, the same call goes through without an editor that writes
    aged(at('a.ts'), 'typed\n')
    expect(await change('a.ts', now => `${now}agent\n`)).toEqual({ isSaved: false })
    expect(disk('a.ts')).toBe('typed\nagent\n')
  })

  it('is saved as the editor does it: with its formatter, and the agent works on that', async () => {
    aged(at('a.ts'), 'a=1\n')
    editor.format = text => text.replaceAll(/ *= */g, ' = ')
    editor.type(at('a.ts'), 'a=2\n')
    await change('a.ts', now => `${now}b=3\n`)
    expect(disk('a.ts')).toBe('a = 2\nb=3\n')
    expect(await files.look(at('a.ts'))).toEqual({ kind: 'same' })
  })

  it('tells the two kinds of a change apart: saved and typed on is the person\'s, a command of the agent is not', async () => {
    aged(at('a.ts'), 'one\n')
    editor.type(at('a.ts'), 'one\n')
    expect(await files.look(at('a.ts'))).toEqual({ kind: 'same' })
    // The person saves and types on, while a command of the agent ran long before
    files.callBegins('old')
    files.callEnds('old')
    await Bun.sleep(40)
    writeFileSync(at('a.ts'), 'one, saved\n')
    editor.type(at('a.ts'), 'one, saved, and typed on\n')
    expect(await files.look(at('a.ts'))).toEqual({ kind: 'unsaved', text: 'one, saved, and typed on\n' })

    // A command of the agent writes the file in which something is not saved
    files.callBegins('now')
    writeFileSync(at('a.ts'), 'written by a command\n')
    files.callEnds('now')
    expect(await files.look(at('a.ts'))).toEqual({ kind: 'both', text: 'one, saved, and typed on\n' })
    expect(await files.save(at('a.ts'))).toBe('both')
    await change('a.ts', now => `${now}and by a tool\n`)
    expect(disk('a.ts')).toBe('written by a command\nand by a tool\n')
    expect(await editor.read(at('a.ts'))).toBe('one, saved, and typed on\n')
    expect(editor.calls).toEqual([])
  }, 10_000)
})

describe('an editor that writes the file and leaves its window as it was', () => {
  const typed = 'one, typed\ntwo\n'
  beforeEach(() => {
    aged(at('a.ts'), 'one\ntwo\n')
    editor.writesPastWindow = true
    editor.type(at('a.ts'), typed)
  })

  it('takes nothing of the agent back: what the person typed is saved once, and then the disk counts', async () => {
    expect(await change('a.ts', now => now.replace('two', 'TWO'), 'first')).toEqual({ isSaved: true })
    expect(disk('a.ts')).toBe('one, typed\nTWO\n')
    expect(await editor.read(at('a.ts'))).toBe(typed)
    // Later than the clock of any call
    await Bun.sleep(60)
    expect(await files.look(at('a.ts'))).toEqual({ kind: 'same' })
    expect(await change('a.ts', now => `${now}three\n`, 'second')).toEqual({ isSaved: false })
    expect(disk('a.ts')).toBe('one, typed\nTWO\nthree\n')
    expect(await files.save(at('a.ts'))).toBe('nothing')
    // Written once for the person, and once for each change: no look writes the file again
    expect(editor.calls).toHaveLength(3)
  })

  it('does the same where the editor makes the change itself', async () => {
    const own = async (call: string, text: (now: string) => string) => {
      await files.beforeChange(call, at('a.ts'))
      if (!await files.write(call, at('a.ts'), text(disk('a.ts')))) writeFileSync(at('a.ts'), text(disk('a.ts')))
      await files.afterChange(call, at('a.ts'))
      await Bun.sleep(60)
    }
    await own('first', now => now.replace('two', 'TWO'))
    await own('second', now => `${now}three\n`)
    await own('third', now => `${now}four\n`)
    expect(disk('a.ts')).toBe('one, typed\nTWO\nthree\nfour\n')
    expect(await files.look(at('a.ts'))).toEqual({ kind: 'same' })
  })

  it('leaves both texts as they are once the person types on in the older one, and says so', async () => {
    await change('a.ts', now => now.replace('two', 'TWO'), 'first')
    editor.type(at('a.ts'), `${typed}typed on\n`)
    await Bun.sleep(60)
    expect(await files.look(at('a.ts'))).toEqual({ kind: 'both', text: `${typed}typed on\n` })
    await change('a.ts', now => `${now}three\n`, 'second')
    expect(disk('a.ts')).toBe('one, typed\nTWO\nthree\n')
    expect(await editor.read(at('a.ts'))).toBe(`${typed}typed on\n`)
    // The person takes the file over, and types again
    editor.writesPastWindow = false
    editor.type(at('a.ts'), disk('a.ts'))
    expect(await files.look(at('a.ts'))).toEqual({ kind: 'same' })
    editor.type(at('a.ts'), 'all new\n')
    expect(await files.look(at('a.ts'))).toEqual({ kind: 'unsaved', text: 'all new\n' })
  }, 10_000)
})

describe('a file that is the same in both', () => {
  it('keeps what somebody else wrote where nobody typed, also when the editor never looks at the disk', async () => {
    aged(at('a.ts'), 'one\n')
    editor.isWatching = false
    editor.type(at('a.ts'))
    await files.look(at('a.ts'))
    aged(at('a.ts'), 'pulled\n')
    expect(await change('a.ts', now => `${now}and the agent\n`)).toEqual({ isSaved: false })
    expect(disk('a.ts')).toBe('pulled\nand the agent\n')
    expect(await editor.read(at('a.ts'))).toBe('pulled\nand the agent\n')
  })

  it('shows each change of the agent in the editor, also where the editor does not watch the disk', async () => {
    aged(at('a.ts'), 'one\n')
    editor.isWatching = false
    editor.type(at('a.ts'))
    await change('a.ts', () => 'two\n')
    expect(await editor.read(at('a.ts'))).toBe('two\n')

    files.callBegins('sed')
    writeFileSync(at('a.ts'), 'three\n')
    files.callEnds('sed')
    expect(await files.look(at('a.ts'))).toEqual({ kind: 'same' })
    expect(await editor.read(at('a.ts'))).toBe('three\n')
  })

  it('takes an old text of the editor for no text of the person, as long as a command works', async () => {
    aged(at('a.ts'), 'one\n')
    editor.isWatching = false
    editor.type(at('a.ts'))
    await files.look(at('a.ts'))
    files.callBegins('dev server', true)
    files.callEnds('dev server')
    writeFileSync(at('a.ts'), 'built\n')
    expect(await files.beforeChange('call', at('a.ts'))).toEqual({ isSaved: false })
    expect(disk('a.ts')).toBe('built\n')
  })

  it('waits for an editor that sees a change of somebody else a little later', async () => {
    aged(at('a.ts'), 'one\n')
    editor.isWatching = false
    editor.type(at('a.ts'))
    writeFileSync(at('a.ts'), 'pulled\n')
    const look = files.look(at('a.ts'))
    await Bun.sleep(250)
    editor.type(at('a.ts'), 'pulled\n')
    expect(await look).toEqual({ kind: 'same' })
  })

  it('does not mind line ends and a byte order mark', async () => {
    aged(at('a.ts'), '\uFEFFone\r\ntwo\r\n')
    editor.type(at('a.ts'), 'one\ntwo\n')
    expect(await files.look(at('a.ts'))).toEqual({ kind: 'same' })
    expect(await files.beforeChange('call', at('a.ts'))).toEqual({ isSaved: false })
    expect(editor.calls).toEqual([])
  })

  it('shows a file once when several calls change it at the same time', async () => {
    aged(at('a.ts'), '')
    editor.type(at('a.ts'), 'typed\n')
    const before = await Promise.all(['a', 'b', 'c'].map(call => files.beforeChange(call, at('a.ts'))))
    expect(before.map(one => one.isSaved)).toEqual([true, false, false])
    for (const call of ['a', 'b', 'c']) {
      writeFileSync(at('a.ts'), `${disk('a.ts')}${call}\n`)
      await files.afterChange(call, at('a.ts'))
    }
    expect(editor.calls).toEqual(['write a.ts'])
    expect(await editor.read(at('a.ts'))).toBe('typed\na\nb\nc\n')
  })
})

describe('a file in another form than UTF-8', () => {
  const latin = (text: string) => Buffer.from(text, 'latin1')

  it('is read as the person sees it, and never written by the editor, which would put it into UTF-8', async () => {
    writeFileSync(at('a.txt'), latin('Gr\xfc\xdfe aus K\xf6ln\n'.repeat(20)))
    editor.type(at('a.txt'), 'Grüße aus Köln\n'.repeat(20))
    expect(await files.look(at('a.txt'))).toEqual({ kind: 'same' })
    editor.type(at('a.txt'), 'Grüße aus Bonn\n')
    expect(await files.look(at('a.txt'))).toEqual({ kind: 'unsaved', text: 'Grüße aus Bonn\n' })
    expect(await files.beforeChange('call', at('a.txt'))).toMatchObject({ isSaved: false, refusal: expect.stringContaining('Ask the person to save it') })

    editor.type(at('a.txt'), 'Grüße aus Köln\n'.repeat(20))
    await files.beforeChange('call', at('a.txt'))
    const changed = latin('Gr\xfc\xdfe aus Ulm\n'.repeat(20))
    writeFileSync(at('a.txt'), changed)
    await files.afterChange('call', at('a.txt'))
    expect(readFileSync(at('a.txt')).equals(changed)).toBe(true)
    expect(editor.calls).toEqual([])
  })
})

describe('what is no matter of the editor', () => {
  it('a file that is not there, too large, no text, or not open', async () => {
    editor.open.set(at('gone.ts'), 'x')
    writeFileSync(at('large.ts'), 'x'.repeat(5 * 1024 * 1024 + 1))
    editor.open.set(at('large.ts'), 'x')
    writeFileSync(at('a.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1]))
    editor.open.set(at('a.png'), 'x')
    writeFileSync(at('closed.ts'), 'x')
    for (const name of ['gone.ts', 'large.ts', 'a.png', 'closed.ts']) {
      expect(await files.look(at(name))).toEqual({ kind: 'none' })
      expect(await files.beforeChange(name, at(name))).toEqual({ isSaved: false })
    }
    expect(editor.calls).toEqual([])
  })

  it('an editor that fails or is gone: the disk is all there is', async () => {
    aged(at('a.ts'), 'one\n')
    editor.read = async () => { throw new Error('gone') }
    expect(await change('a.ts', () => 'two\n')).toEqual({ isSaved: false })
    expect(disk('a.ts')).toBe('two\n')
  })

  it('a new file of the agent is given to the editor', async () => {
    await files.beforeChange('call', at('new.ts'))
    writeFileSync(at('new.ts'), 'new\n')
    await files.afterChange('call', at('new.ts'))
    expect(editor.open.get(at('new.ts'))).toBe('new\n')
  })

  it('calls of a turn that was stopped hold nothing back in the next one', async () => {
    aged(at('a.ts'), 'one\n')
    editor.isWatching = false
    editor.type(at('a.ts'))
    await files.beforeChange('stopped', at('a.ts'))
    files.forgetCalls()
    await change('a.ts', () => 'two\n', 'next')
    expect(await editor.read(at('a.ts'))).toBe('two\n')
  })
})

describe('the answer of a tool that reads', () => {
  const response = { type: 'text', file: { filePath: '/w/a.ts', content: 'old', numLines: 1, startLine: 1, totalLines: 1 } }

  it('holds the lines that were asked for', () => {
    const text = Array.from({ length: 3_000 }, (_, i) => `line ${i + 1}`).join('\n')
    const file = (input: Record<string, unknown>) => (readAnswer(response, input, text) as typeof response).file
    expect(file({})).toMatchObject({ filePath: '/w/a.ts', startLine: 1, numLines: 2_000, totalLines: 3_000 })
    expect(file({ offset: 10, limit: 2 })).toEqual({ filePath: '/w/a.ts', content: 'line 10\nline 11', startLine: 10, numLines: 2, totalLines: 3_000 })
    expect(file({ offset: 2_999, limit: 50 })).toMatchObject({ content: 'line 2999\nline 3000', numLines: 2 })
    expect(file({ offset: -1, limit: 0 })).toMatchObject({ startLine: 1, numLines: 2_000 })
    expect((readAnswer(response, {}, `${'x'.repeat(150_000)}\n${'y'.repeat(150_000)}\nz`) as typeof response).file.numLines).toBe(1)
  })

  it('stays as it is where it is no text: a picture, a notebook, an error', () => {
    for (const other of [null, 'text', { type: 'image', file: { base64: '' } }, { type: 'notebook', file: { filePath: '/w/a.ipynb', cells: [] } }, { type: 'text' }]) {
      expect(readAnswer(other, {}, 'typed')).toBeNull()
    }
  })

  it('is whole again when the engine says that the file is as it was, and the agent knows it with other text', async () => {
    aged(at('a.ts'), 'saved\n')
    const unchanged = { type: 'file_unchanged', file: { filePath: at('a.ts') } }
    const read = async (given: unknown) => files.answerFor(at('a.ts'), await files.look(at('a.ts')), given, {}) as Promise<typeof response | null>
    editor.type(at('a.ts'))
    expect(await read(unchanged)).toBeNull()
    editor.type(at('a.ts'), 'typed\n')
    expect((await read(unchanged))?.file.content).toBe('typed\n')
    // The person takes back what they typed
    editor.type(at('a.ts'), 'saved\n')
    expect((await read(unchanged))?.file.content).toBe('saved\n')
    editor.open.delete(at('a.ts'))
    expect((await read(unchanged))?.file.content).toBe('saved\n')
    expect(await read(response)).toBeNull()
  })
})

describe('a change that the editor makes itself', () => {
  /** Before the change, and then its writing, as our own engine asks for it */
  async function write(name: string, text: string, meanwhile = () => {}, call = 'call') {
    await files.beforeChange(call, at(name))
    meanwhile()
    return files.write(call, at(name), text)
  }

  it('is on the disk and in the editor at once, and nothing is left to be told', async () => {
    aged(at('a.ts'), 'one\n')
    editor.type(at('a.ts'), 'two\n')
    editor.isWatching = false
    expect(await write('a.ts', 'three\n')).toBe(true)
    expect([disk('a.ts'), await editor.read(at('a.ts'))]).toEqual(['three\n', 'three\n'])
    editor.calls.length = 0
    await files.afterChange('call', at('a.ts'))
    expect(editor.calls).toEqual([])
    expect(await files.look(at('a.ts'))).toEqual({ kind: 'same' })
  })

  it('counts as made where the editor has a form of its own for it, or says no and made it all the same', async () => {
    aged(at('a.ts'), 'one\n')
    editor.type(at('a.ts'))
    editor.format = (text) => text.toUpperCase()
    expect(await write('a.ts', 'two\n')).toBe(true)
    expect(disk('a.ts')).toBe('TWO\n')
    await files.afterChange('call', at('a.ts'))
    editor.format = (text) => text
    const { write: real } = editor
    editor.write = async (path, text) => { await real!(path, text); throw new Error('Too late to say') }
    expect(await write('a.ts', 'three\n')).toBe(true)
    expect(disk('a.ts')).toBe('three\n')
  })

  it('is left to the tool where the editor does not make it', async () => {
    /** What the editor was asked to write */
    const no = async (name: string, meanwhile?: () => void) => {
      editor.calls.length = 0
      expect(await write(name, 'by the tool\n', meanwhile)).toBe(false)
      const calls = [...editor.calls]
      await files.afterChange('call', at(name))
      return calls
    }
    // A new file, one in another form, and one that the editor knows nothing of
    expect(await no('new.ts')).toEqual([])
    writeFileSync(at('mark.ts'), '\uFEFFone\n')
    editor.type(at('mark.ts'), 'one\n')
    expect(await no('mark.ts')).toEqual([])
    aged(at('b.ts'), 'one\n')
    expect(await no('b.ts')).toEqual([])
    // Somebody typed between the yes and the change
    aged(at('c.ts'), 'one\n')
    editor.type(at('c.ts'))
    expect(await no('c.ts', () => editor.type(at('c.ts'), 'typed\n'))).toEqual([])
    expect([disk('c.ts'), await editor.read(at('c.ts'))]).toEqual(['one\n', 'typed\n'])
    // A no, and a yes that wrote nothing
    aged(at('d.ts'), 'one\n')
    editor.type(at('d.ts'))
    await no('d.ts', () => { editor.refuses = 'Not now' })
    editor.refuses = null
    const { write: real } = editor
    editor.write = async () => {}
    await no('d.ts')
    editor.write = real
    // A call that nobody allowed
    expect(await files.write('other', at('d.ts'), 'x')).toBe(false)
    expect(disk('d.ts')).toBe('one\n')
  })
})
