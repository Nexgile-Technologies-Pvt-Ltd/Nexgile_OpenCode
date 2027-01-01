/**
 * The export for an auditor (SCP-7 step 6): one list of controls as a frozen release holds it (`frozen.ts`), as a Word
 * file or as CSV. It names the frozen version and when it was frozen, the edition of the list with its official text,
 * each control's state with the reasons, the requirements with the sentence that answers the control, their tests with
 * version, result, date and person, and the proofs with the sum of each file.
 *
 * It is made from what the release recorded, so the same export made again later is the same file, byte for byte. Two
 * things are read when it is made, as in the release's own zip: a person's name, and what was taken over from before
 * Nexgile until the freeze (JSY-5), which stands in a part of its own, because nobody approved it here.
 *
 * It says what is linked and tested, and never that anything meets the regulation. A text that holds what looks like a
 * credential stops it (422 `secret_in_export`), as for every download.
 */
import { join } from 'node:path'
import type { Db, OrgTx } from '@nexgile/db'
import { CONTROL_STATES, type ControlExportFormat, type PastVersion } from '@nexgile/platform-client'
import { csvFile, csvName, type CsvSeparator } from '@nexgile/shared/audit/csv'
import { kindOfAnchorId, writtenAnchorId } from '@nexgile/spec-model'
import { fileTitle } from '@nexgile/spec-model/spec-names'
import { onPaper } from '../../languages/in-place.ts'
import type { DocFileAppendix, DocFileJob, DocFileMade } from '../../doc-files/content.ts'
import { inMakerFolder, MakerFailed, runMaker } from '../../doc-files/run-maker.ts'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import { inTurn } from '../doc-files/returned.ts'
import { fileWords, languageTag, translator, type Translate } from '../doc-files/words.ts'
import { takenOverUntil } from '../past-versions/store.ts'
import { readFrozen, type FrozenRow } from '../releases/contents.ts'
import { assertNoSecrets } from '../repo-sync/export.ts'
import type { SpecsChangeActor } from '../store.ts'
import { recordedControls, type RecordedControl, type RecordedList, type RecordedProof, type RecordedRequirement, type RecordedTest } from './frozen.ts'

/** Everything of the export; the people by their id. */
export interface AuditorsList {
  project: { key: string; name: string }
  release: Pick<FrozenRow, 'name' | 'frozenAt' | 'frozenByName'>
  list: RecordedList
  controls: readonly RecordedControl[]
  names: ReadonlyMap<string, string>
  takenOver: ReadonlyArray<PastVersion & { title: string }>
}

const minute = (at: string | Date): string => `${(typeof at === 'string' ? at : at.toISOString()).slice(0, 16).replace('T', ' ')} UTC`
const day = (at: string): string => at.slice(0, 10)
const flat = (text: string): string => text.replace(/\s+/g, ' ').trim()
const cut = (text: string, max: number): string => {
  const signs = Array.from(flat(text))
  return signs.length <= max ? signs.join('') : `${signs.slice(0, max).join('')}…`
}

/** How the words of the export are put together, once for both formats. */
class Said {
  constructor(
    private readonly of: AuditorsList,
    readonly t: Translate,
  ) {}

