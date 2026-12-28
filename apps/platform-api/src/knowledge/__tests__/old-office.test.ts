/**
 * Old Office files (DRD-11, file-readers/old-office.ts): what the bytes are decides what is read; LibreOffice gets a new,
 * locked profile and nothing of this process; what it starts is stopped with it; and a file that hangs or ends without
 * an answer does not touch the next one. A shell script stands in for LibreOffice there, so these run everywhere.
 *
 * The last part runs LibreOffice itself and is skipped where it is not installed whole: each old file gives the same text as
 * the file it was made from, a macro does not run and a linked picture is not asked for. `infra/api/extract-smoke-test.sh`
 * runs it in the extract service's image, where `NEXGILE_OFFICE_IMAGE=1` also shows that a LibreOffice without that
 * profile does ask.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { knowledgeTypeOfName } from '@nexgile/platform-client'
import { fileKind } from '@nexgile/file-readers/file-kind'
import { OFFICE_PROFILE } from '@nexgile/file-readers/office-profile'
import { ExtractError, processExtractor } from '../extractor.ts'
import { linkedPicture, macroFile, OLD_FILES, OLD_OFFICE } from '@nexgile/file-readers/testing/old-office-files'
import { p, wordFile } from '@nexgile/file-readers/testing/word-file'

const DOC = 'application/msword'
const XLS = 'application/vnd.ms-excel'
const PPT = 'application/vnd.ms-powerpoint'
const old = (name: string) => new Uint8Array(readFileSync(join(OLD_OFFICE, name)))
const bytesOf = (text: string) => new TextEncoder().encode(text)
const office = Bun.which('soffice')
/** Writer, Calc and Impress: some machines have Writer alone. */
const wholeOffice = office !== null && ['libswlo.so', 'libsclo.so', 'libsdlo.so'].every((part) => existsSync(join(dirname(realpathSync(office)), part)))

const extractor = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })
const reasonOf = (work: Promise<unknown>) => work.then(() => 'read', (err: unknown) => (err instanceof ExtractError ? err.reason : String(err)))

test('what a file is, by its bytes', () => {
  expect(['terms.doc', 'rates.xls', 'roadmap.ppt', 'terms.rtf', 'terms.odt', 'rates.ods', 'roadmap.odp'].map((name) => fileKind(old(name)))).toEqual(['ole', 'ole', 'ole', 'rtf', 'odt', 'ods', 'odp'])
  expect(OLD_FILES.map(({ make }) => fileKind(make()))).toEqual(['docx', 'xlsx', 'pptx'])
  expect(fileKind(new Uint8Array([0xdb, 0xa5, 0x2d, 0x00, 1]))).toBe('word-2')
  expect(fileKind(new Uint8Array([0x09, 0x04, 0x06, 0x00, 0, 0]))).toBe('biff')
  const texts: Array<[string, ReturnType<typeof fileKind>]> = [
    ['\ufeff<?xml version="1.0"?>\n<?mso-application progid="Word.Document"?><w:wordDocument/>', 'word-xml'],
    ['<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"/>', 'excel-xml'],
    ['Date: Mon, 5 Jan 2026 10:00:00 +0000\r\nMIME-Version: 1.0\r\nContent-Type: multipart/related\r\n\r\n', 'web-archive'],
    ['<html xmlns:o="x"><table><tr><td>1</td></tr></table></html>', 'html'],
    ['Country\tLimit\nFrance\t200\n', 'table-text'],
    ['Country;Limit\nFrance;200\n', 'table-text'],
    ['Only one line; with a semicolon', null],
    ['Some text.\nAnd more of it.', null],
    ['', null],
  ]
  for (const [text, kind] of texts) expect([text, fileKind(bytesOf(text))]).toEqual([text, kind])
  expect(fileKind(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]))).toBeNull()
})

