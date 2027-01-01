/** The judges beside each other (QUA-1): those of the library, or those of the project, each with a switch for this project, what it looks at, and how often it says what people say (EVA-1). */
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus } from 'lucide-react'
import type { StudioJudgeInfo, StudioJudgeProposal, StudioProjectJudge } from '@nexgile/platform-client'
import { groupOf, isReadyCheck, JUDGE_GROUPS, looksAt, READY, type JudgeGroup } from '@nexgile/agent-spec/judges'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../format'
import { PRIMARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { whyWords } from './fit-words'
import { readFile } from './JudgeFacts'
import { BADGE, Card, Chips, FIELD, Segments, Switch } from './parts'
import { agreesWords, looksWords } from './words'
import { useChoiceInAddress, useFindInAddress } from '../find-in-address'

export type JudgePlace = { judge: string } | { file: string }

export interface JudgeListProps {
  heading?: RefObject<HTMLHeadingElement>
  orgName: string
  library: readonly StudioJudgeInfo[]
  ofProject: readonly StudioProjectJudge[]
  /** Which of those that come with the program fit the agents here, and why (EVA-2). */
  proposal: readonly StudioJudgeProposal[]
  /** The files of the judges in this project, by their names. */
  files: Readonly<Record<string, Record<string, unknown>>>
  isProject: boolean
  onTab(isProject: boolean): void
  /** What is open beside the list. */
  open: string | null
  hrefOf(to: JudgePlace): string
  onMove(): void
  mayEdit: boolean
  /** The judge whose switch was pressed, until the project has it. */
  busy: string | null
  onSwitch(name: string, isOn: boolean): void
  /** Judges that are a program of one's own can be written here (EVA-5). */
  hasPrograms: boolean
}

/** So many lines are drawn at a time. */
const PAGE = 100
const READY_ONES: ReadonlyMap<string, (typeof READY)[number]> = new Map(READY.map((one) => [one.id, one]))
const NEEDS_KNOWN: ReadonlySet<string> = new Set(READY.filter((one) => !isReadyCheck(one) && one.needsKnown).map(({ id }) => id))
/** So many lines are found at a glance. */
const FEW = 8
type Group = 'all' | JudgeGroup

interface Line {
  key: string
  to: JudgePlace
  title: string
  about: string
  badge: string | null
  /** No model is asked. */
  isProgram: boolean
  /** Under which heading it stands. Null: nobody can read it. */
  group: JudgeGroup | null
  looks: string
  agrees: string
  /** What the project has of it, below its title. */
  notes: string[]
  /** Why nobody offers it here: whoever looks for it reads it. */
  never: string | null
  /** Null: there is nothing to turn on, or several files of one judge. */
  toggle: { name: string; isOn: boolean } | null
}

const plain = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

export function JudgeList({ heading, orgName, library, ofProject, proposal, files, isProject, onTab, open, hrefOf, onMove, mayEdit, busy, onSwitch, hasPrograms }: JudgeListProps) {
  const { t } = useTranslation()
  const id = useId()
  const [search, setSearch] = useFindInAddress('find')
  const wanted = useDeferredValue(plain(search.trim()))
  const lines = useMemo((): Line[] => {
    const notesOf = (has: StudioProjectJudge): string[] => [
      ...(has.of && has.of.version < has.of.newest ? [t('studio.judges.has.old', { version: has.of.version, newest: has.of.newest })] : []),
      ...(has.of?.changed ? [t('studio.judges.has.changed')] : []),
      ...(has.tests > 0 ? [t('studio.judges.has.tests', { count: has.tests, number: formatNumber(has.tests) })] : []),
    ]
    /** What stands in its columns. `id`: of one that comes with the program. */
    const columns = (id: string | undefined, { counts, language }: Pick<StudioJudgeInfo, 'counts' | 'language'>, looks: readonly string[]): Pick<Line, 'isProgram' | 'group' | 'looks'> => ({ isProgram: counts.kind === 'program' || language !== null, group: READY_ONES.get(id ?? '')?.group ?? groupOf(counts.kind === 'program' || language !== null, looks), looks: looksWords(t, looks, id) })
    /** A program says the same every time, whoever wrote it. */
    const agreesOf = (language: StudioJudgeInfo['language'], counts: StudioJudgeInfo['counts'], agreement: StudioJudgeInfo['agreement']) => (language === null ? agreesWords(t, counts, agreement) : t('studio.judges.agrees.program'))
    const ofLibrary = ({ waiting, state, version }: StudioJudgeInfo): string[] => (waiting !== null ? [t('studio.judges.has.waits', { version: waiting })] : state === 'refused' ? [t('studio.judges.has.refused', { version })] : [])
    if (isProject) {
      const byId = new Map(library.map((one) => [one.id as string, one]))
      return ofProject.map((has) => {
        const info = has.of && byId.get(has.of.id)
        // one that somebody changed here may look at something else than the one of the library
        const isAsThere = info !== null && info !== undefined && !has.of!.changed
        const file = isAsThere || !Object.hasOwn(files, has.name) ? null : readFile(files[has.name]!)
        const agreement = isAsThere && has.of!.version === info.version ? info.agreement : null
        return {
          key: has.name, to: info && has.language === null ? { judge: info.id } : { file: has.name }, title: has.title ?? has.name, about: info?.about ?? '', badge: has.of ? null : t('studio.judges.list.projectOnly'),
          ...(has.counts ? columns(isAsThere && info.isReady ? info.id : undefined, { counts: has.counts, language: has.language }, isAsThere ? info.looksAt : file ? looksAt(file) : []) : { isProgram: false, group: null, looks: t('studio.judges.kind.broken') }),
          agrees: has.counts ? agreesOf(has.language, has.counts, agreement) : '', never: null, notes: [...(has.of?.state === 'waits' ? [t('studio.judges.has.waits', { version: has.of.version })] : has.of?.state === 'refused' ? [t('studio.judges.has.refused', { version: has.of.version })] : []), ...notesOf(has)], toggle: has.counts ? { name: has.name, isOn: has.isOn } : null,
        }
      })
    }
    const nothing = new Map(proposal.flatMap((one) => (one.state === 'nothing' ? [[one.ready as string, whyWords(t, one)] as const] : [])))
    const uses = Map.groupBy(ofProject.filter(({ of }) => of !== null), ({ of }) => of!.id as string)
    return library.map((info) => {
      const has = uses.get(info.id) ?? []
      return {
        key: info.id, to: { judge: info.id }, title: info.title, about: info.about, badge: info.isReady ? null : t('studio.judges.list.ofOrg', { org: orgName }), ...columns(info.isReady ? info.id : undefined, info, info.looksAt), never: (info.isReady && nothing.get(info.id)) || null, agrees: agreesOf(info.language, info.counts, info.agreement),
        notes: [...ofLibrary(info), ...(NEEDS_KNOWN.has(info.id) && has.length < 2 ? [t('studio.judges.has.known'), ...has.flatMap(notesOf)] : has.length > 1 ? [t('studio.judges.has.several', { count: has.length, number: formatNumber(has.length) })] : has.flatMap(notesOf))],
        // nobody else has read its program yet, so no project can take it
        toggle: has.length > 1 || (has.length === 0 && info.state !== 'open') ? null : has[0] ? { name: has[0].name, isOn: has[0].isOn } : { name: info.name, isOn: false },
      }
    })
  }, [t, library, ofProject, proposal, files, isProject, orgName])
  // every word that somebody typed, in any order
  const [chosen, setGroup] = useChoiceInAddress<Group>('kind', JUDGE_GROUPS, 'all')
  const hasMany = lines.length > FEW
  const group = hasMany ? chosen : 'all'
  const found = useMemo(() => {
    const words = wanted.split(/\s+/)
    const some = group === 'all' ? lines : lines.filter((one) => one.group === group)
    return wanted === '' ? some : some.filter(({ title, about, looks, key }) => {
      const text = plain(`${title} ${about} ${looks} ${key}`)
      return words.every((word) => text.includes(word))
    })
  }, [lines, wanted, group])
  const [most, setMost] = useState(PAGE)
  useEffect(() => setMost(PAGE), [wanted, group, isProject])
  // Whoever asked for more goes on at the first new line
  const body = useRef<HTMLTableSectionElement>(null)
  const next = useRef<number | null>(null)
  useEffect(() => {
    if (next.current === null) return
    body.current?.rows[next.current]?.querySelector<HTMLElement>('a')?.focus()
    next.current = null
  }, [most])
  return (
    <Card
      name="list" title={t('studio.judges.title')} heading={heading}
      aside={
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Segments
            name="judges" label={t('studio.judges.list.which')} value={isProject ? 'project' : 'library'} onChange={(value) => onTab(value === 'project')}
            options={[['library', t('studio.judges.list.library', { number: formatNumber(library.length) })], ['project', t('studio.judges.list.project', { number: formatNumber(ofProject.length) })]]}
          />
          {mayEdit && <ShellLink href={hrefOf({ judge: 'new' })} onClick={onMove} className={PRIMARY_BUTTON_CLASS} data-new-judge=""><Plus aria-hidden="true" className="me-1 inline size-4" />{t('studio.judges.list.new')}</ShellLink>}
        </div>
      }
    >
      {hasMany && <Chips<Group> name="judges" label={t('studio.judges.chips.which')} value={group} onChange={setGroup} options={(['all', ...JUDGE_GROUPS] as const).map((one) => [one, t(`studio.judges.chips.${one}`)])} />}
      {hasMany && (
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-search`} className="sr-only">{t('studio.judges.list.search')}</label>
          <input id={`${id}-search`} type="search" dir="auto" value={search} placeholder={t('studio.judges.list.search')} onChange={(event) => setSearch(event.target.value)} className={`${FIELD} h-9 w-full sm:max-w-72`} data-judge-search="" />
        </div>
      )}
      <p role="status" className="sr-only">{(wanted !== '' || group !== 'all') && t('studio.judges.list.found', { count: found.length, number: formatNumber(found.length) })}</p>
      {lines.length === 0 && <p className="text-secondary" data-no-judges="">{t('studio.judges.list.noneInProject')}</p>}
      {lines.length > 0 && found.length === 0 && <p className="text-secondary" data-no-judge-found="">{t('studio.judges.list.noneFound')}</p>}
      {found.length > 0 && (
        <table className="w-full table-fixed border-collapse text-start" data-judge-list={found.length}>
          <caption className="sr-only">{t(isProject ? 'studio.judges.list.captionProject' : 'studio.judges.list.captionLibrary')}</caption>
          <thead>
            <tr className="border-b border-border text-label-sm text-secondary">
              <th scope="col" className="w-14 py-2 text-start font-medium"><span className="sr-only">{t('studio.judges.list.on')}</span></th>
              <th scope="col" className="py-2 pe-3 text-start font-medium">{t('studio.judges.list.judge')}</th>
              <th scope="col" className="w-[30%] py-2 pe-3 text-start font-medium max-sm:hidden">{t('studio.judges.list.looksAt')}</th>
              <th scope="col" className="w-[20%] py-2 text-start font-medium max-sm:hidden">{t('studio.judges.list.agrees')}</th>
            </tr>
          </thead>
          <tbody ref={body}>
            {found.slice(0, most).map(({ key, to, title, about, badge, isProgram, looks, agrees, notes, never, toggle }) => (
              <tr key={key} className={`border-b border-border align-top last:border-0 ${open === ('judge' in to ? to.judge : to.file) ? 'bg-fill-selected' : ''}`} data-judge={key}>
                <td className="py-3 ps-1">
                  {toggle && <Switch name={toggle.name} isOn={toggle.isOn} label={t('studio.judges.list.turnOn', { title: written(title) })} isLocked={!mayEdit || (busy !== null && busy !== toggle.name)} isBusy={busy === toggle.name} onChange={(isOn) => onSwitch(toggle.name, isOn)} />}
                </td>
                <th scope="row" className="min-w-0 py-3 pe-3 text-start font-normal">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <ShellLink href={hrefOf(to)} onClick={onMove} aria-current={open === ('judge' in to ? to.judge : to.file) ? 'true' : undefined} dir="auto" className="min-w-0 rounded-sm font-semibold wrap-anywhere hover:text-accent focus-visible:ring-2 focus-visible:ring-accent" data-open-judge={key}>{written(title)}</ShellLink>
                    {isProgram && <span className={`${BADGE} bg-sunken text-secondary`} data-judge-program="">{t('studio.judges.list.byProgram')}</span>}
                    {badge && <span dir="auto" className={`${BADGE} max-w-full bg-accent-tint text-accent wrap-anywhere`}>{badge}</span>}
                  </div>
                  {/* Whoever searches sees why it was found */}
                  {about && wanted !== '' && <p dir="auto" className="mt-0.5 line-clamp-3 text-label-sm text-secondary wrap-anywhere">{written(about)}</p>}
                  {never && wanted !== '' && <p dir="auto" className="mt-0.5 text-label-sm wrap-anywhere" data-judge-never="">{t('studio.judges.fit.neverHere')} {never}</p>}
                  {/* On a phone the other columns stand here */}
                  <p className="mt-0.5 text-label-sm sm:hidden">{t('studio.judges.list.looksAndAgrees', { looks, agrees })}</p>
                  {notes.map((note) => <p key={note} className="mt-0.5 text-label-sm" data-judge-note="">{note}</p>)}
                </th>
                <td dir="auto" className="py-3 pe-3 max-sm:hidden wrap-anywhere" data-judge-looks="">{looks}</td>
                <td className="py-3 tabular-nums max-sm:hidden" data-judge-agrees="">{agrees}</td>
              </tr>
            ))}
            {!isProject && wanted === '' && (group === 'all' || group === 'program') && most >= found.length && mayEdit && (
              <tr className="align-top" data-judge="program">
                <td className="py-3 ps-1" />
                <th scope="row" className="min-w-0 py-3 pe-3 text-start font-normal">
                  <ShellLink href={hrefOf({ judge: 'program' })} onClick={onMove} aria-current={open === 'program' ? 'true' : undefined} className="rounded-sm font-semibold hover:text-accent focus-visible:ring-2 focus-visible:ring-accent" data-open-judge="program">{t('studio.judges.list.program')}</ShellLink>
                  <p className="mt-0.5 text-label-sm text-secondary">{t('studio.judges.list.programAbout')}</p>
                </th>
                <td className="py-3 pe-3 max-sm:hidden">{t('studio.judges.looksAt.answer')}</td>
                <td className="py-3 max-sm:hidden">{t('studio.judges.agrees.program')}</td>
              </tr>
            )}
            {hasPrograms && !isProject && wanted === '' && (group === 'all' || group === 'program') && most >= found.length && mayEdit && (
              <tr className="align-top" data-judge="code">
                <td className="py-3 ps-1" />
                <th scope="row" className="min-w-0 py-3 pe-3 text-start font-normal">
                  <ShellLink href={hrefOf({ judge: 'code' })} onClick={onMove} className="rounded-sm font-semibold hover:text-accent focus-visible:ring-2 focus-visible:ring-accent" data-open-judge="code">{t('studio.judges.list.code')}</ShellLink>
                  <p className="mt-0.5 text-label-sm text-secondary">{t('studio.judges.list.codeAbout')}</p>
                </th>
                <td className="py-3 pe-3 max-sm:hidden">{t('studio.judges.looksAt.answer')}</td>
                <td className="py-3 max-sm:hidden">{t('studio.judges.agrees.program')}</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
      {found.length > most && <SecondaryButton onClick={() => { next.current = most; setMost(most + PAGE) }} className="w-fit" data-more-judges="">{t('studio.judges.list.more', { shown: formatNumber(most), all: formatNumber(found.length) })}</SecondaryButton>}
      {!mayEdit && <p className="text-label-sm text-secondary">{t('studio.judges.list.mayNot')}</p>}
    </Card>
  )
}
