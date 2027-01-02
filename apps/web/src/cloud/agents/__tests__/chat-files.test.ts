/** The files of a first message (docs/cloud/home.md): which are taken, and how the runner gets them. */
import { describe, expect, test } from 'bun:test'
import { addFiles, attachmentOf, CHAT_FILES_MAX, kindOf } from '../chat-files'
import { ChatProblem } from '../chat-start'

const file = (name: string, size = 3, type = '') => new File([new Uint8Array(size).fill(97)], name, { type, lastModified: 1 })

describe('addFiles', () => {
  test('each file once, in the order given', () => {
    const a = file('a.txt')
    const { files, problem } = addFiles([a], [file('a.txt'), file('b.txt')])
    expect(files.map(one => one.name)).toEqual(['a.txt', 'b.txt'])
    expect(files[0]).toBe(a)
    expect(problem).toBeNull()
  })
  test('an empty one is left out, and the others stay', () => {
    const { files, problem } = addFiles([], [file('empty.txt', 0), file('b.txt')])
    expect(files.map(one => one.name)).toEqual(['b.txt'])
    expect(problem).toEqual({ key: 'cloud.start.files.empty', values: { name: 'empty.txt' } })
  })
  test('one that is too large alone, and several that are too large together', () => {
    const alone = addFiles([], [file('film.mov', 40 * 1024 * 1024)])
    expect(alone.files).toEqual([])
    expect(alone.problem).toMatchObject({ key: 'cloud.start.files.tooLarge', values: { name: 'film.mov' } })
    const seven = 7 * 1024 * 1024
    const together = addFiles([file('a.bin', seven)], [file('b.bin', seven)])
    expect(together.files.map(one => one.name)).toEqual(['a.bin'])
    expect(together.problem!.key).toBe('cloud.start.files.tooLargeTogether')
  })
  test('no more than the most', () => {
    const { files, problem } = addFiles([], Array.from({ length: CHAT_FILES_MAX + 2 }, (_, n) => file(`${n}.txt`)))
    expect(files).toHaveLength(CHAT_FILES_MAX)
    expect(problem).toEqual({ key: 'cloud.start.files.tooMany', values: { max: CHAT_FILES_MAX } })
  })
})

describe('attachmentOf', () => {
  test('the name decides where the browser gives no type', () => {
    expect([['x.png', 'image/png'], ['x.pdf', ''], ['plan.docx', ''], ['notes.MD', ''], ['call.mp3', 'audio/mpeg'], ['x.bin', '']].map(([name, type]) => kindOf({ name: name!, type: type! })))
      .toEqual(['image', 'pdf', 'office', 'text', 'audio', 'unknown'])
  })
  test('a text goes as its words and as its bytes', async () => {
    const text = 'Körbe 🧺'
    const sent = await attachmentOf(new File([text], 'notes.txt', { type: 'text/plain' }))
    expect(sent).toMatchObject({ type: 'text', name: 'notes.txt', path: 'notes.txt', mimeType: expect.stringMatching(/^text\/plain/), text })
    expect(new TextDecoder().decode(Uint8Array.fromBase64(sent.base64!))).toBe(text)
  })
  test('a large one keeps every byte', async () => {
    const bytes = Uint8Array.from({ length: 100_003 }, (_, n) => n % 251)
    const sent = await attachmentOf(new File([bytes], 'x.bin'))
    expect(sent).toMatchObject({ type: 'unknown', size: bytes.length, mimeType: 'application/octet-stream' })
    expect(sent).not.toHaveProperty('text')
    expect(Uint8Array.fromBase64(sent.base64!)).toEqual(bytes)
  })
  test('one that is gone says which', async () => {
    const gone = Object.assign(file('moved.txt'), { arrayBuffer: () => Promise.reject(new DOMException('gone', 'NotFoundError')) })
    const error = await attachmentOf(gone).catch(cause => cause)
    expect(error).toBeInstanceOf(ChatProblem)
    expect((error as ChatProblem).problem).toEqual({ key: 'cloud.start.files.unreadable', values: { name: 'moved.txt' } })
  })
})

describe('the photo of a telephone', () => {
  const MB = 1024 * 1024
  const photo = (name: string, type: string, size: number) => new File([new Uint8Array(size)], name, { type })

  test('of an iPhone is a picture, also where the system knows no such type', async () => {
    expect([kindOf({ name: 'IMG_1.HEIC', type: '' }), kindOf({ name: 'IMG_1.HEIC', type: 'image/heic' }), kindOf({ name: 'notes', type: '' })]).toEqual(['image', 'image', 'unknown'])
    const sent = await attachmentOf(photo('IMG_1.HEIC', '', 10))
    expect([sent.type, sent.mimeType, sent.name]).toEqual(['image', 'image/heic', 'IMG_1.HEIC'])
  })

  test('that is too large for one message is taken, because it is made smaller; two of them too', () => {
    const large = [photo('a.jpg', 'image/jpeg', 19 * MB), photo('b.jpg', 'image/jpeg', 19 * MB)]
    expect(addFiles([], large)).toEqual({ files: large, problem: null })
    expect(addFiles([], [photo('film.mov', 'video/quicktime', 19 * MB)]).problem?.key).toBe('cloud.start.files.tooLarge')
    expect(addFiles([], [photo('scan.tiff', 'image/tiff', 19 * MB)]).problem?.key).toBe('cloud.start.files.tooLarge')
  })
})