describe('files that need no LibreOffice', () => {
  const noOffice = processExtractor({ timeoutMs: 30_000, maxChars: 2_000_000, maxRssMb: 1024 })
  const read = async (bytes: Uint8Array, type: string) => (await noOffice.extract(bytes, type)).markdown

  test('a new file under an old name, a page and a table of text named .xls, a web archive named .doc', async () => {
    expect(await read(wordFile({ body: p('A new file.') }), DOC)).toBe('A new file.')
    expect(await read(bytesOf('<html><table><tr><th>Country</th></tr><tr><td>France</td></tr></table></html>'), XLS)).toBe('| Country |\n| --- |\n| France |')
    expect(await read(bytesOf('Country\tLimit\nFrance\t200\n'), XLS)).toContain('France')
    const archive = ['Date: Mon, 5 Jan 2026 10:00:00 +0000', 'MIME-Version: 1.0', 'Content-Type: multipart/related; boundary="x"', '', '--x', 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '', '<html><body><h1>R=C3=BCckgabe</h1></body></html>', '--x--', '']
    expect(await read(bytesOf(archive.join('\r\n')), DOC)).toBe('# Rückgabe')
  }, 30_000)

  test('bytes of something else fail, before LibreOffice would show them as text', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])
    // a workbook called .doc and a page called .ppt too
    const wrong: Array<[Uint8Array, string]> = [[png, DOC], [bytesOf('Just some text.'), DOC], [old('rates.xls'), DOC], [old('terms.doc'), PPT], [old('terms.odt'), XLS], [bytesOf('<html></html>'), PPT], [new Uint8Array(0), XLS]]
    expect(await Promise.all(wrong.map(([bytes, type]) => reasonOf(noOffice.extract(bytes, type))))).toEqual(wrong.map(() => 'convert_error'))
  }, 30_000)
})

describe.skipIf(process.platform === 'win32')('how LibreOffice is run', () => {
  const before = process.env.PATH
  let dir = ''
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'fake-office-'))
    mkdirSync(join(dir, 'bin'))
    process.env.PATH = `${join(dir, 'bin')}${delimiter}${before}`
  })
  afterAll(() => {
    process.env.PATH = before
    rmSync(dir, { recursive: true, force: true })
  })
  /** What `soffice` does from now on; `$OUT` is the file it is asked for. */
  const officeDoes = (script: string) => {
    writeFileSync(join(dir, 'bin', 'soffice'), `#!/bin/sh\nfor last; do :; done\nOUT="$(dirname "$last")/out/file.docx"; mkdir -p "$(dirname "$OUT")"\n${script}\n`)
    chmodSync(join(dir, 'bin', 'soffice'), 0o755)
  }
  /** The processes started with these arguments. */
  const running = (...args: string[]) =>
    readdirSync('/proc').filter((pid) => {
      try {
        return /^\d+$/.test(pid) && readFileSync(`/proc/${pid}/cmdline`, 'utf8') === `${args.join('\0')}\0`
      } catch {
        return false
      }
    })

  test('with a new profile that holds only the settings, and no variable of this process', async () => {
    writeFileSync(join(dir, 'answer.docx'), wordFile({ body: p('From LibreOffice.') }))
    officeDoes(`printf '%s\\n' "$@" > ${dir}/args; env | cut -d= -f1 | sort > ${dir}/env; cp -r "\${1#-env:UserInstallation=file://}" ${dir}/profile; cp ${dir}/answer.docx "$OUT"`)
    expect((await extractor.extract(old('terms.doc'), DOC)).markdown).toBe('From LibreOffice.')
    const args = readFileSync(join(dir, 'args'), 'utf8').trim().split('\n')
    expect(args.slice(1, 8)).toEqual(['--headless', '--nologo', '--norestore', '--nodefault', '--nolockcheck', '--convert-to', 'docx'])
    expect(args.at(-1)).toEndWith('/file.doc')
    expect(readdirSync(join(dir, 'profile'), { recursive: true }).sort()).toEqual(['user', 'user/registrymodifications.xcu'])
    expect(readFileSync(join(dir, 'profile', 'user', 'registrymodifications.xcu'), 'utf8')).toBe(OFFICE_PROFILE)
    const names = readFileSync(join(dir, 'env'), 'utf8').trim().split('\n')
    // the shell adds PWD and its own
    expect(names.filter((name) => !['PWD', 'OLDPWD', 'SHLVL', '_', 'OUT'].includes(name))).toEqual(['HOME', 'PATH', 'TMPDIR'])
    // nothing of it stays behind
    expect(existsSync(new URL(args[0]!.slice('-env:UserInstallation='.length)))).toBe(false)
  }, 30_000)

  test('a conversion that hangs is stopped at the time limit with all that it started, and the next file converts', async () => {
    const quick = processExtractor({ timeoutMs: 2_000, maxChars: 2_000_000, maxRssMb: 1024 })
    officeDoes('sleep 7123 & sleep 7123')
    const started = performance.now()
    expect(await reasonOf(quick.extract(old('terms.doc'), DOC))).toBe('timeout')
    expect(performance.now() - started).toBeLessThan(10_000)
    if (process.platform === 'linux') expect(running('sleep', '7123')).toEqual([])
    officeDoes(`cp ${dir}/answer.docx "$OUT"`)
    expect((await extractor.extract(old('terms.doc'), DOC)).markdown).toBe('From LibreOffice.')
  }, 30_000)

  test('a LibreOffice that ends without a file or with one that is damaged is convert_error', async () => {
    officeDoes('exit 0')
    expect(await reasonOf(extractor.extract(old('terms.doc'), DOC))).toBe('convert_error')
    officeDoes('echo no zip > "$OUT"')
    expect(await reasonOf(extractor.extract(old('terms.doc'), DOC))).toBe('convert_error')
  }, 30_000)

  test.skipIf(process.platform !== 'linux')('its memory counts for the limit of the converter', async () => {
    const small = processExtractor({ timeoutMs: 20_000, maxChars: 2_000_000, maxRssMb: 400 })
    officeDoes(`exec ${process.execPath} -e "const all = []; for (let i = 0; i < 40; i++) { all.push(Buffer.alloc(20_000_000, 1)); await Bun.sleep(50) }; await Bun.sleep(9000)"`)
    expect(await reasonOf(small.extract(old('terms.doc'), DOC))).toBe('too_large')
  }, 30_000)
})

