/**
 * The batch jobs of a repository with the data files that each reads and writes (DBR-6), as data. `host.cjs serve` answers
 * its tool `jobs` from here.
 *
 * A job is what a JOB card of JCL starts, or a member with steps and no card, called by its file's name. It has what its
 * steps do, and what the procedures do that they run, as far as the repository has them: a DD of the step that overrides one
 * of the procedure takes its place. Whether a file is read or written the program of the step says, where its source is here,
 * and otherwise the DISP of the card (`data-files.cjs`). Files of one job alone (`&&TEMP`) and names that are only known when it runs
 * (`&HLQ..PAY`) are left out.
 *
 * A step's program that the graph has no routine of may have its source here all the same: `smf84fmt.c` is what makes `SMF84FMT`, and
 * assembler is not in the graph. So a file of source code that is called like the program counts as its source.
 *
 * The names of the request are what a scheduler runs: `found` says where the code has a program or a script of that name.
 * Not every script is in the graph (`.ksh`, `.bat`, files without an extension), so the folder is looked through for the
 * names that are left, within bounds (`cut`); `listed` is false for these, which the asker has to look at once more. Where
 * several files fit a name, the others are named beside the first (`also`). A schedule may name a service instead, which is a
 * folder: `rating-service` is where the file lies that `rating-service/` is built from.
 *
 * Names, files and lines only, never source. `hidden` are positions in the graph's list of files, as in `uses.cjs`.
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { isTest, reader, short } = require('./uses.cjs')

const MAX_NAMES = 5_000
const MAX_JOBS = 5_000
const MAX_CARDS = 200_000
/** Files that one job reads, that it writes, and programs that it runs. */
const MAX_FILES = 500
const MAX_PROGRAMS = 100
/** Other files that fit a name as well. */
const MAX_ALSO = 5
/** Files of all jobs together. */
const MAX_ALL = 100_000
/** A procedure may run others. */
const MAX_DEPTH = 15
/** Looking through the folder. */
const MAX_ENTRIES = 200_000
const MAX_MS = 3_000
const NOT_LOOKED_AT = new Set(['.git', '.hg', '.svn', 'node_modules', '.venv', '__pycache__'])
/** Files that hold no program, whatever they are called. */
const NO_PROGRAM = new Set(['md', 'mdx', 'txt', 'csv', 'tsv', 'json', 'yaml', 'yml', 'xml', 'log', 'lock', 'cpy', 'png', 'jpg', 'svg', 'pdf', 'docx', 'xlsx', 'html', 'css'])
/** What the source of a mainframe's program is written in; '' is a member without an ending. A header, an object deck and another JCL are none. */
const SOURCE = new Set(['', 'c', 'cpp', 'cxx', 'cc', 'asm', 's', 'hlasm', 'mlc', 'bal', 'cbl', 'cob', 'cobol', 'pli', 'pl1', 'plx', 'rex', 'rexx', 'rx', 'exec', 'clist', 'clst', 'sas', 'ezt', 'nsp', 'nat', 'java', 'py', 'sh', 'pl', 'for', 'f', 'f77', 'f90', 'rpg', 'rpgle', 'sqlrpgle', 'pas', 'go'])
const SQL = new Set(['sql', 'plsql', 'tsql'])
/** What a folder is built from that is a program of its own, the first that it has. */
const BUILDS = ['pom.xml', 'build.gradle', 'build.gradle.kts', 'package.json', 'pyproject.toml', 'setup.py', 'go.mod', 'cargo.toml', 'dockerfile']

const lower = text => text.toLowerCase()
const extensionOf = file => lower(path.posix.extname(file)).slice(1)
const memberOf = file => path.posix.basename(file, path.posix.extname(file))
const inOrder = (a, b) => Number(isTest(a.file)) - Number(isTest(b.file)) || (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line)

/** `metadata` of a link as the engine wrote it. */
const detailsOf = text => {
  try { return JSON.parse(text ?? '{}') ?? {} } catch { return {} }
}

