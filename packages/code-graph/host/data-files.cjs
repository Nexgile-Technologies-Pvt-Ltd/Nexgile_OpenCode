/**
 * What the steps of batch jobs do with their data files, for `uses.cjs` and `jobs.cjs`.
 *
 * The engine takes it from the DISP of a DD card, and that only says who else may have the file meanwhile: a program that
 * is given a file with `DISP=SHR` may well rewrite it. So the program is asked: its `SELECT … ASSIGN TO` says by which DD
 * card it knows a file, and its `OPEN` whether it reads or changes it. The programs that it calls run in the same step and
 * have the same cards. Of the system's programs that have no source, those that copy and sort are known here.
 *
 * COBOL only. A name that is made up while the program runs, and a SELECT or an OPEN in a copy member, are not seen: for
 * these the DISP goes on to count.
 *
 * Names, files and lines only, never source.
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')

/** Reading programs and jobs. */
const MAX_FILES = 2_000
const MAX_BYTES = 4 * 1024 * 1024
const MAX_MS = 2_000
/** Programs that one step comes to through calls, and how far. */
const MAX_PROGRAMS = 200
const MAX_DEPTH = 6

const READS = { reads: true, writes: false }
const WRITES = { reads: false, writes: true }
const BOTH = { reads: true, writes: true }
const either = (a, b) => ({ reads: a.reads || b.reads, writes: a.writes || b.writes })
const MODES = { 'INPUT': READS, 'OUTPUT': WRITES, 'I-O': BOTH, 'EXTEND': WRITES }
/** What may stand between the files of an OPEN; `READ` only in `SHARING WITH READ ONLY`, elsewhere the next statement begins with it. */
const FILLERS = new Set(['WITH', 'NO', 'REWIND', 'LOCK', 'REVERSED', 'SHARING', 'ALL', 'OTHER', 'ONLY'])
const TOKEN = /"[^"\n]*"|'[^'\n]*'|[A-Za-z0-9$#@](?:[\w$#@-]*[\w$#@])?|\./g

/** The cards that say nothing of what is in the file: every sort has a SORTIN. */
const SYSTEM_CARD = /^(?:SYS|SORT|DFH|STEPLIB$|JOBLIB$)/i
const COPIERS = new Set(['IEBGENER', 'ICEGENER', 'SORTGENR', 'IEBCOPY'])
const SORTERS = new Set(['SORT', 'ICEMAN', 'DFSORT', 'SYNCSORT', 'ICETOOL'])

const lower = text => text.toLowerCase()

/** The columns that hold COBOL: without the numbers before it, what stands behind it, and comments. */
function linesOf(text) {
  const free = />>\s*SOURCE\s+(?:FORMAT\s+)?(?:IS\s+)?FREE/i.test(text) || /^ {0,6}(?:IDENTIFICATION|ID)\s+DIVISION/im.test(text)
  return text.split('\n').map(line => {
    if (free) return line.replace(/\*>.*$/, '')
    const wide = line.includes('\t') ? line.replace(/\t/g, '        ') : line
    return /[*/]/.test(wide[6] ?? '') ? '' : wide.slice(7, 72).replace(/\*>.*$/, '')
  })
}

/**
 * The files that a COBOL program opens: `{ card, how, line }`, in the order of the text. `card` is the DD card's name in
 * small letters, `how` is `{ reads, writes }`.
 */
