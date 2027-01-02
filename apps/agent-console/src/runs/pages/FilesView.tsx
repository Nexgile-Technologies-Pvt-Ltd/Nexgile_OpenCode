/** The files of the case to which a run belongs: what came in, what the agents made, and beside it the one that is chosen, with the places that the agents used. `files/<file>/<page>` in the address. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { wordOfType } from '@nexgile/agent-spec/file-kinds'
import { addressOf, type Answer } from '../../api/client.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { OPEN_LOCKED } from '../../files/open-locked.ts'
import type { OpenLockedProps } from '../../files/OpenLocked.tsx'
import { DataLook } from '../../files/DataLook.tsx'
import { TableLook } from '../../files/MadeFile.tsx'
import { aboutWritten } from '../../files/written.ts'
import { WrittenLook } from '../../files/WrittenLook.tsx'
import { PageViewer } from '../../files/PageViewer.tsx'
import { PapersLeft } from '../../files/PapersLeft.tsx'
import { Reading } from '../../files/Reading.tsx'
import type { FileOfCase, Value } from '../../files/recognised.ts'
import { aboutFileOfCase, standingOf } from '../../files/holds.ts'
import { iconOf, isArchive, kindName } from '../../files/words.ts'
import { FileLink } from '../../inbox/pages/GivenFiles.tsx'
import { fromWhom } from '../../inbox/file-words.ts'
import { FIELD } from '../../ui/field.ts'
import { sizeOf } from '../../ui/size.ts'
import { Icon } from '../../ui/Icon.tsx'
import { Link } from '../../ui/Link.tsx'
import { useIsLong } from '../../ui/ListForm.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Waiting } from '../../ui/Page.tsx'
import { Said, useHeard } from '../../ui/Voice.tsx'
import { valuesOfAgents } from '../agent-values.ts'
import type { Times } from '../times.ts'
import type { RunEventView } from '../types.ts'
import type { Words } from '../words.ts'
import { LongList } from './LongList.tsx'
import { PlacedFiles } from './PlacedFiles.tsx'

/** With more of them, people look for a name. */
const MANY = 12
const NOTHING: Answer<'runs.files'> = { files: [], hidden: 0 }

export interface FilesViewProps {
  area: AreaOfMe
  run: string
  /** The parts of the address after `files`: the file, and its page. */
  rest: readonly string[]
  /** What the agents of the run have given stands in them. */
  events: readonly RunEventView[]
  words: Words
  times: Times
}

export function FilesView({ area, run, rest: [chosen, page = '1'], events, words, times }: FilesViewProps) {
  const { t } = useTexts()
  const { address } = useConsole()
  const values = useMemo(() => valuesOfAgents(events, words), [events, words])
  const known = useAnswer('runs.files', { params: { area: area.id, run } })
  const { files, hidden } = known.data ?? NOTHING
  // the first one with something to do is open. The address names it then, so that it stays open when it is done, and after a reload
  const first = chosen === undefined ? (files.find((one) => standingOf(one) === 'look') ?? files[0]) : undefined
  const listed = first ?? files.find(({ id }) => id === chosen)
  // an older version of a written file stands in no list: the page of the newest one shows it
  const [older, setOlder] = useState<{ id: string; of: string } | null>(null)
  const file = listed ?? (older?.id === chosen ? files.find(({ id }) => id === older?.of) : undefined)
  useEffect(() => {
    if (first) address.go(areaPath(area.id, 'runs', run, 'files', first.id), { replace: true })
  }, [first, address, area.id, run])
  const goToVersion = (id: string): void => {
    if (file) setOlder({ id, of: file.id })
    address.go(areaPath(area.id, 'runs', run, 'files', id))
  }
  return (
    <KnownPart known={known} isSecond>
      {files.length === 0 ? (
        <Notice title={hidden > 0 ? t('paper.case.allHidden', { count: hidden }) : t('paper.case.none')}>{t(hidden > 0 ? 'paper.case.allHidden.more' : 'paper.case.none.more')}</Notice>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(18rem,26rem)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-4">
            <AllFiles area={area.id} run={run} files={files} hidden={hidden} chosen={file?.id ?? null} />
            <PlacedFiles events={events} times={times} />
          </div>
          {file ? (
            <Chosen key={file.id} area={area.id} run={run} file={file} version={chosen ?? file.id} onVersion={goToVersion} page={/^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1} events={events} values={values} words={words} times={times} onCorrected={known.refresh} />
          ) : (
            chosen !== undefined && <OlderVersion key={chosen} area={area.id} id={chosen} files={files} onFound={(of) => setOlder({ id: chosen, of })} />
          )}
        </div>
      )}
    </KnownPart>
  )
}

/** Somebody has opened the address of a version that a newer one has replaced. */
function OlderVersion({ area, id, files, onFound }: { area: string; id: string; files: readonly FileOfCase[]; onFound(newest: string): void }) {
  const { t } = useTexts()
  const { data, error, isLost } = useAnswer('files.get', { params: { area, file: id } })
  const newest = data?.written ? files.find(({ name, written }) => written !== null && name === data.name)?.id : undefined
  useEffect(() => {
    if (newest) onFound(newest)
  }, [newest, onFound])
  return !newest && (data || error) ? <Notice>{t('paper.case.unknown')}</Notice> : <Waiting isLost={isLost} />
}

