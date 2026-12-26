/** RPO-17 in the web app: which files may go, how they are sent in parts, and what the pages say of them. */
import { describe, expect, test } from 'bun:test'
import {
  CODE_IMPORT_FAILURES,
  CODE_LEFT_OUT_REASONS,
  CODE_UPLOAD_LIMITS,
  CODE_UPLOAD_PART_TYPE,
  PlatformApiError,
  type CodeImport,
  type CodeImportVersion,
} from '@nexgile/platform-client'
import enWords from '@nexgile/shared/i18n/locales/en.json'
import { render } from '../../__tests__/fixtures'
import { matchSpecsRoute, uploadedCodePath, uploadedFilePath } from '../../paths'
import {
  comparedVersions,
  dayOf,
  failureWords,
  isUploadedCode,
  LEFT_OUT_KEYS,
  nameOfFile,
  readyVersions,
  UPLOAD_PICK_KEYS,
  uploadFaults,
  uploadFormWords,
  uploadPickProblem,
  uploadProblem,
  uploadsOf,
  versionOfTag,
} from '../model'
import { PendingCode, SendingLine, UploadFacts, UploadFullName } from '../parts'
import { PART_RETRIES_MS, uploadCode, UploadPickError } from '../upload'

const words = enWords as Record<string, string>
const ID = '01900000-0000-7000-8000-000000000001'
const AT = '2026-12-22T10:00:00.000Z'

function version(number: number, more: Partial<CodeImportVersion> = {}): CodeImportVersion {
  return {
    id: ID,
    number,
    state: 'ready',
    failure: null,
    failedPath: null,
    named: `r${number}`,
    dated: `2026-0${number}-15`,
    fileName: `shop-${number}.zip`,
    sizeBytes: 10,
    createdAt: AT,
    createdByName: 'Olivia',
    ready: null,
    code: { commitSha: String(number).repeat(40), tag: `upload-${number}`, at: AT, format: 'zip', files: 1240, links: 0, bytes: 4_096, folder: null, leftOut: 0, changes: { added: 1, changed: 0, removed: 0 } },
    ...more,
  }
}
const CODE: CodeImport = { id: ID, projectId: ID, kind: 'archive', name: 'Shop', repositoryId: ID, fullName: 'upload/shop', current: version(2), latest: version(2), createdAt: AT, updatedAt: AT }

describe('the picked file', () => {
  test('the four endings in any case; not another type, an empty file, one that is too large or a name with a line break', () => {
    for (const name of ['shop.zip', 'SHOP.ZIP', 'shop.tar', 'shop.tar.gz', 'shop.TGZ', ' Größe 数据 🧾.zip ']) expect([name, uploadPickProblem({ name, size: 1 })]).toEqual([name, null])
    for (const name of ['shop.7z', 'shop.rar', 'shop.gz', 'shop', 'zip', 'shop.zip.exe', '']) expect([name, uploadPickProblem({ name, size: 1 })]).toEqual([name, 'type'])
    expect(uploadPickProblem({ name: 'a.zip', size: 0 })).toBe('empty')
    expect(uploadPickProblem({ name: 'a.zip', size: CODE_UPLOAD_LIMITS.fileBytes })).toBeNull()
    expect(uploadPickProblem({ name: 'a.zip', size: CODE_UPLOAD_LIMITS.fileBytes + 1 })).toBe('size')
    for (const name of ['a\nb.zip', 'a/b.zip', 'a\\b.zip', `${'a'.repeat(252)}.zip`]) expect(uploadPickProblem({ name, size: 1 })).toBe('name')
  })

  test('its name without the ending is what the code is called at first, in one line, and no emoji is cut in half', () => {
    expect(['shop-4.2.zip', 'shop.tar.gz', 'Shop.TGZ', ' a  b.tar '].map(nameOfFile)).toEqual(['shop-4.2', 'shop', 'Shop', 'a  b'])
    expect(nameOfFile('.zip')).toBe('.zip')
    const long = nameOfFile(`${'a'.repeat(CODE_UPLOAD_LIMITS.nameChars - 1)}🧾.zip`)
    expect(long).toBe('a'.repeat(CODE_UPLOAD_LIMITS.nameChars - 1))
  })
})

