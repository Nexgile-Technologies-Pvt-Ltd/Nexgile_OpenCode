import { describe, expect, it } from 'bun:test'
import { DOWNLOAD_URL_KEPT_MS, downloadTextFile, saveTextFileBytes, type DownloadEnvironment } from '../browser-download'

/** A page that records what the download did. */
function fakePage() {
  const clicked: Array<{ href: string; download: string; rel: string; attached: boolean }> = []
  const blobs: Blob[] = []
  const revoked: string[] = []
  const timers: Array<{ ms: number; run: () => void }> = []
  let attached = 0
  const body = {
    appendChild: (el: unknown) => {
      attached++
      return el
    },
  }
  const env: DownloadEnvironment = {
    document: {
      body: body as unknown as HTMLElement,
      createElement: (() => {
        const link = {
          href: '',
          download: '',
          rel: '',
          click() {
            clicked.push({ href: link.href, download: link.download, rel: link.rel, attached: attached > 0 })
          },
          remove() {
            attached--
          },
        }
        return link
      }) as unknown as Document['createElement'],
    },
    createObjectURL: blob => {
      blobs.push(blob)
      return `blob:test/${blobs.length}`
    },
    revokeObjectURL: url => revoked.push(url),
    setTimeout: (run, ms) => timers.push({ ms, run }),
  }
  return { env, clicked, blobs, revoked, timers, attachedNow: () => attached }
}

describe('downloadTextFile', () => {
  it('downloads UTF-8 text under the suggested name and answers that name', async () => {
    const page = fakePage()
    const result = downloadTextFile({ defaultFileName: 'notes – café.md', content: '# Héllo\n' }, page.env)
    expect(result).toEqual({ filePath: 'notes – café.md' })
    expect(page.clicked).toEqual([{ href: 'blob:test/1', download: 'notes – café.md', rel: 'noopener', attached: true }])
    expect(page.attachedNow()).toBe(0)
    expect(new Uint8Array(await page.blobs[0]!.arrayBuffer())).toEqual(new TextEncoder().encode('# Héllo\n'))
  })

  it('downloads base64 content as its bytes, byte for byte', async () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, i) => i)
    const page = fakePage()
    downloadTextFile({ defaultFileName: 'sheet.xlsx', content: Buffer.from(bytes).toString('base64'), encoding: 'base64' }, page.env)
    expect(new Uint8Array(await page.blobs[0]!.arrayBuffer())).toEqual(bytes)
  })

  it('lets go of the address a minute later, also when the click throws', () => {
    const page = fakePage()
    downloadTextFile({ defaultFileName: 'a.txt', content: 'a' }, page.env)
    expect(page.revoked).toEqual([])
    expect(page.timers.map(t => t.ms)).toEqual([DOWNLOAD_URL_KEPT_MS])
    page.timers[0]!.run()
    expect(page.revoked).toEqual(['blob:test/1'])

    const failing = fakePage()
    failing.env.document.body.appendChild = () => {
      throw new Error('detached document')
    }
    expect(() => downloadTextFile({ defaultFileName: 'b.txt', content: 'b' }, failing.env)).toThrow('detached document')
    failing.timers[0]!.run()
    expect(failing.revoked).toEqual(['blob:test/1'])
  })

  it('saveTextFileBytes: empty text is an empty file; utf8 is the default', () => {
    expect(saveTextFileBytes({ content: '' })).toEqual(new Uint8Array())
    expect(saveTextFileBytes({ content: 'ü', encoding: 'utf8' })).toEqual(new Uint8Array([0xc3, 0xbc]))
    expect(saveTextFileBytes({ content: '', encoding: 'base64' })).toEqual(new Uint8Array())
  })
})