const isTable = ({ type }: Pick<FileOfCase, 'type'>): boolean => ['csv', 'excel'].includes(wordOfType(type))

const LOOKS = { look: 'bg-info-tint', read: 'bg-success-tint' } as const

function AllFiles({ area, run, files, hidden, chosen }: { area: string; run: string; files: readonly FileOfCase[]; hidden: number; chosen: string | null }) {
  const { t } = useTexts()
  const [looked, setLooked] = useState('')
  const isLong = useIsLong(files.length > MANY)
  const letters = lookedFor(looked.trim())
  const shown = letters === '' ? files : files.filter(({ name }) => lookedFor(name).includes(letters))
  const [all, found] = [files, shown].map((some) => Object.groupBy(some, ({ madeBy }) => (madeBy === null ? 'came' : 'made'))) as [Lists, Lists]
  const groups = (['came', 'made'] as const).filter((group) => all[group])
  const finder = (
    <>
      {isLong && (
        <label className="mb-2 block text-label">
          <span className="mb-1 block text-secondary">{t('paper.case.find', { count: files.length })}</span>
          <input type="search" value={looked} autoComplete="off" onChange={(event) => setLooked(event.target.value)} className={FIELD} />
        </label>
      )}
      <Said className="mb-2 text-label text-secondary empty:hidden">{letters !== '' && t('paper.case.found', { count: shown.length })}</Said>
    </>
  )
  return (
    <div className="min-w-0 space-y-4">
      {groups.length > 1 && finder}
      {groups.map((group) => (
        <section key={group} aria-labelledby={`${group}-files`} className="rounded-xl border bg-paper p-4">
          <h2 id={`${group}-files`} className="mb-2 text-label-lg font-semibold">
            {t(`paper.case.${group}`)}
          </h2>
          {groups.length === 1 && finder}
          <LongList items={found[group] ?? []} keyOf={({ id }) => id} className="divide-y divide-subtle border-t border-subtle">
            {(file) => <InList area={area} file={file} files={files} to={areaPath(area, 'runs', run, 'files', file.id)} isChosen={file.id === chosen} />}
          </LongList>
        </section>
      ))}
      {hidden > 0 && <p className="text-label text-secondary">{t('paper.case.hidden', { count: hidden })}</p>}
    </div>
  )
}
type Lists = Partial<Record<'came' | 'made', FileOfCase[]>>

function InList({ area, file, files, to, isChosen }: { area: string; file: FileOfCase; files: readonly FileOfCase[]; to: string; isChosen: boolean }) {
  const texts = useTexts()
  const { address } = useConsole()
  const standing = standingOf(file)
  const isMade = file.madeBy !== null
  return (
    <li className={isChosen ? 'flex rounded-lg bg-accent-tint' : 'flex'}>
      <Link to={to} aria-current={isChosen ? 'true' : undefined} className="flex min-h-11 min-w-0 flex-1 items-start gap-2.5 rounded-lg px-1 py-2 text-label hover:bg-fill-hover">
        <Icon name={iconOf(file.type)} className="mt-0.5" />
        <span className="min-w-0 flex-1">
          <bdi className="block font-semibold wrap-anywhere">{visible(file.name)}</bdi>
          <span className="block break-words text-secondary">{file.written ? aboutWritten(texts, file, files) : aboutFileOfCase(texts, file)}</span>
        </span>
        {standing && <span className={`mt-0.5 shrink-0 rounded-full px-2.5 py-0.5 font-medium ${LOOKS[standing]}`}>{texts.t(`files.standing.${standing}`)}</span>}
      </Link>
      {isMade && file.state === 'ready' && !file.isShut && (
        <a href={address.base + addressOf('files.content', { area, file: file.id })} target="_blank" rel="noopener" aria-label={texts.t('written.download.of', { name: visible(file.name) })} className="flex min-w-11 shrink-0 items-center justify-center text-secondary hover:bg-fill-hover hover:text-primary">
          <Icon name="download" />
        </a>
      )}
    </li>
  )
}

interface ChosenProps {
  area: string
  run: string
  file: FileOfCase
  /** The version of a written file that the address names: this one, or one that it has replaced. */
  version: string
  onVersion(version: string): void
  page: number
  events: readonly RunEventView[]
  values: readonly Value[]
  words: Words
  times: Times
  onCorrected(): Promise<void>
}

type FactsProps = Pick<ChosenProps, 'file' | 'words' | 'times'>

function Facts({ file, words, times }: FactsProps) {
  const texts = useTexts()
  const { t, language } = texts
  const said = [kindName(t, file.type), sizeOf(language, file.size), fromWhom(texts, { ...file, version: file.written?.version ?? null }, (agent) => words.agent(agent)), times.moment(file.addedAt), file.lookedBy === null ? t('inbox.files.notLooked') : t('inbox.files.clean', { program: visible(file.lookedBy) })]
  return <p className="text-label break-words text-secondary">{said.join(' · ')}</p>
}