function jobsOf(entry, view, args) {
  const { graph, db, hiddenFiles, files, holders } = reader(entry, view, args.hidden)
  const names = [...new Set((Array.isArray(args.names) ? args.names : []).filter(name => typeof name === 'string' && name.trim()))].slice(0, MAX_NAMES)
  let cut = false

  // ---------------------------------------------------------------------------------------------------------------
  // The jobs and procedures of the JCL, and their steps

  const cards = db.prepare("SELECT id, kind, name, signature, file_path AS file, start_line AS line FROM nodes WHERE language = 'jcl' AND kind IN ('module', 'function') ORDER BY file_path, start_line, id LIMIT ?").all(MAX_CARDS)
  if (cards.length === MAX_CARDS) cut = true
  const seen = cards.filter(card => !hiddenFiles.has(card.file))
  const steps = seen.filter(card => card.kind === 'function')
  const stepIds = steps.map(step => step.id)
  const stepOf = graph.getNodesByIds(stepIds)
  const over = holders(stepIds)
  const modules = new Map(seen.filter(card => card.kind === 'module').map(card => [card.id, { ...card, steps: [] }]))
  /** Members with steps and no card. */
  const bare = new Map()
  for (const step of steps) {
    const holder = modules.get(over.get(step.id)?.[0])
    if (holder) { holder.steps.push(step); continue }
    const member = bare.get(step.file) ?? { id: step.file, name: memberOf(step.file), signature: 'JOB', file: step.file, line: 1, steps: [] }
    member.steps.push(step)
    bare.set(step.file, member)
  }

  /** What each step does itself: DD cards, the programs it runs, and the procedures. */
  const does = new Map(stepIds.map(id => [id, { files: [], programs: [], procedures: [], overrides: new Set() }]))
  for (const link of db.prepare("SELECT e.source, e.kind, e.line, e.metadata, d.name FROM edges e JOIN nodes d ON d.id = e.target WHERE d.kind = 'dataset' AND e.kind IN ('reads', 'writes') ORDER BY e.line, e.id").iterate()) {
    const own = does.get(link.source)
    if (!own) continue
    const details = detailsOf(link.metadata)
    const { dd = '', procStep = '', override = false, symbolic = false } = details
    if (override) own.overrides.add(`${lower(String(procStep))}\0${lower(String(dd))}`)
    // the libraries that the programs are loaded from are no data of the job
    if (symbolic || link.name.includes('&') || /^(?:STEPLIB|JOBLIB)$/i.test(String(dd))) continue
    // DISP=OLD has a link of each kind: the program's word stands in the place of both
    const known = files.inStep(stepOf.get(link.source), details).how(String(dd))
    for (const kind of known ? ['reads', 'writes'].filter(kind => known[kind]) : [link.kind]) own.files.push({ kind, name: link.name, line: link.line, dd: lower(String(dd)) })
  }
  const runs = graph.getOutgoingEdgesFrom(stepIds, ['executes'])
  const programs = graph.getNodesByIds([...new Set(runs.map(link => link.target))])
  for (const link of runs) {
    const target = programs.get(link.target)
    // of a program in a hidden file nothing is said, also not that there is none
    if (!target || hiddenFiles.has(target.filePath)) continue
    if (target.language === 'jcl') { if (modules.has(target.id)) does.get(link.source).procedures.push({ id: target.id, line: link.line }) }
    else does.get(link.source).programs.push({ name: target.name, file: target.filePath, line: link.line })
  }
  for (const ref of db.prepare("SELECT from_node_id AS source, reference_name AS name, line FROM unresolved_refs WHERE status = 'failed' AND reference_kind = 'executes' AND language = 'jcl' ORDER BY line, id").iterate()) {
    does.get(ref.source)?.programs.push({ name: ref.name, file: null, line: ref.line })
  }

  /** What these steps come to. `line`: the step of the job that ran the procedure they are in; `instead`: the DD cards it replaces. */
  const together = (steps, held, line = null, instead = new Set(), inside = new Set()) => {
    for (const step of steps) {
      const own = does.get(step.id)
      for (const file of own.files) {
        if (line !== null && instead.has(`${lower(step.name)}\0${file.dd}`)) continue
        const list = held[file.kind]
        if (!list.has(file.name)) list.set(file.name, line ?? file.line)
      }
      for (const program of own.programs) if (!held.programs.has(lower(program.name))) held.programs.set(lower(program.name), { ...program, line: line ?? program.line })
      for (const { id, line: at } of own.procedures) {
        if (inside.has(id) || inside.size >= MAX_DEPTH) continue
        together(modules.get(id).steps, held, line ?? at, own.overrides, new Set([...inside, id]))
      }
    }
    return held
  }

  if (files.cut) cut = true

  const isProcedure = card => /^PROC\b/i.test(card.signature ?? '')
  const cardsOfJobs = [...[...modules.values()].filter(card => !isProcedure(card)), ...bare.values()].sort(inOrder)
  if (cardsOfJobs.length > MAX_JOBS) cut = true
  let all = 0
  const jobs = cardsOfJobs.slice(0, MAX_JOBS).map(card => {
    const held = together(card.steps, { reads: new Map(), writes: new Map(), programs: new Map() })
    const listed = list => {
      const room = Math.min(MAX_FILES, Math.max(0, MAX_ALL - all))
      if (list.size > room) cut = true
      all += Math.min(list.size, room)
      return [...list].slice(0, room).map(([name, line]) => ({ file: short(name), line }))
    }
    if (held.programs.size > MAX_PROGRAMS) cut = true
    return {
      name: short(card.name), file: card.file, line: card.line,
      reads: listed(held.reads), writes: listed(held.writes),
      programs: [...held.programs.values()].slice(0, MAX_PROGRAMS).map(program => ({ ...program, name: short(program.name) })),
    }
  })

  // ---------------------------------------------------------------------------------------------------------------
  // The programs and scripts of the names

  /** The programs of the jobs that the graph has no routine of, by their names. */
  const unknown = new Map()
  for (const program of jobs.flatMap(job => job.programs)) if (program.file === null) unknown.set(lower(program.name), [...(unknown.get(lower(program.name)) ?? []), program])
  /** Gives them the files that are called like them: the first that is no test. */
  const sourcesIn = (files, more) => {
    const named = files.filter(file => unknown.has(lower(memberOf(file))) && SOURCE.has(extensionOf(file))).map(file => ({ file, line: 1 }))
    for (const { file } of named.sort(inOrder)) {
      for (const program of unknown.get(lower(memberOf(file))) ?? []) Object.assign(program, { file }, more)
      unknown.delete(lower(memberOf(file)))
    }
  }

  /** Each name with the last part of its path, and the folders before it: `jobs/load.sh`, `C:\batch\load.cmd`. */
  const wanted = new Map(names.map(name => {
    const parts = lower(name.trim()).split(/[\\/]/).filter(part => part !== '' && part !== '.')
    return [name, { base: parts.at(-1) ?? '', whole: parts.join('/') }]
  }))
  const found = new Map()
  const bases = new Map()
  for (const [name, { base }] of wanted) if (base) bases.set(base, [...(bases.get(base) ?? []), name])

  /** Files by what they are called, with and without what comes after the dot. */
  const lookIn = (files, listed) => {
    const exact = new Map()
    const without = new Map()
    for (const file of files) {
      const base = lower(path.posix.basename(file))
      if (bases.has(base)) exact.set(base, [...(exact.get(base) ?? []), { file, line: 1 }])
      const member = lower(memberOf(file))
      if (member !== base && bases.has(member) && !NO_PROGRAM.has(extensionOf(file))) without.set(member, [...(without.get(member) ?? []), { file, line: 1 }])
    }
    return name => {
      const { base, whole } = wanted.get(name)
      const places = (exact.get(base) ?? without.get(base) ?? []).sort(inOrder)
      // the one in the folder that the plan names, else the first that is no test
      const named = places.filter(({ file }) => `/${lower(file)}`.endsWith(`/${whole}`) || `/${lower(file).replace(/\.[^./]+$/, '')}`.endsWith(`/${whole}`))
      const [place, ...others] = named.length > 0 ? named : places
      // two folders may each have a `backup.sh`: which one it is only the plan knows, so none is said to be it alone
      const also = place ? others.filter(one => isTest(one.file) === isTest(place.file)).slice(0, MAX_ALSO).map(one => one.file) : []
      return place && { ...place, listed, ...(also.length > 0 ? { also } : {}) }
    }
  }

  const shown = graph.getFiles().map(file => file.path).filter(file => !hiddenFiles.has(file))
  const inGraph = lookIn(shown, true)
  const sources = graph.getFiles().filter(file => file.language !== 'jcl').map(file => file.path)
  sourcesIn(sources.filter(file => !hiddenFiles.has(file)))
  // of a program in a hidden file nothing is said, also not that there is none
  sourcesIn(sources.filter(file => hiddenFiles.has(file)), { hidden: true })
  const byName = db.prepare("SELECT kind, language, file_path AS file, start_line AS line FROM nodes WHERE lower(name) = lower(?) AND language <> 'jcl' AND kind IN ('module', 'class', 'function', 'method') LIMIT 200")
  for (const name of names) {
    // a function that happens to have a job's name is not what the scheduler starts, a routine of the database may be
    const programs = byName.all(name.split('.').pop().trim()).filter(node => !hiddenFiles.has(node.file) && (node.kind === 'module' || node.kind === 'class' || SQL.has(node.language))).sort(inOrder)
    const place = inGraph(name) ?? (programs[0] && { file: programs[0].file, line: programs[0].line, listed: true })
    if (place) found.set(name, place)
  }
  const isJob = new Set(jobs.flatMap(job => [lower(job.name), lower(memberOf(job.file))]))
  if (unknown.size > 0 || names.some(name => !found.has(name) && !isJob.has(wanted.get(name).base))) {
    const known = new Set(graph.getFiles().map(file => file.path))
    const others = []
    const until = Date.now() + MAX_MS
    let entries = 0
    for (const folders = ['']; folders.length > 0;) {
      if (entries >= MAX_ENTRIES || Date.now() > until) { cut = true; break }
      const folder = folders.pop()
      let held
      try { held = fs.readdirSync(path.join(view, folder), { withFileTypes: true }) } catch { continue }
      entries += held.length
      for (const one of held) {
        const at = folder ? `${folder}/${one.name}` : one.name
        // a link is not followed: it may lead out of the repository
        if (one.isDirectory()) { if (!NOT_LOOKED_AT.has(one.name)) folders.push(at) }
        else if (one.isFile() && !known.has(at)) others.push(at)
      }
    }
    const inFolder = lookIn(others, false)
    sourcesIn(others, { listed: false })
    for (const name of names) {
      const place = found.has(name) ? null : inFolder(name)
      if (place) found.set(name, place)
    }
    /** The folders that are built on their own, by their names. */
    const services = new Map()
    for (const [list, listed] of [[shown, true], [others, false]]) {
      for (const file of list) {
        const at = BUILDS.indexOf(lower(path.posix.basename(file)))
        const folder = path.posix.dirname(file)
        const base = lower(path.posix.basename(folder))
        if (at < 0 || !bases.has(base)) continue
        const held = services.get(base) ?? new Map()
        if (!(held.get(folder)?.at <= at)) held.set(folder, { at, place: { file, line: 1, listed } })
        services.set(base, held)
      }
    }
    for (const name of names) {
      const { base, whole } = wanted.get(name)
      const held = found.has(name) ? null : services.get(base)
      if (!held) continue
      const places = [...held].filter(([folder]) => `/${lower(folder)}`.endsWith(`/${whole}`)).map(([, { place }]) => place)
      const [place, ...rest] = (places.length > 0 ? places : [...held.values()].map(one => one.place)).sort(inOrder)
      // the asker looks once more at a file that is not in the graph, also when it is one of the others
      found.set(name, { ...place, listed: [place, ...rest].every(one => one.listed), ...(rest.length > 0 ? { also: rest.slice(0, MAX_ALSO).map(one => one.file) } : {}) })
    }
  }
  for (const job of jobs) job.programs = job.programs.filter(program => !program.hidden)
  return { jobs, found: names.flatMap(name => (found.has(name) ? [{ name, ...found.get(name) }] : [])), cut }
}

module.exports = { jobsOf }