  person = (id: string | null): string => (id !== null && this.of.names.get(id)) || this.t('specs.controls.file.noAccount')
  number = (c: RecordedControl): string => c.number ?? ''
  /** Its title, else how it begins. */
  control = (c: RecordedControl): string => cut(c.title ?? c.text, 200)
  /** Its number, or its words where it has none. */
  name = (c: RecordedControl): string => c.number ?? cut(c.title ?? c.text, 80)
  state = (c: Pick<RecordedControl, 'state'>): string => this.t(`specs.controls.state.${c.state}`)
  why = (c: RecordedControl): string => c.reasons.map((r) => this.t(`specs.controls.reason.${r}`)).join('; ')
  requirement = (r: RecordedRequirement): string => (kindOfAnchorId(r.anchor) === 'heading' ? `${r.title}: ${r.text}` : `${r.title} ${writtenAnchorId(r.anchor).id}`)
  document = (r: { title: string; revision: number }): string => this.t('specs.controls.file.revision', { title: r.title, revision: r.revision })
  sentence = (r: RecordedRequirement): string => flat(r.quote ?? r.text)
  test = (x: RecordedTest): string => `${x.key} ${flat(x.title)}${x.version === null ? '' : ` (${this.t('specs.controls.file.version', { version: x.version })})`}`
  result = (x: RecordedTest): string => this.t(`specs.controls.result.${x.result ?? 'none'}`)
  proof = (p: RecordedProof): string => {
    if (p.kind === 'link') return p.url ?? ''
    if (p.kind === 'document') return p.document ? this.document(p.document) : this.t('specs.controls.file.proofGone')
    return p.file ? `${p.file.name} (SHA-256 ${p.file.sha256})` : this.t('specs.controls.file.proofGone')
  }
  goodUntil = (p: RecordedProof): string => (p.isEnded ? this.t('specs.controls.file.ended', { day: p.goodUntil }) : p.goodUntil)
  passed = (c: RecordedControl): string => {
    const all = c.requirements.reduce((n, r) => n + r.testCases, 0)
    return all === 0 ? '' : this.t('specs.controls.file.passed', { passed: c.requirements.flatMap((r) => r.tests).filter((x) => x.result === 'pass').length, count: all })
  }
  /** What the list is: its edition, since when, and the official text. */
  edition = (): string => this.t('specs.controls.file.edition', { edition: this.of.list.edition, day: day(this.of.list.editionStartedAt) })
  taken = (p: PastVersion & { title: string }): string[] => {
    const left = this.t('specs.controls.file.nameLeftOut')
    return [
      p.title,
      p.version ?? '',
      p.datedOn ?? '',
      p.namesLeftOut ? left : (p.author ?? ''),
      p.namesLeftOut ? left : (p.approvedBy ?? ''),
      p.approvedOn ?? '',
      [p.proof.fileName, p.sourceName, p.proof.url, p.proof.sha256 && `SHA-256 ${p.proof.sha256}`].filter(Boolean).join(', '),
      [`${p.takenOverByName ?? this.t('specs.controls.file.noAccount')}, ${minute(p.takenOverAt!)}`, p.corrected && this.t('specs.controls.file.corrected', { what: p.corrected.map((f) => this.t(`specs.pastVersions.field.${f}`)).join(', ') })].filter(Boolean).join(', '),
    ]
  }
}

const COLUMNS = ['number', 'control', 'kind', 'state', 'why', 'owner', 'requirements', 'tests', 'proofs', 'notRelevant', 'words', 'version', 'frozenAt', 'list'] as const

/** One row for each control, in the order of the source; each of its requirements, tests and proofs is a line of its cell. Pure. */
export function auditorsCsv(of: AuditorsList, t: Translate = translator(), separator?: CsvSeparator): string {
  const s = new Said(of, t)
  const cell = (column: (typeof COLUMNS)[number], c: RecordedControl): string => {
    switch (column) {
      case 'number':
        return csvName(s.number(c))
      case 'control':
        return s.control(c)
      case 'kind':
        return t(`specs.demands.kind.${c.kind}`)
      case 'state':
        return s.state(c)
      case 'why':
        return s.why(c)
      case 'owner':
        return c.owner === null ? '' : s.person(c.owner)
      case 'requirements':
        return c.requirements.map((r) => `${s.requirement(r)}: ${s.sentence(r)} (${s.person(r.by)}, ${minute(r.at)})`).join('\n')
      case 'tests':
        return c.requirements.flatMap((r) => r.tests.map((x) => `${s.test(x)}: ${s.result(x)}${x.at === null ? '' : ` (${s.person(x.by)}, ${minute(x.at)})`}`)).join('\n')
      case 'proofs':
        return c.proofs.map((p) => `${p.title}: ${s.proof(p)}, ${t('specs.controls.file.until', { day: s.goodUntil(p) })} (${s.person(p.by)}, ${minute(p.at)})`).join('\n')
      case 'notRelevant':
        return c.notRelevant ? `${flat(c.notRelevant.reason)} (${s.person(c.notRelevant.userId)}${c.notRelevant.at === null ? '' : `, ${minute(c.notRelevant.at)}`})` : ''
      case 'words':
        return c.text
      case 'version':
        return csvName(of.release.name)
      case 'frozenAt':
        return minute(of.release.frozenAt)
      case 'list':
        return `${of.list.name}, ${s.edition()}`
    }
  }
  const rows = [COLUMNS.map((c) => t(`specs.controls.file.columns.${c}`)), ...of.controls.map((c) => COLUMNS.map((column) => cell(column, c)))]
  return csvFile(rows, separator)
}