function openedIn(text) {
  const cards = new Map()
  const opened = []
  let part = ''
  /** `SELECT` of the file control: the file's name, and whether ASSIGN was read. */
  let select = null
  /** The list of files that is being read: how they are opened. */
  let how = null
  let sorting = false
  let before = ''
  linesOf(text).forEach((line, index) => {
    for (const [token] of line.matchAll(TOKEN)) {
      const word = token.toUpperCase()
      const isShared = word === 'READ' && (before === 'SHARING' || before === 'WITH')
      before = word
      if (word === 'FILE-CONTROL') { part = 'files'; continue }
      if (word === 'DATA' || word === 'PROCEDURE') {
        // a word of the language: no file or paragraph has this name
        part = word === 'PROCEDURE' ? 'code' : part === 'code' ? part : 'data'
        select = null
        continue
      }
      if (part === 'files') {
        if (word === '.') select = null
        else if (word === 'SELECT') select = { file: null, assigned: false }
        else if (select && !select.file) { if (word !== 'OPTIONAL') select.file = word }
        else if (select && word === 'ASSIGN') select.assigned = true
        else if (select?.assigned) {
          if (word === 'TO' || word === 'EXTERNAL') continue
          // the name is in a field, known when it runs
          if (word !== 'USING' && word !== 'DYNAMIC') {
            // `UT-S-PAYFILE`, `AS-PAYFILE`, `"PAYFILE"`: the card is the last part
            const card = /^["']/.test(token) ? token.slice(1, -1).split(/[\\/]/).pop() : token
            cards.set(select.file, lower(card.split('-').pop()))
          }
          select = null
        }
        continue
      }
      if (part !== 'code') continue
      if (word === 'OPEN') { how = 'open'; sorting = false; continue }
      if (word === 'SORT' || word === 'MERGE') { how = null; sorting = true; continue }
      if (word === '.') { how = null; sorting = false; continue }
      if (sorting && (word === 'USING' || word === 'GIVING')) { how = word === 'USING' ? READS : WRITES; continue }
      if (how === null) continue
      if (!sorting && MODES[word]) how = MODES[word]
      else if (cards.has(word)) { if (how !== 'open') opened.push({ card: cards.get(word), how, line: index + 1 }) }
      else if (!FILLERS.has(word) && !isShared) {
        // The next statement began. After the files of USING a SORT may go on to its GIVING
        if (how === WRITES) sorting = false
        how = null
      }
    }
  })
  return opened
}

/** What a step of the system's programs does: by card, or null for what is not known. */
function bySystemProgram(name, text) {
  if (COPIERS.has(name)) return card => (card === 'sysut1' ? READS : card === 'sysut2' ? WRITES : null)
  if (SORTERS.has(name)) return card => (/^sortin\d*$/.test(card) ? READS : card === 'sortout' || card.startsWith('sortof') ? WRITES : null)
  if (name !== 'IDCAMS') return null
  const cards = new Map()
  for (const [, word, card] of text.matchAll(/\b(INFILE|IFILE|OUTFILE|OFILE)\s*\(\s*([\w$#@]+)/gi)) {
    const how = word[0].toUpperCase() === 'I' ? READS : WRITES
    cards.set(lower(card), either(how, cards.get(lower(card)) ?? how))
  }
  return card => cards.get(card) ?? null
}

/** `reader` is that of `uses.cjs`. What is in a hidden file is neither read nor said. */
function dataFiles({ graph, db, seen, textOf: textElsewhere }, view) {
  const until = Date.now() + MAX_MS
  let cut = false
  let root = null
  try { root = fs.realpathSync(view) } catch { /* the folder is gone: the cards alone count */ }
  const read = new Map()
  const textOf = file => {
    if (read.has(file)) return read.get(file)
    let text = null
    if (root === null && !textElsewhere) return null
    if (read.size >= MAX_FILES || Date.now() > until) cut = true
    else if (textElsewhere) {
      const all = textElsewhere(file)
      if (all !== null && Buffer.byteLength(all) > MAX_BYTES) cut = true
      else text = all
    } else {
      try {
        const at = fs.realpathSync(path.join(root, file))
        if (path.relative(root, at).startsWith('..') || fs.statSync(at).size > MAX_BYTES) cut = true
        else text = fs.readFileSync(at, 'utf8')
      } catch { /* gone since the graph was built */ }
    }
    read.set(file, text)
    return text
  }

  const programs = new Map()
  /** The files that a program opens itself. */
  const opens = node => {
    if (!programs.has(node.id)) {
      const text = textOf(node.filePath)
      // several programs may stand in one file, one after another
      programs.set(node.id, text === null ? [] : openedIn(text).filter(one => one.line >= node.startLine && one.line <= Math.max(node.endLine, node.startLine)))
    }
    return programs.get(node.id)
  }

  const callees = new Map()
  /** The COBOL programs that `node` calls. */
  const callsOf = node => {
    if (!callees.has(node.id)) {
      const parts = [node.id, ...graph.getOutgoingEdgesFrom([node.id], ['contains']).map(link => link.target)]
      callees.set(node.id, targetsOf(parts, 'calls').filter(other => other.kind === 'module' && other.language === 'cobol' && seen(other)))
    }
    return callees.get(node.id)
  }

  const targetsOf = (ids, kind) => [...graph.getNodesByIds([...new Set(graph.getOutgoingEdgesFrom(ids, [kind]).map(link => link.target))]).values()]
  const NOTHING = { programs: [], how: () => null }
  const known = new Map()
  /**
   * What runs in a step: `programs`, those that open a file with `{ node, card, how, line }`, and `how(card)`, what they do
   * with a card's file: `{ reads, writes }`, or null when nobody says. A card that takes the place of one in a procedure is
   * for what runs in that procedure's step, `procStep`.
   */
  const inStep = (step, { override = false, procStep = '' } = {}) => {
    if (override) {
      const procedures = targetsOf([step.id], 'executes').filter(node => node.language === 'jcl' && node.kind === 'module' && seen(node))
      const inside = targetsOf(procedures.map(node => node.id), 'contains').find(node => node.kind === 'function' && lower(node.name) === lower(String(procStep)))
      return inside ? inStep(inside) : NOTHING
    }
    if (known.has(step.id)) return known.get(step.id)
    const answer = { ...NOTHING, programs: [] }
    known.set(step.id, answer)
    const started = targetsOf([step.id], 'executes').filter(node => node.language === 'cobol' && node.kind === 'module' && seen(node))
    const all = new Map(started.map(node => [node.id, node]))
    for (let level = started, depth = 0; level.length > 0 && depth < MAX_DEPTH && all.size < MAX_PROGRAMS; depth++) {
      level = level.flatMap(callsOf).filter(node => !all.has(node.id) && all.set(node.id, node))
    }
    for (const node of all.values()) for (const one of opens(node)) answer.programs.push({ node, ...one })
    const cards = new Map()
    for (const { card, how } of answer.programs) cards.set(card, either(how, cards.get(card) ?? how))
    let system = null
    for (const { name } of db.prepare("SELECT reference_name AS name FROM unresolved_refs WHERE from_node_id = ? AND status = 'failed' AND reference_kind = 'executes'").all(step.id)) {
      const lines = textOf(step.filePath)?.split('\n').slice(step.startLine - 1, step.endLine) ?? []
      system ??= bySystemProgram(name.toUpperCase(), lines.filter(line => !line.startsWith('//*')).join('\n'))
    }
    answer.how = card => cards.get(lower(card)) ?? system?.(lower(card)) ?? null
    return answer
  }

  return { inStep, get cut() { return cut } }
}

module.exports = { dataFiles, openedIn, SYSTEM_CARD }
