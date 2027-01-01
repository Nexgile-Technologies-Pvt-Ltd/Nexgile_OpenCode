/**
 * An outside service that knows public code (SCN-7), as strict as the open interface that it speaks (`POST /api/scan/direct`, https://docs.scanoss.com,
 * and the open client `scanoss.py`, whose fingerprints have the same letters): a form with the fingerprints as a file, at most 64 KB at a time, a key in
 * `x-api-key` where the service wants one, and for each file that was asked a list of matches, `none` when it knows nothing like it.
 *
 * `got` keeps everything that arrived, word for word, so that a test can say what never goes there.
 */
import { wfpOf } from '@nexgile/shared/public-code/wfp'
import type { SourceAnswer, SourceFake, SourceRequest } from './source-server.ts'

export interface KnownCode {
  text: string
  component: string
  vendor?: string
  version: string
  licences: ReadonlyArray<{ name: string; source: string }>
  url: string
  file: string
}

export interface FakePublicCodeService extends SourceFake {
  /** Every request that came: its headers in one text, and its body. */
  readonly got: Array<{ headers: Record<string, string>; body: string }>
  /** Answers this in place of what it would say. */
  say(answer: SourceAnswer | null): void
}

const MAX_BYTES = 64 * 1024
const FILE = /^file=([0-9a-f]{32}),(\d+),(\S+)$/
const LINE = /^(\d+)=([0-9a-f]{8}(?:,[0-9a-f]{8})*)$/

const bad = (status: number, text: string): SourceAnswer => ({ status, headers: { 'content-type': 'text/plain' }, body: text })
const lettersOf = (wfp: string): Array<{ line: number; hash: string }> => wfp.split('\n').flatMap((text) => {
  const m = LINE.exec(text)
  return m ? m[2]!.split(',').map((hash) => ({ line: Number(m[1]), hash })) : []
})

export function createFakePublicCodeService({ host, key, knows }: { host: string; key: string | null; knows: readonly KnownCode[] }): FakePublicCodeService {
  const known = knows.map((code) => ({ code, letters: lettersOf(wfpOf('known.js', code.text)) }))
  const got: FakePublicCodeService['got'] = []
  let said: SourceAnswer | null = null

  function matchesOf(wfp: string): object[] {
    const letters = lettersOf(wfp)
    for (const { code, letters: theirs } of known) {
      const lineOf = new Map(theirs.map(({ hash, line }) => [hash, line]))
      const alike = letters.filter(({ hash }) => lineOf.has(hash))
      if (alike.length < 4) continue
      const [ours, there] = [alike.map(({ line }) => line), alike.map(({ hash }) => lineOf.get(hash)!)]
      return [{
        id: 'snippet', status: 'pending', component: code.component, vendor: code.vendor ?? code.component, version: code.version, latest: code.version, url: code.url, file: code.file, file_hash: '0'.repeat(32), url_hash: '0'.repeat(32),
        lines: `${Math.min(...ours)}-${Math.max(...ours)}`, oss_lines: `${Math.min(...there)}-${Math.max(...there)}`, matched: `${Math.round((alike.length / letters.length) * 100)}%`, purl: [`pkg:npm/${code.component}`], licenses: code.licences, server: { version: '5.4.0' },
      }]
    }
    return [{ id: 'none', status: 'pending', server: { version: '5.4.0' } }]
  }

  return {
    got,
    say: (answer) => { said = answer },
    answersFor: (name) => name === host,
    failure: (status) => bad(status, status === 429 ? 'too many requests' : 'the service has a trouble'),
    handle({ method, url, headers, body }: SourceRequest): SourceAnswer {
      const text = new TextDecoder().decode(body)
      got.push({ headers, body: text })
      if (said) return said
      if (url.pathname !== '/api/scan/direct') return bad(404, 'not found')
      if (method !== 'POST') return bad(405, 'method not allowed')
      if (key !== null && headers['x-api-key'] !== key) return bad(403, 'API key is not valid')
      const edge = /^multipart\/form-data; boundary=(\S+)$/.exec(headers['content-type'] ?? '')?.[1]
      if (!edge || !text.endsWith(`--${edge}--\r\n`)) return bad(400, 'no form')
      const fields = new Map(text.split(`--${edge}`).slice(1, -1).map((part) => {
        const [head, ...rest] = part.replace(/^\r\n/, '').split('\r\n\r\n')
        return [/ name="([^"]+)"/.exec(head!)?.[1] ?? '', rest.join('\r\n\r\n').replace(/\r\n$/, '')] as const
      }))
      const wfp = fields.get('file')
      if (!wfp) return bad(400, 'no file')
      if (new TextEncoder().encode(wfp).length > MAX_BYTES) return bad(413, 'too large')
      if (!['plain', undefined].includes(fields.get('format'))) return bad(400, 'unknown format')
      const files = wfp.split(/^(?=file=)/m)
      const lines = files.flatMap((file) => file.trimEnd().split('\n'))
      if (!files.every((file) => FILE.test(file.split('\n')[0]!)) || !lines.every((line) => FILE.test(line) || LINE.test(line))) return bad(400, 'these are no fingerprints')
      return { status: 200, headers: { 'content-type': 'application/json' }, body: Object.fromEntries(files.map((file) => [FILE.exec(file.split('\n')[0]!)![3]!, matchesOf(file)])) }
    },
  }
}