/** The parts of the Word file, each a heading with a table. Pure. */
export function auditorsParts(of: AuditorsList, t: Translate = translator()): DocFileAppendix[] {
  const s = new Said(of, t)
  const { list, release, project, controls } = of
  const head = (...columns: string[]) => columns.map((c) => t(`specs.controls.file.columns.${c}`))
  const part = (name: string, columns: string[], rows: string[][]): DocFileAppendix => ({ title: t(`specs.controls.file.parts.${name}`), groups: [{ title: null, columns, rows, empty: t(`specs.controls.file.none.${name}`) }] })
  const requirements = controls.flatMap((c) =>
    c.requirements.flatMap((r) => {
      const named = [s.name(c), s.requirement(r), s.sentence(r), s.document(r), `${s.person(r.by)}, ${minute(r.at)}`]
      if (r.tests.length === 0) return [[...named, t('specs.controls.file.noTest'), '', '']]
      const more = r.testCases - r.tests.length
      return [
        ...r.tests.map((x, i) => [...(i === 0 ? named : [s.name(c), s.requirement(r), '', '', '']), s.test(x), s.result(x), x.at === null ? '' : `${s.person(x.by)}, ${minute(x.at)}`]),
        ...(more > 0 ? [[s.name(c), s.requirement(r), '', '', '', t('specs.controls.file.moreTests', { count: more }), '', '']] : []),
      ]
    }),
  )
  return [
    part('version', head('what', 'value'), [
      [t('specs.controls.file.project'), `${project.name} (${project.key})`],
      [t('specs.controls.file.columns.version'), release.name],
      [t('specs.controls.file.columns.frozenAt'), minute(release.frozenAt)],
      [t('specs.controls.file.frozenBy'), release.frozenByName ?? t('specs.controls.file.noAccount')],
      [t('specs.controls.file.columns.list'), `${list.name}, ${s.edition()}`],
      ...(list.sourceUrl ? [[t('specs.controls.file.official'), list.sourceOn ? t('specs.controls.file.officialOn', { url: list.sourceUrl, day: list.sourceOn }) : list.sourceUrl]] : []),
      ...CONTROL_STATES.map((state) => [s.state({ state }), String(list.counts[state])]),
      [t('specs.controls.file.all'), String(controls.length)],
    ]),
    part(
      'matrix',
      head('number', 'control', 'state', 'why', 'requirements', 'tests', 'proofs', 'owner'),
      controls.map((c) => [s.number(c), s.control(c), s.state(c), s.why(c), c.requirements.map(s.requirement).join('; '), s.passed(c), c.proofs.map((p) => p.title).join('; '), c.owner === null ? '' : s.person(c.owner)]),
    ),
    part('requirements', head('control', 'requirement', 'sentence', 'document', 'linked', 'test', 'result', 'when'), requirements),
    part(
      'proofs',
      head('control', 'proof', 'holds', 'goodUntil', 'added'),
      controls.flatMap((c) => c.proofs.map((p) => [s.name(c), p.title, s.proof(p), s.goodUntil(p), `${s.person(p.by)}, ${minute(p.at)}`])),
    ),
    part(
      'notRelevant',
      head('control', 'reason', 'who', 'when'),
      controls.flatMap((c) => (c.notRelevant ? [[s.name(c), flat(c.notRelevant.reason), s.person(c.notRelevant.userId), c.notRelevant.at === null ? '' : minute(c.notRelevant.at)]] : [])),
    ),
    part('words', head('number', 'words'), controls.map((c) => [s.number(c), [c.title, c.text].filter(Boolean).join(': ')])),
    ...(of.takenOver.length > 0 ? [part('takenOver', head('document', 'oldVersion', 'date', 'author', 'approvedBy', 'approvedOn', 'proof', 'takenOver'), of.takenOver.map(s.taken))] : []),
  ]
}

/** The Word file's job (`doc-files/maker.ts`): its date is the freeze, so that it is the same file each time. Pure. */
export const auditorsJob = (of: AuditorsList, t: Translate = translator()): DocFileJob => onPaper(of, (held) => jobOf(held, t))

function jobOf(of: AuditorsList, t: Translate): DocFileJob {
  const { release, list, project } = of
  return {
    format: 'docx',
    items: [],
    template: null,
    head: {
      title: list.name,
      subtitles: [`${project.name} (${project.key})`, t('specs.controls.file.frozen', { name: release.name, at: minute(release.frozenAt) }), t('specs.controls.file.notice')],
      version: release.name,
      state: t('specs.controls.file.frozenAt', { at: minute(release.frozenAt) }),
      project: project.name,
      date: day(release.frozenAt.toISOString()),
      label: null,
      language: languageTag(of.controls.map((c) => c.text).join('\n').slice(0, 20_000)),
      words: fileWords(t),
      appendices: auditorsParts(of, t),
      madeAt: release.frozenAt.toISOString(),
    },
  }
}