describe('the form', () => {
  const GOOD = { name: 'Shop', named: '4.2', dated: '2026-12-01' }

  test('what has to change, by field; the code is named once, a version each time', () => {
    expect(uploadFaults(GOOD, true)).toEqual({})
    expect(uploadFaults({ name: ' ', named: '', dated: '' }, true)).toEqual({ name: 'specs.uploads.form.nameRequired', named: 'specs.uploads.form.namedRequired', dated: 'specs.uploads.form.datedInvalid' })
    expect(uploadFaults({ ...GOOD, name: '' }, false)).toEqual({})
    const long = 'x'.repeat(CODE_UPLOAD_LIMITS.nameChars + 1)
    expect(uploadFaults({ ...GOOD, name: long, named: `a\u2028b` }, true)).toEqual({ name: 'specs.uploads.form.tooLong', named: 'specs.uploads.form.oneLine' })
    expect(uploadFaults({ ...GOOD, name: ` ${long.slice(1)} ` }, true)).toEqual({})
  })

  test('a day that exists, from 1970 to today: code of a day that has not come yet is a mistyped year', () => {
    const fault = (dated: string) => uploadFaults({ ...GOOD, dated }, true).dated ?? null
    const [today, tomorrow] = [new Date(), new Date(Date.now() + 26 * 3_600_000)].map(dayOf) as [string, string]
    expect(['1970-01-02', '2024-02-29', today].map(fault)).toEqual([null, null, null])
    for (const dated of ['1970-01-01', tomorrow, '2099-12-31', '2100-01-01', '2026-13-01', '12026-01-01', 'yesterday']) expect([dated, fault(dated)]).toEqual([dated, 'specs.uploads.form.datedInvalid'])
    expect(dayOf(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
  })
})

describe('sending it', () => {
  const PART = 8
  const VALUES = { name: ' Shop ', named: ' 4.2 ', dated: '2026-12-01' }
  const file = (bytes: number) => new File([Uint8Array.from({ length: bytes }, (_, i) => i)], ' shop.zip ')
  const down = () => new PlatformApiError({ code: 'network', status: 0, message: 'x' })

  /** Answers as the platform does; `parts` may fail a part, by its number and how often it was tried. */
  function platform(bytes: number, parts: (part: number, tries: number) => void | Promise<void> = () => undefined, others: Record<string, unknown> = {}) {
    const calls: Array<{ id: string; input: any; options: any }> = []
    const tries = new Map<number, number>()
    const waited: number[] = []
    let open = 0
    let most = 0
    const call = async (id: string, input: any, options: any) => {
      calls.push({ id, input, options })
      if (others[id]) throw others[id]
      if (id === 'specs.codeUploads.part') {
        most = Math.max(most, ++open)
        const n = (tries.get(input.params.part) ?? 0) + 1
        tries.set(input.params.part, n)
        await new Promise((resolve) => setTimeout(resolve, 1))
        try {
          await parts(input.params.part, n)
        } finally {
          open--
        }
        return undefined
      }
      return { import: { ...CODE, id: 'i1' }, version: version(3, { state: 'uploading', code: null }), parts: Math.ceil(bytes / PART), partBytes: PART }
    }
    return { deps: { client: { call } as never, sleep: async (ms: number) => void waited.push(ms) }, calls, tries, most: () => most, waited }
  }

  test('in parts, three at a time, each with its checksum, then the platform is told that it has all', async () => {
    const p = platform(37)
    const seen: number[] = []
    const answer = await uploadCode(p.deps, { orgId: 'org', projectId: 'p1' }, file(37), VALUES, { onProgress: (n) => seen.push(n) })
    expect(answer.id).toBe('i1')
    expect(p.calls[0]).toMatchObject({ id: 'specs.codeUploads.create', input: { params: { orgId: 'org', projectId: 'p1' }, body: { name: 'Shop', named: '4.2', dated: '2026-12-01', fileName: 'shop.zip', sizeBytes: 37 } } })
    const parts = p.calls.filter((c) => c.id === 'specs.codeUploads.part').sort((a, b) => a.input.params.part - b.input.params.part)
    expect(parts.map((c) => c.input.params)).toEqual([1, 2, 3, 4, 5].map((part) => ({ orgId: 'org', importId: 'i1', number: 3, part })))
    expect(Buffer.concat(parts.map((c) => c.options.rawBody.bytes))).toEqual(Buffer.from(Uint8Array.from({ length: 37 }, (_, i) => i)))
    for (const c of parts) {
      expect(c.options.rawBody.contentType).toBe(CODE_UPLOAD_PART_TYPE)
      expect(c.input.query.sha256).toBe(new Bun.CryptoHasher('sha256').update(c.options.rawBody.bytes).digest('hex'))
    }
    expect(p.most()).toBe(3)
    expect(p.calls.at(-1)).toMatchObject({ id: 'specs.codeUploads.complete', input: { params: { orgId: 'org', importId: 'i1', number: 3 } } })
    expect([seen[0], seen.at(-1), seen.every((n, i) => i === 0 || n >= seen[i - 1]!)]).toEqual([0, 100, true])
  })

  test('the next version says only what that version is', async () => {
    const p = platform(5)
    await uploadCode(p.deps, { orgId: 'org', importId: 'i1' }, file(5), VALUES)
    expect(p.calls.map((c) => c.id)).toEqual(['specs.codeUploads.addVersion', 'specs.codeUploads.part', 'specs.codeUploads.complete'])
    expect(p.calls[0]!.input).toEqual({ params: { orgId: 'org', importId: 'i1' }, body: { named: '4.2', dated: '2026-12-01', fileName: 'shop.zip', sizeBytes: 5 } })
  })

  test('a part that did not arrive is sent again alone, later each time and as late as the platform asks', async () => {
    const p = platform(24, (part, tries) => {
      if (part !== 2 || tries > 3) return
      throw tries === 2 ? new PlatformApiError({ code: 'rate_limited', status: 429, message: 'x', retryAfterSeconds: 60 }) : down()
    })
    await uploadCode(p.deps, { orgId: 'org', projectId: 'p1' }, file(24), VALUES)
    expect([...p.tries]).toEqual([[1, 1], [2, 4], [3, 1]])
    expect(p.waited).toEqual([PART_RETRIES_MS[0], 60_000, PART_RETRIES_MS[2]])
  })

  test('one that never arrives ends it; a refusal is not tried again, and nothing more is sent', async () => {
    const never = platform(8, () => { throw down() })
    await expect(uploadCode(never.deps, { orgId: 'org', projectId: 'p1' }, file(8), VALUES)).rejects.toMatchObject({ code: 'network' })
    expect(never.tries.get(1)).toBe(PART_RETRIES_MS.length + 1)
    const refused = platform(80, (part) => { if (part === 1) throw new PlatformApiError({ code: 'conflict', status: 409, message: 'x', details: { reason: 'not_uploading' } }) })
    await expect(uploadCode(refused.deps, { orgId: 'org', projectId: 'p1' }, file(80), VALUES)).rejects.toMatchObject({ code: 'conflict' })
    expect(refused.tries.get(1)).toBe(1)
    expect(refused.calls.some((c) => c.id === 'specs.codeUploads.complete' || c.id === 'specs.codeImports.delete')).toBe(false)
    expect(refused.calls.filter((c) => c.id === 'specs.codeUploads.part').every((c) => c.options.signal.aborted)).toBe(true)
  })

  test('stopped by the person: new code goes again, the next version of an upload leaves what is there', async () => {
    for (const [to, gone] of [[{ orgId: 'org', projectId: 'p1' }, true], [{ orgId: 'org', importId: 'i1' }, false]] as const) {
      const stop = new AbortController()
      const p = platform(80, () => {
        stop.abort(new DOMException('stopped', 'AbortError'))
        throw new DOMException('stopped', 'AbortError')
      })
      await expect(uploadCode(p.deps, to, file(80), VALUES, { signal: stop.signal })).rejects.toThrow('stopped')
      expect(p.calls.some((c) => c.id === 'specs.codeImports.delete')).toBe(gone)
      expect(p.calls.some((c) => c.id === 'specs.codeUploads.complete')).toBe(false)
    }
  })

  test('stopped before the platform answered that there is new code: it goes again as soon as that answer is there', async () => {
    const p = platform(80)
    const stop = new AbortController()
    const begun: string[] = []
    const platformItself = p.deps.client as unknown as { call(id: string, input: unknown, options?: { signal?: AbortSignal }): Promise<unknown> }
    const client = {
      call: (async (id: string, input: unknown, options?: { signal?: AbortSignal }) => {
        if (id === 'specs.codeUploads.create') {
          stop.abort(new DOMException('stopped', 'AbortError'))
          // as a request that is cut off: the platform has made it, and nobody hears of it
          options?.signal?.throwIfAborted()
        }
        return await platformItself.call(id, input, options)
      }) as never,
    }
    await expect(uploadCode({ ...p.deps, client }, { orgId: 'org', projectId: 'p1' }, file(80), VALUES, { signal: stop.signal, onStarted: (started) => begun.push(started.id) })).rejects.toThrow('stopped')
    expect(p.calls.map((c) => c.id)).toEqual(['specs.codeUploads.create', 'specs.codeImports.delete'])
    expect(begun).toEqual([])
  })

  test('nothing is sent of a file that would be refused', async () => {
    const p = platform(0)
    await expect(uploadCode(p.deps, { orgId: 'org', projectId: 'p1' }, file(0), VALUES)).rejects.toEqual(new UploadPickError('empty'))
    expect(p.calls).toEqual([])
  })
})

describe('words', () => {
  test('how much has arrived, as the percentage it is', () => {
    expect(render(<SendingLine file="shop.zip" percent={42} />)).toContain('42%')
    expect(render(<SendingLine file="shop.zip" percent={100} />)).toContain('shop.zip is uploaded')
  })

  test('every failure an archive can have, every reason a file is left out and every refusal has its own sentence', () => {
    const ofExports = ['not_an_export', 'newer_version', 'damaged', 'too_many_objects', 'archive_files', 'other_database', 'upload_rejected']
    const keys = [...CODE_IMPORT_FAILURES.filter((f) => !ofExports.includes(f)).map((f) => failureWords(f).key), ...CODE_LEFT_OUT_REASONS.map((r) => LEFT_OUT_KEYS[r]), ...Object.values(UPLOAD_PICK_KEYS)]
    expect(new Set(keys).size).toBe(keys.length)
    for (const key of keys) expect([key, typeof words[key]]).toEqual([key, 'string'])
    expect(failureWords(null).key).toBe('specs.uploads.failure.failed')
    // the storage does not get free by itself: "upload it again later" would be refused again
    for (const key of ['specs.uploads.failure.noSpace', 'specs.uploads.failure.noSpace_personalSpace']) expect((enWords as Record<string, string>)[key]).toMatch(/storage has no room .* Free space or change the plan/)
    const api = (code: string, status: number, reason?: string) => uploadProblem(new PlatformApiError({ code: code as never, status, message: 'x', details: reason ? { reason } : undefined })).key
    expect([api('feature_disabled', 403), api('limit_reached', 409), api('conflict', 409, 'import_running'), api('conflict', 409, 'not_uploading'), api('conflict', 409, 'upload_gone'), api('not_found', 404)]).toEqual([
      'specs.uploads.errors.off', 'specs.uploads.errors.limit', 'specs.uploads.errors.running', 'specs.uploads.errors.replaced', 'specs.uploads.errors.replaced', 'specs.project.errors.notFound',
    ])
  })

  test('a file that was not taken says why and which of its files that is about, as text; what is there stays', () => {
    const failed = render(<PendingCode item={{ ...CODE, latest: version(3, { state: 'failed', failure: 'path_outside', failedPath: '../../<b>etc</b>/passwd', code: null, fileName: '<i>x</i>.zip' }) }} />)
    expect(failed).toContain('data-upload-failure="path_outside"')
    expect(failed).toContain('&lt;i&gt;x&lt;/i&gt;.zip was not taken.')
    expect(failed).toContain('would be written outside of the folder')
    expect(failed).toContain('../../&lt;b&gt;etc&lt;/b&gt;/passwd')
    expect(failed).toContain('Version 2 stays as it is.')
    const bomb = render(<PendingCode item={{ current: null, latest: version(1, { state: 'failed', failure: 'too_compressed', code: null }) }} />)
    expect(bomb).toContain(`more than ${CODE_UPLOAD_LIMITS.growth} times larger`)
    expect(bomb).not.toContain('stays as it is')
    expect(bomb).not.toContain('data-upload-failed-path')
  })

  test('the form speaks of a version before only when there is one: the first archive may have been refused', () => {
    const said = (first: boolean, item?: Pick<CodeImport, 'current'>) => { const { title, intro } = uploadFormWords(first, item); return [words[title], words[intro]] }
    expect(said(true)).toEqual(['Upload code', words['specs.uploads.form.intro']])
    expect(said(false, CODE)).toEqual(['Upload the next version of {{name}}', words['specs.uploads.form.introNext']])
    expect(said(false, { current: null })).toEqual(['Upload the file of {{name}} again', words['specs.uploads.form.intro']])
  })

  test('one on its way, being read, and one this page sends itself', () => {
    const at = (state: 'uploading' | 'processing', sending = false) => render(<PendingCode item={{ ...CODE, latest: version(3, { state, code: null }) }} sending={sending} />)
    expect(at('processing')).toContain('shop-3.zip is being read.')
    expect(at('uploading')).toContain('The upload of shop-3.zip is not finished.')
    expect(at('uploading', true)).toBe('')
    expect(render(<PendingCode item={CODE} />)).toBe('')
  })

  test('the name it has in documents and lists, which its own name does not tell when it is Chinese; none before a version is ready', () => {
    const at = (fullName: string | null) => render(<UploadFullName item={{ fullName }} />)
    expect(at('upload/code-2')).toContain('Documents and answers name it')
    expect(at('upload/code-2')).toContain('data-upload-full-name="">upload/code-2</code>')
    expect(at(null)).toBe('')
  })

  test('a version in a line: its number, name and day, the same day in every time zone', () => {
    expect(render(<UploadFacts version={version(2)} />)).toMatch(/Version 2: r2, [^<]*15[^<]*, 1,240 files\./)
    expect(render(<UploadFacts version={version(1, { code: { ...version(1).code!, files: 1 } })} />)).toContain(', 1 file.')
    // a link in the archive is a file of the version, as in the list below it
    expect(render(<UploadFacts version={version(1, { code: { ...version(1).code!, files: 1, links: 1 } })} />)).toContain(', 2 files.')
    expect(render(<UploadFacts version={version(3, { code: null, state: 'failed' })} />)).toBe('')
  })
})

describe('versions and addresses', () => {
  const VERSIONS = [version(1), version(4), version(3, { code: null, state: 'failed' }), version(2)]

  test('the newest first; the two newest are compared unless the address names two that are there', () => {
    const ready = readyVersions(VERSIONS)
    expect(ready.map((v) => v.number)).toEqual([4, 2, 1])
    const compared = (from: number | null, to: number | null) => {
      const pair = comparedVersions(ready, { from, to })
      return pair && [pair.from.number, pair.to.number]
    }
    expect(compared(null, null)).toEqual([2, 4])
    expect(compared(1, 4)).toEqual([1, 4])
    expect(compared(4, 1)).toEqual([1, 4])
    expect([compared(1, 1), compared(3, 4), compared(1, null)]).toEqual([[2, 4], [2, 4], [2, 4]])
    expect(comparedVersions(ready.slice(0, 1), { from: null, to: null })).toBeNull()
  })

  test('a tag names a version, and nothing else does', () => {
    expect(['upload-1', 'upload-42', 'upload-0', 'upload-01', 'upload-', 'v1', 'upload-1 ', 'upload-1234567'].map(versionOfTag)).toEqual([1, 42, null, null, null, null, null, null])
  })

  test('uploads among a project\'s imports and repositories', () => {
    expect(uploadsOf([CODE, { ...CODE, kind: 'database' }])).toEqual([CODE])
    expect([{ provider: 'import' as const, fullName: 'upload/shop' }, { provider: 'import' as const, fullName: 'database/shop' }, { provider: 'github' as const, fullName: 'upload/shop' }].map(isUploadedCode)).toEqual([true, false, false])
  })

  test('their page, one of the versions, two compared, and a file at a version', () => {
    expect(matchSpecsRoute(`SHOP/upload/${ID}`)).toEqual({ page: 'uploadedCode', key: 'SHOP', importId: ID })
    for (const rest of ['SHOP/upload', 'SHOP/upload/x', `SHOP/upload/${ID}/x`]) expect(matchSpecsRoute(rest)).toMatchObject({ page: 'notFound' })
    expect(uploadedCodePath('acme', 'SHOP', ID)).toBe(`/o/acme/specs/SHOP/upload/${ID}`)
    expect(uploadedCodePath('acme', 'SHOP', ID, { version: 2, from: 1, to: 2 })).toBe(`/o/acme/specs/SHOP/upload/${ID}?version=2&from=1&to=2`)
    expect(uploadedFilePath('acme', 'SHOP', ID, 'src/a b&c.cs', { commit: 'a'.repeat(40), lines: { from: 3, to: 5 } })).toBe(`/o/acme/specs/SHOP/upload/${ID}?file=src%2Fa+b%26c.cs&commit=${'a'.repeat(40)}#L3-L5`)
  })
})
