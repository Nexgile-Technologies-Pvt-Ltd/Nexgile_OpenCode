/**
 * CIX-6: a made-up bank on a mainframe and an IBM i (`infra/dev/fixtures/bank-demo`) in the index: its paragraphs, steps,
 * procedures and labels are found at their lines, the numbers of the cards never, and a member of a library is what its
 * first lines say.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CodebaseIndex, searchKeptIndex, type CodebaseSearchHit } from '../codebase-index.ts'
import { Members } from '../members.ts'
import { contentFactsOf, RepositoryRules } from '../repository-rules.ts'
import { onMainframe } from './on-mainframe.ts'

const BANK = join(import.meta.dir, '../../../../../infra/dev/fixtures/bank-demo')

let root: string
let cacheDir: string
const indexes: CodebaseIndex[] = []

function open(options: ConstructorParameters<typeof CodebaseIndex>[1] = {}) {
  const index = new CodebaseIndex(root, { watch: false, cacheDir: null, tracked: true, ...options })
  indexes.push(index)
  return index
}
function write(rel: string, content: string | Uint8Array) {
  mkdirSync(dirname(join(root, rel)), { recursive: true })
  writeFileSync(join(root, rel), content)
}
const tracked = () => (readdirSync(root, { recursive: true, withFileTypes: true }))
  .filter(e => e.isFile())
  .map(e => join(e.parentPath, e.name).slice(root.length + 1).replaceAll('\\', '/'))
  .sort()
  .map(path => ({ path, size: statSync(join(root, path)).size }))
const best = (hits: readonly CodebaseSearchHit[]) => hits.reduce((a, b) => (b.score > a.score ? b : a))
const lineOf = (path: string, needle: string): number => {
  const text = readFileSync(join(root, path), 'latin1')
  return text.slice(0, text.indexOf(needle)).split('\n').length
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'bank-index-'))
  cacheDir = mkdtempSync(join(tmpdir(), 'bank-cache-'))
  cpSync(BANK, root, { recursive: true })
})
afterEach(() => {
  for (const index of indexes.splice(0)) index.dispose()
  rmSync(root, { recursive: true, force: true })
  rmSync(cacheDir, { recursive: true, force: true })
})

describe('a bank on a mainframe', () => {
  it('a paragraph is found by its name, at its own line and not where it is performed', async () => {
    const index = open()
    for (const query of ['2100-CALC-INTEREST', 'where is 2100-CALC-INTEREST', '2100-calc-interest']) {
      const hit = best((await index.search(query, { excerpt: 5 })).hits)
      expect(hit).toMatchObject({ path: 'cobol/INTCALC.cbl', line: 43 })
      expect(hit.symbols).toContain('2100-CALC-INTEREST')
    }
    expect(lineOf('cobol/INTCALC.cbl', '2100-CALC-INTEREST. ')).toBe(43)
    expect((await index.searchSymbols('2100-CALC-INTEREST'))[0]).toMatchObject({ kind: 'paragraph', path: 'cobol/INTCALC.cbl', line: 43 })
    // and by words of its rule
    expect(best((await index.search('savings account bonus on the rate from 50000')).hits).path).toBe('cobol/INTCALC.cbl')
  })

  it('a name joined with hyphens is one name: a paragraph before it with the same words is not taken for it', async () => {
    write('cobol/RATES.cbl', '       IDENTIFICATION DIVISION.\n       PROGRAM-ID. RATES.\n       PROCEDURE DIVISION.\n       LOAD-RATE-TABLE.\n           CONTINUE.\n       LOAD-TABLE.\n           GOBACK.\n')
    const index = open()
    expect(best((await index.search('LOAD-TABLE', { excerpt: 3 })).hits)).toMatchObject({ path: 'cobol/RATES.cbl', line: 6 })
    expect(best((await index.search('what does LOAD-TABLE, and when?', { excerpt: 3 })).hits)).toMatchObject({ path: 'cobol/RATES.cbl', line: 6 })
  })

  it('the numbers of the cards are no words, of no language', async () => {
    const index = open({ cacheDir })
    await index.ensureReady()
    await index.save()
    // columns 73 to 80 of COBOL, JCL, assembler and BMS, and columns 1 to 6 of COBOL
    for (const number of ['INTC0430', 'FEEC0230', 'NIGH0030', 'DATE0140', 'ACMP0040', '004300', '002300']) {
      const text = tracked().filter(f => readFileSync(join(root, f.path), 'latin1').includes(number))
      expect([number, text.length > 0]).toEqual([number, true])
      expect([number, (await index.search(number)).hits.map(h => h.path)]).toEqual([number, []])
      expect([number, (await searchKeptIndex(cacheDir, root, number, {}))!.hits.map(h => h.path)]).toEqual([number, []])
    }
    // the text shown is the file's own, numbers and all
    expect(best((await index.search('2100-CALC-INTEREST')).hits).text).toContain('INTC0430')
  })

  it('the line shown first is the one with a word of the question, not one whose card has its number', async () => {
    write('docs/cards.md', 'The card INTC0430 is worn out.\n')
    const index = open()
    const at = lineOf('cobol/INTCALC.cbl', 'ROUNDED')
    const { hits } = await index.search('INTC0430 rounded', { excerpt: 3 })
    expect(hits.filter(h => h.path !== 'docs/cards.md').map(h => [h.path, h.line])).toEqual([['cobol/INTCALC.cbl', at]])
    expect(at).toBeGreaterThan(43)
  })

  it('a member without an extension is COBOL by its first lines, and is searched and counted', async () => {
    const index = open()
    expect((await index.searchSymbols('2000-TAKE-FEE'))[0]).toMatchObject({ kind: 'paragraph', path: 'cobol/FEECHECK', line: 21 })
    expect((await index.searchSymbols('FEECHECK')).map(s => [s.kind, s.path])).toContainEqual(['program', 'cobol/FEECHECK'])
    expect(index.has('cobol/FEECHECK')).toBe(true)
    const files = tracked()
    const left = await index.leftOut(files)
    expect(left).toEqual({ files: 0, groups: [], asText: [{ label: 'Assembler', files: 2 }] })
    expect(index.status().fileCount).toBe(files.length)
  })

  it('a job is found by its step and by the program the step runs', async () => {
    const index = open()
    expect((await index.searchSymbols('NIGHTPAY')).map(s => [s.kind, s.path, s.line])).toContainEqual(['job', 'jcl/NIGHTPAY.jcl', 1])
    const where = async (query: string) => (await index.search(query, { maxHits: 12 })).hits
    const runs = async (program: string) => (await where(program)).flatMap(h => h.symbols.filter(s => /=|\(/.test(s) && s.includes(program)).map(s => [h.path, s]))
    expect(await runs('INTCALC')).toEqual([['jcl/NIGHTPAY.jcl', 'INTEREST (NIGHTPAY): PGM=INTCALC']])
    // a program that runs under TSO is named in the step's input
    expect(await runs('FEECHECK')).toEqual([['jcl/NIGHTPAY.jcl', 'FEES (NIGHTPAY): PGM=IKJEFT01, RUN PROGRAM(FEECHECK)']])
    // the program itself comes first
    expect(best(await where('INTCALC'))).toMatchObject({ path: 'cobol/INTCALC.cbl' })
    expect(best(await where('FEECHECK'))).toMatchObject({ path: 'cobol/FEECHECK' })
    expect((await index.searchSymbols('INTCALC'))[0]).toMatchObject({ kind: 'program', path: 'cobol/INTCALC.cbl', line: 2 })
  })

  it('PL/I, RPG, CL, assembler, screens and their members are found by the names in them', async () => {
    const index = open()
    await index.ensureReady()
    const kinds = async (name: string) => (await index.searchSymbols(name)).map(s => `${s.kind} ${s.path}`)
    expect(await kinds('STMTPRT')).toContain('program pli/STMTPRT.pli')
    expect(await kinds('PRINT_STATEMENT')).toContain('procedure pli/STMTPRT.pli')
    expect(await kinds('MOVEMENT_RECORD')).toContain('record pli/MOVEMENT.inc')
    expect(await kinds('loanRate')).toContain('procedure rpg/LOANRATE.rpgle')
    expect(await kinds('DATECONV')).toContain('section asm/DATECONV.asm')
    expect(await kinds('LEAPDAY')).toContain('label asm/DATECONV.asm')
    expect(await kinds('SAVEREGS')).toContain('macro asm/SAVEREGS.mac')
    expect(await kinds('ACCTMAP')).toContain('map bms/ACCTMAP.bms')
  })

  it('platform-api comes to the same from the list of files and the report', async () => {
    write('data/PAYROLL', 'a list of names\n')
    write('tools/build.mac', 'macroScript Build category:"Tools" ( print "a" )\n')
    write('asm/ROUNDUP', 'ROUNDUP  CSECT\n         BR    14\n         END\n')
    const index = open()
    await index.ensureReady()
    const files = tracked()
    const { report, cut } = index.contentReport(files, 100)
    expect(cut).toBe(false)
    expect(report).toEqual({ member: ['cobol/FEECHECK', 'dds/'], names_only: ['asm/ROUNDUP'], unknown_type: ['tools/'] })
    const rules = new RepositoryRules({ files: files.map(f => f.path), content: contentFactsOf(report) })
    expect(files.filter(f => rules.verdict(f.path, f.size).verdict === 'indexed').map(f => f.path)).toEqual(files.filter(f => index.has(f.path)).map(f => f.path))
    expect(files.filter(f => !index.has(f.path)).map(f => f.path)).toEqual(['data/PAYROLL', 'tools/build.mac'])
    expect((await index.leftOut(files)).groups).toEqual([{ reason: 'unknown_type', label: '', files: 1 }, { reason: 'unknown_type', label: '.mac', files: 1 }])
    expect((await index.leftOut(files)).asText).toEqual([{ label: 'Assembler', files: 3 }])
  })

  it('without recognition by content (`specs.code_rules` off) a member is a file of an unknown type, as before', async () => {
    const index = open({ codeRules: { choices: [], off: true } })
    await index.ensureReady()
    expect(index.has('cobol/FEECHECK')).toBe(false)
    expect(index.has('cobol/INTCALC.cbl')).toBe(true)
    expect(index.contentReport(tracked(), 100).report.member).toBeUndefined()
  })
})

describe('members that change', () => {
  it('a file that becomes a member comes in, one that is none any more goes, and one that is deleted is forgotten', async () => {
    write('cobol/NOTES', 'to do\n')
    const index = open()
    await index.ensureReady()
    expect([index.has('cobol/NOTES'), index.has('cobol/FEECHECK')]).toEqual([false, true])
    write('cobol/NOTES', '       IDENTIFICATION DIVISION.\n       PROGRAM-ID. NOTES.\n       PROCEDURE DIVISION.\n       0100-REMIND.\n           GOBACK.\n')
    write('cobol/FEECHECK', 'moved to the library of the new release, see the wiki\n')
    await index.refresh()
    expect([index.has('cobol/NOTES'), index.has('cobol/FEECHECK')]).toEqual([true, false])
    expect((await index.searchSymbols('0100-REMIND'))[0]).toMatchObject({ path: 'cobol/NOTES', line: 4 })
    expect((await index.search('2000-TAKE-FEE')).hits.filter(h => h.path === 'cobol/FEECHECK')).toEqual([])
    rmSync(join(root, 'cobol/NOTES'))
    await index.refresh()
    expect(index.has('cobol/NOTES')).toBe(false)
    // a screen of IBM i has a name that pictures have too, so the report names it as well
    expect(index.contentReport(tracked(), 100).report.member).toEqual(['dds/'])
  })

  it('a change that is watched is looked at by itself: the file is a member from then on, or is none any more', async () => {
    write('cobol/NOTES', 'to do\n')
    const index = open({ watch: true, watchDebounceMs: 50 })
    await index.ensureReady()
    expect([index.has('cobol/NOTES'), index.has('cobol/FEECHECK')]).toEqual([false, true])
    const checks = spyOn(index, 'refresh')
    write('cobol/NOTES', '       IDENTIFICATION DIVISION.\n       PROGRAM-ID. NOTES.\n')
    write('cobol/FEECHECK', 'moved to the library of the new release, see the wiki\n')
    for (let i = 0; i < 100 && !(index.has('cobol/NOTES') && !index.has('cobol/FEECHECK')); i++) await Bun.sleep(20)
    expect([index.has('cobol/NOTES'), index.has('cobol/FEECHECK')]).toEqual([true, false])
    expect(checks).not.toHaveBeenCalled()
  })

  it('a file that is gone is not kept in mind', async () => {
    const members = new Members(root)
    await members.look('cobol/FEECHECK', undefined)
    await members.look('cobol/INTCALC.cbl', undefined)
    expect([members.reasonOf('cobol/FEECHECK'), members.reasonOf('cobol/INTCALC.cbl')]).toEqual(['member', undefined])
    members.keepOnly(new Set(['cobol/FEECHECK']))
    expect(members.reasonOf('cobol/FEECHECK')).toBe('member')
    members.keepOnly(new Set())
    expect(members.reasonOf('cobol/FEECHECK')).toBeUndefined()
  })

  it('the kept copy knows the members after a restart without reading them again', async () => {
    const first = open({ cacheDir })
    await first.ensureReady()
    await first.save()
    const second = open({ cacheDir })
    await second.ensureReady()
    expect(second.filesRead).toBe(0)
    expect(second.has('cobol/FEECHECK')).toBe(true)
    expect((await second.searchSymbols('2000-TAKE-FEE'))[0]).toMatchObject({ path: 'cobol/FEECHECK' })
    expect(second.contentReport(tracked(), 100).report.member).toEqual(['cobol/FEECHECK', 'dds/'])
  })

  it('a member in code page 1141 is told by its text, shows its umlauts, and is found by them', async () => {
    write('cobol/GEBUEHR', onMainframe('       IDENTIFICATION DIVISION.\n       PROGRAM-ID. GEBUEHR.\n      * ÜBERWEISUNGEN ÜBER 1000 KOSTEN EINE GEBÜHR.\n       PROCEDURE DIVISION.\n       0100-GEBUEHR-PRUEFEN.\n           GOBACK.\n'))
    const index = open()
    await index.ensureReady()
    // nobody said which code page it is: it is no text
    expect(index.has('cobol/GEBUEHR')).toBe(false)
    expect(index.setCodeRules({ choices: [], codePage: 'ibm1141' })).toBe(true)
    await index.refresh()
    const hit = best((await index.search('Überweisungen Gebühr')).hits)
    expect(hit.path).toBe('cobol/GEBUEHR')
    expect(hit.text).toContain('* ÜBERWEISUNGEN ÜBER 1000 KOSTEN EINE GEBÜHR.')
    expect((await index.searchSymbols('0100-GEBUEHR-PRUEFEN'))[0]).toMatchObject({ kind: 'paragraph', line: 5 })
    // and the members in plain text beside it are still what they were
    expect(index.has('cobol/FEECHECK')).toBe(true)
    index.setCodeRules({ choices: [] })
    await index.refresh()
    expect(index.has('cobol/GEBUEHR')).toBe(false)
  })
})