describe.skipIf(!wholeOffice)('LibreOffice itself', () => {
  for (const { from, make, old: names } of OLD_FILES) {
    test(`${names.join(', ')}: the same text and the same report as ${from}`, async () => {
      const modern = await extractor.extract(make(), knowledgeTypeOfName(from)!)
      expect(modern.markdown.length).toBeGreaterThan(100)
      for (const name of names) {
        const { markdown, report } = await extractor.extract(old(name), knowledgeTypeOfName(name)!)
        expect({ name, markdown, report }).toEqual({ name, markdown: modern.markdown, report: modern.report })
      }
    }, 120_000)
  }

  test('a table, a struck sentence and an open change of a .doc file; the hidden sheet of an .xls file', async () => {
    const terms = await extractor.extract(old('terms.doc'), DOC)
    expect(terms.markdown).toContain('| Team | 2 days | Weekdays only. / Not on public holidays. |')
    expect(terms.markdown).toContain('~~Refunds within 14 days.~~ (removed) Refunds within 30 days')
    expect(terms.markdown).toContain('We answer within [deleted: 2 days][inserted: 5 days].')
    const rates = await extractor.extract(old('rates.xls'), XLS)
    expect(rates.markdown).toContain('## Hidden sheet: Rates 2025\n\nThis sheet is hidden in Excel and may be out of date.')
    expect(rates.report.map((n) => n.code)).toEqual(['hidden_sheets', 'hidden_cells'])
  }, 120_000)

  test('a macro that would write a file when the document opens leaves none', async () => {
    const target = join(tmpdir(), `nexgile-macro-${process.pid}.txt`)
    expect((await extractor.extract(macroFile(target), 'application/vnd.oasis.opendocument.text')).markdown).toBe('The text beside the macro.')
    expect(existsSync(target)).toBe(false)
  }, 120_000)

  test('a picture that is only linked is not asked for, and the text beside it is read', async () => {
    const asked: string[] = []
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (req) => (asked.push(`${req.method} ${new URL(req.url).pathname}`), new Response('no', { status: 404 })) })
    try {
      const file = linkedPicture(server.port!)
      expect((await extractor.extract(file, DOC)).markdown).toContain('The text beside the picture.')
      expect(asked).toEqual([])
      if (process.env.NEXGILE_OFFICE_IMAGE === '1') {
        // the same file with a profile of LibreOffice's own: it asks, so the test above shows something
        const dir = mkdtempSync(join(tmpdir(), 'open-office-'))
        writeFileSync(join(dir, 'file.doc'), file)
        await Bun.spawn([office!, `-env:UserInstallation=${pathToFileURL(join(dir, 'profile'))}`, '--headless', '--convert-to', 'docx', '--outdir', join(dir, 'out'), join(dir, 'file.doc')], { stdout: 'ignore', stderr: 'ignore' }).exited
        rmSync(dir, { recursive: true, force: true })
        expect(asked.some((request) => request.endsWith('/linked.png'))).toBe(true)
      }
    } finally {
      void server.stop(true)
    }
  }, 120_000)

  test('two files at once do not disturb each other; a damaged one fails alone', async () => {
    const [terms, rates, damaged] = await Promise.all([extractor.extract(old('terms.doc'), DOC), extractor.extract(old('rates.xls'), XLS), reasonOf(extractor.extract(old('terms.doc').slice(0, 3_000), DOC))])
    expect(terms.markdown).toContain('# Refunds')
    expect(rates.markdown).toContain('## Rates')
    expect(damaged).toBe('convert_error')
  }, 120_000)
})
