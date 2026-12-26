/**
 * WEB-09 step 2: an overlay's load error shows "Too large to preview" with the size, the limit and a
 * Download button when the web host rejected the read with `code: 'file_too_large'`; any other
 * error keeps the overlay's own label and message. The Download button stays disabled, with its
 * reason, until the file can be downloaded another way (WEB-14).
 */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { formatAttachmentBytes } from '@nexgile/shared/protocol'
import { PlatformProvider, type PlatformActions } from '../../../context/PlatformContext'
import { OverlayErrorBanner } from '../OverlayErrorBanner'
import { fileTooLargeOf, useLoadErrorBanner, type FileTooLargeDetail } from '../load-error'

setupI18n()
const en = (key: string) => i18n.t(key)

const LIMIT = 11_744_051
const tooLarge: FileTooLargeDetail = { code: 'file_too_large', size: 20_000_000, limit: LIMIT, downloadable: false }

type BannerProps = { message?: string | null; tooLarge?: FileTooLargeDetail | null; filePath?: string }

function Banner(props: BannerProps) {
  const banner = useLoadErrorBanner({ label: 'Load Failed', ...props, message: props.message ?? null })
  return banner ? React.createElement(OverlayErrorBanner, banner) : React.createElement('i', null, 'none')
}

const render = (props: BannerProps, actions: Partial<PlatformActions> = {}) =>
  renderToStaticMarkup(React.createElement(I18nextProvider, { i18n },
    React.createElement(PlatformProvider, { actions }, React.createElement(Banner, props))))

describe('useLoadErrorBanner', () => {
  test('no error: no banner', () => {
    expect(render({})).toBe('<i>none</i>')
  })

  test('another error keeps the overlay\'s label and message, with no Download', () => {
    const html = render({ message: 'Failed to read file: ENOENT', filePath: '/work/a.pdf' })
    expect(html).toContain('Load Failed')
    expect(html).toContain('Failed to read file: ENOENT')
    expect(html).not.toContain('file-too-large')
  })

  test('a file that is not there is said in plain words, with its path (#1123)', () => {
    const html = render({ message: "ENOENT: no such file or directory, stat '/work/a.proto'", filePath: '/work/a.proto' })
    expect(html).toContain('File not found')
    expect(html).toContain('There is no file at /work/a.proto.')
    expect(html).not.toContain('ENOENT')
  })

  test('a file over the limit of the desktop\'s connection is said to be too large, not an answer over a message', () => {
    const html = render({ message: 'The answer is 132.0 MB, more than one message can carry (100.0 MB).', filePath: '/work/film.gif' })
    expect(html).toContain(en('web.files.tooLargeTitle'))
    expect(html).toContain('This file is too large to show here. Open it in another app.')
    expect(html).not.toContain('message can carry')
  })

  test('too large: the title, the size and the limit, and a disabled Download with its reason', () => {
    const html = render({ message: 'whatever the error said', tooLarge, filePath: '/work/big.pdf' }, { onOpenFileExternal: () => {} })
    expect(html).toContain(en('web.files.tooLargeTitle'))
    expect(html).toContain(`This file is ${formatAttachmentBytes(20_000_000)}. Files up to ${formatAttachmentBytes(LIMIT)} open in the browser for now.`)
    expect(html).not.toContain('whatever the error said')
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-testid="file-too-large-download"/)
    expect(html).toContain(`Files over ${formatAttachmentBytes(LIMIT)} cannot be downloaded from the browser yet.`)
    // The reason is tied to the button for screen readers
    const describedBy = /aria-describedby="([^"]+)"/.exec(html)?.[1]
    expect(describedBy).toBeTruthy()
    expect(html).toContain(`id="${describedBy}"`)
  })

  test('a file WEB-14 can download: Download is enabled and no reason shows', () => {
    const html = render({ tooLarge: { ...tooLarge, downloadable: true }, filePath: '/work/big.pdf' }, { onOpenFileExternal: () => {} })
    expect(html).toMatch(/data-testid="file-too-large-download"/)
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*data-testid="file-too-large-download"/)
    expect(html).not.toContain('cannot be downloaded')
  })

  test('downloadable but no way to open files on this platform: still disabled', () => {
    const html = render({ tooLarge: { ...tooLarge, downloadable: true }, filePath: '/work/big.pdf' })
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-testid="file-too-large-download"/)
  })

  test('no path: the too-large message without a button', () => {
    const html = render({ tooLarge })
    expect(html).toContain(en('web.files.tooLargeTitle'))
    expect(html).not.toContain('file-too-large-download')
  })

  test('a file name with markup is never drawn as markup', () => {
    const html = render({ message: '<img src=x onerror=alert(3)>.txt could not be read' })
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img src=x onerror=alert(3)&gt;.txt')
  })

  test('fileTooLargeOf is the shared reader of the error shape', () => {
    expect(fileTooLargeOf(Object.assign(new Error('x'), tooLarge))).toEqual(tooLarge)
    expect(fileTooLargeOf(new Error('x'))).toBeNull()
  })
})
