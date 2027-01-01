/** The files on their way into a folder (SHW-8), as the Explorer draws them: what each state says, and what can be pressed in it. */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { FileUpload, FileUploadRoom, HostFileUploads } from '@/host'
import { binaryShare, binarySize } from '@/lib/binary-size'
import { droppedFiles, holdsFiles } from '../file-uploads'
import { FileUploads, RoomLine } from '../FileUploads'

// `bun test` runs every file in one process; see host-consumers.test.tsx for why the renderer is picked this way
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

setupI18n()
const render = (element: React.ReactElement) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{element}</I18nextProvider>)

const MiB = 1024 ** 2
const GiB = 1024 ** 3
const host = {} as HostFileUploads
const upload = (over: Partial<FileUpload> = {}): FileUpload => ({
  id: 'a', name: 'walkthrough.mp4', folder: '/work/shop/media', size: GiB, step: 'sending', percent: 59, sent: 612 * MiB, part: 77, parts: 128, isPaused: false, isLineGone: false, note: null, needsFile: false, problem: null, addedAs: null, isInOtherTab: false, ...over,
})
const room: FileUploadRoom = { maxBytes: GiB, mostBytes: GiB, isOrgLimit: false, freeBytes: 9.2 * GiB }
const draw = (over: Partial<FileUpload> = {}, at: FileUploadRoom | null = room) => render(<FileUploads uploads={[upload(over)]} room={at} host={host} />)
const said = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
const names = (markup: string) => [...markup.matchAll(/<button[^>]*aria-label="([^"]*)"/g)].map(([, name]) => name)

describe('a file on its way', () => {
  test('how much has arrived, which part goes, the room on the disk; Pause and Remove', () => {
    const markup = draw()
    expect(said(markup)).toContain('612 of 1,024 MB · part 77 of 128')
    expect(said(markup)).toContain('9.2 GB free')
    expect(markup).toMatch(/role="progressbar"[^>]*aria-valuenow="59"/)
    expect(names(markup)).toEqual(['Pause walkthrough.mp4', 'Take walkthrough.mp4 off the list'])
    expect(said(markup)).toContain('You can close this page')
  })

  test('the line is gone, and what was sent again when it came back', () => {
    expect(said(draw({ isLineGone: true }))).toContain('Nothing gets through right now. It goes on by itself.')
    expect(said(draw({ note: { seconds: 20, again: [71] } }))).toContain('The line was gone for 20 seconds. Only part 71 was sent again.')
    expect(said(draw({ note: { seconds: 1, again: [71, 72] } }))).toContain('The line was gone for 1 second. Only 2 parts were sent again.')
    expect(said(draw({ note: { seconds: 5, again: [] } }))).toMatch(/The line was gone for 5 seconds\. (?!Only)/)
  })

  test('paused: Go on instead of Pause, and how far it is', () => {
    const markup = draw({ isPaused: true })
    expect(names(markup)).toEqual(['Go on with walkthrough.mp4', 'Take walkthrough.mp4 off the list'])
    expect(said(markup)).toContain('612 of 1,024 MB · part 77 of 128 · paused')
  })

  test('while the workspace writes it nothing can be pressed; done it says where, with the name it got', () => {
    expect(names(draw({ step: 'importing' }))).toEqual([])
    expect(names(draw({ step: 'done', addedAs: '/work/shop/media/walkthrough.mp4' }))).toEqual([])
    expect(said(draw({ step: 'done', addedAs: '/work/shop/media/walkthrough (2).mp4' }))).toContain('walkthrough (2).mp4')
  })

  test('a problem in the words of the host, with Try again only when that helps', () => {
    const problem = { reason: 'out_of_space', canRetry: true, words: 'No room.' }
    const markup = draw({ problem })
    expect(markup).toMatch(/role="alert"[^>]*>No room\./)
    expect(names(markup)).toEqual(['Try again: walkthrough.mp4', 'Take walkthrough.mp4 off the list'])
    expect(names(draw({ problem: { ...problem, canRetry: false } }))).toEqual(['Take walkthrough.mp4 off the list'])
  })

  test('without a copy in this browser it asks for the file', () => {
    const markup = draw({ needsFile: true, step: 'waits' })
    expect(names(markup)).toEqual(['Choose the file walkthrough.mp4 again', 'Take walkthrough.mp4 off the list'])
    expect(markup).not.toContain('role="progressbar"')
  })

  test('a name is text', () => {
    expect(draw({ name: '<img src=x onerror=alert(1)>.mp4' })).not.toContain('<img')
  })
})

describe('before anything is sent', () => {
  test('the largest file and the room on the disk; the smaller limit is told as the organisation’s', () => {
    expect(said(render(<RoomLine room={room} />))).toBe('One file at most 1 GB 9.2 GB free')
    expect(said(render(<RoomLine room={{ ...room, maxBytes: 200 * MiB, isOrgLimit: true, freeBytes: null }} />))).toMatch(/organisation allows at most 200 MB for one file/)
  })
})

describe('sizes', () => {
  test('in the units in which a limit is set', () => {
    expect([0, 1023, 1024, 1.5 * MiB, 612 * MiB, GiB, 9.24 * GiB, 15.7 * GiB, -5].map((bytes) => binarySize(bytes, 'en'))).toEqual(['0 B', '1,023 B', '1 KB', '1.5 MB', '612 MB', '1 GB', '9.2 GB', '16 GB', '0 B'])
    expect(binaryShare(0, 500, 'en')).toEqual({ done: '0', total: '500 B' })
    expect(binaryShare(GiB - 1, GiB, 'en')).toEqual({ done: '1,023', total: '1,024 MB' })
    expect(binaryShare(2048, 10_000, 'en')).toEqual({ done: '2', total: '10 KB' })
  })
})

describe('what is dropped', () => {
  const file = new File(['x'], 'a.txt')
  const item = (isDirectory: boolean, kind = 'file') => ({ kind, webkitGetAsEntry: () => ({ isDirectory }), getAsFile: () => file })
  const data = (items: unknown[], files: File[] = [], types = ['Files']) => ({ items, files, types }) as unknown as DataTransfer

  test('files, not folders, and it says that there were some; text that is dragged is nothing', () => {
    expect(droppedFiles(data([item(false), item(true), item(false, 'string')]))).toEqual({ files: [file], hasFolders: true })
    expect(droppedFiles(data([], [file]))).toEqual({ files: [file], hasFolders: false })
    expect([holdsFiles(data([])), holdsFiles(data([], [], ['text/plain'])), holdsFiles(null)]).toEqual([true, false, false])
  })
})