async function auditorsList(tx: OrgTx, release: FrozenRow, listId: string): Promise<AuditorsList> {
  const { list, controls } = await recordedControls(tx, release.id, listId)
  const [project] = await tx.named('specs.controls.export_project')<{ key: string; name: string }>`select key, name from spec_projects where org_id = ${tx.orgId} and id = ${release.projectId}`
  const people = controls.flatMap((c) => [c.owner, c.notRelevant?.userId, ...c.requirements.flatMap((r) => [r.by, ...r.tests.map((x) => x.by)]), ...c.proofs.map((p) => p.by)]).filter((id) => id !== null && id !== undefined)
  const names = await tx.named('specs.controls.export_people')<{ id: string; name: string }>`select id, left(display_name, 200) as name from users where id = any(${`{${[...new Set(people)].join(',')}}`}::uuid[])`
  const titles = new Map(controls.flatMap((c) => [...c.requirements.map((r) => [r.documentId, r.title] as const), ...c.proofs.flatMap((p) => (p.document ? [[p.document.id, p.document.title] as const] : []))]))
  const takenOver = titles.size === 0 ? [] : await takenOverUntil(tx, [...titles.keys()], release.frozenAt)
  const order = [...titles.keys()]
  return {
    project: project!,
    release,
    list,
    controls,
    names: new Map(names.map((n) => [n.id, n.name])),
    takenOver: takenOver.map((p) => ({ ...p, title: titles.get(p.documentId)! })).toSorted((a, b) => order.indexOf(a.documentId) - order.indexOf(b.documentId)),
  }
}

function refuseSecrets(csv: string, path: string): void {
  try {
    assertNoSecrets([{ path, content: csv, documentId: null, specId: null, revision: null }])
  } catch (err) {
    // what is frozen cannot change, so the advice of a project's download does not help here
    if (err instanceof ApiError && err.code === 'secret_in_export') {
      const { kind } = err.details as { kind: string }
      throw new ApiError('secret_in_export', `The list holds what looks like ${kind}, and what is frozen cannot change. Take it out of the project, then freeze a new release.`, { details: { path, line: null, kind } })
    }
    throw err
  }
}

/** Makes the Word file in a process of its own, one at a time in this service. */
async function wordFile(job: DocFileJob): Promise<Uint8Array> {
  return inMakerFolder(async (folder) => {
    await Bun.write(join(folder, 'job.json'), JSON.stringify(job))
    const answer = await inTurn(() => runMaker<DocFileMade>(folder, 'make', { timeoutMs: 60_000 })).catch((err: unknown) => {
      if (err instanceof MakerFailed) throw new ApiError('unavailable', 'The Word file could not be made. Try again, or take the CSV.')
      throw err
    })
    if (!('ok' in answer)) throw new ApiError('unavailable', 'The Word file could not be made. Try again, or take the CSV.')
    return Bun.file(join(folder, 'out')).bytes()
  })
}

/** The export of a recorded list, `<project key>-<release>-<list>.<format>`; recorded in the audit log and the project's activity. */
export async function exportForAuditor(
  env: { db: Db; events: SpecsEventContext },
  orgId: string,
  actor: SpecsChangeActor,
  of: { releaseId: string; listId: string; format: ControlExportFormat; separator?: CsvSeparator | undefined },
): Promise<{ body: string | Uint8Array; fileName: string; projectId: string }> {
  const read = await env.db.withOrg(
    orgId,
    async (tx) => {
      const release = await readFrozen(tx, of.releaseId)
      const data = await auditorsList(tx, release, of.listId)
      const fileName = `${[data.project.key.toLowerCase(), fileTitle(release.name) || release.kind, fileTitle(data.list.name) || 'controls'].join('-')}.${of.format}`
      const csv = auditorsCsv(data, translator(), of.separator)
      refuseSecrets(csv, fileName)
      await recordSpecsEvent(tx, env.events, {
        projectId: release.projectId,
        verb: 'specs.release.controls_exported',
        objectType: 'release',
        objectId: release.id,
        ...eventActor(actor),
        data: { projectId: release.projectId, releaseId: release.id, listId: of.listId, format: of.format, controls: data.controls.length },
        meta: actor.meta,
      })
      return { data, csv, fileName, projectId: release.projectId }
    },
    { userId: actor.userId, name: 'specs.releases.export_controls' },
  )
  const { data, csv, fileName, projectId } = read
  return { body: of.format === 'csv' ? csv : await wordFile(auditorsJob(data)), fileName, projectId }
}