/** Another version can be of another day, and of another step. */
function FactsOfVersion({ area, version, ...rest }: Omit<FactsProps, 'file'> & { area: string; version: string }) {
  const { data } = useAnswer('files.get', { params: { area, file: version } })
  return data ? <Facts file={data} {...rest} /> : <p className="text-label">{'\u00A0'}</p>
}

/** The words for which the agent got this picture, as the record of this run has them. */
function ToldToDraw({ events, version }: Pick<ChosenProps, 'events' | 'version'>) {
  const { t } = useTexts()
  const told = events.flatMap(({ event, values }) => (values === 'shown' && event.type === 'file.written' && event.v === 2 && event.file === version && event.drawn?.words ? [event.drawn.words] : []))[0]
  return (
    told !== undefined && (
      <details className="mt-2 text-label">
        <summary className="min-h-6 cursor-pointer font-medium pointer-coarse:py-3">{t('written.drawn.words')}</summary>
        <p dir="auto" className="mt-1 break-words whitespace-pre-wrap">
          {visible(told)}
        </p>
      </details>
    )
  )
}

function Chosen({ area, run, file, version, onVersion, page, events, values, words, times, onCorrected }: ChosenProps) {
  const { t } = useTexts()
  const { address } = useConsole()
  const name = visible(file.name)
  useHeard(() => t('paper.case.shown', { name }), { when: file.id })
  const title = (
    <h2 id="chosen-file" className="min-w-0 text-label-lg font-semibold wrap-anywhere">
      <bdi>{name}</bdi>
    </h2>
  )
  const goTo = (to: number): void => address.go(areaPath(area, 'runs', run, 'files', version, String(to)))
  if (file.isShut)
    return (
      <Box>
        {title}
        <div className="mb-3">
          <Facts file={file} words={words} times={times} />
        </div>
        <Notice>{t('files.shut')}</Notice>
      </Box>
    )
  if (file.written && file.state === 'ready')
    return (
      <Box>
        <WrittenLook
          area={area}
          file={file}
          title={title}
          level="h3"
          about={(id) => (
            <>
              {id === file.id ? <Facts file={file} words={words} times={times} /> : <FactsOfVersion key={id} area={area} version={id} words={words} times={times} />}
              <ToldToDraw key={id} events={events} version={id} />
            </>
          )}
          standsIn={file.written.standsIn}
          version={version}
          onVersion={onVersion}
          pageShown={page}
          goTo={goTo}
          {...(file.written.holds === null && { onCounted: () => void onCorrected() })}
        />
      </Box>
    )
  // what does not fit the shape of a file is no file: somebody sees what came, and nobody saves it
  if (file.madeBy !== null && file.state === 'refused')
    return (
      <Box>
        {title}
        <p className="mb-3 text-label text-secondary">{times.moment(file.addedAt)}</p>
        <div className="space-y-3">
          <Notice>{t('written.unfit.why')}</Notice>
          <DataLook area={area} file={file} />
        </div>
      </Box>
    )
  return (
    <Box>
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        {title}
        {file.state === 'ready' && <FileLink area={area} file={file}>{t('files.save')}</FileLink>}
      </div>
      <div className="mb-4">
        <Facts file={file} words={words} times={times} />
      </div>
      {file.lock?.how && <p className="mb-4 text-label break-words text-secondary">{t(`files.lock.${file.lock.how}`)}</p>}
      {file.lock?.mayOpen && (
        <div className="mb-4">
          {file.lock.state === 'closed' && <p className="mb-2 text-label">{t('files.password')}</p>}
          <OpenPage<OpenLockedProps> page={OPEN_LOCKED} isQuiet area={area} file={{ id: file.id, name: file.name, isPartly: file.lock.state === 'partly' }} onOpened={() => void onCorrected()} />
        </div>
      )}
      {file.state !== 'ready' ? null : file.hasPassword && !isArchive(file) ? (
        !file.lock?.mayOpen && <Notice>{t('files.password')}</Notice>
      ) : file.hasPictures ? (
        <div className="space-y-4">
          {file.read && (file.recognised === null || file.read.noticed.length > 0) && <Reading read={file.read} />}
          <PapersLeft file={file} goTo={goTo} />
          <PageViewer area={area} file={file} values={values} title={t('paper.places.ofAgents')} page={page} goTo={goTo} onCorrected={onCorrected} />
        </div>
      ) : isTable(file) ? (
        <div className="space-y-4">
          <TableLook area={area} file={file} />
          {file.read && <Reading read={file.read} />}
        </div>
      ) : file.read ? (
        <Reading read={file.read} />
      ) : (
        <p className="text-label">{t('paper.case.noPages')}</p>
      )}
    </Box>
  )
}

const Box = ({ children }: { children: ReactNode }) => (
  <section aria-labelledby="chosen-file" className="min-w-0 rounded-xl border bg-sunken p-4">
    {children}
  </section>
)
