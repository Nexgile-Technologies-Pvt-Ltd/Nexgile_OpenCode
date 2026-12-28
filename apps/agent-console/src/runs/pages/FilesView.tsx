/** The files of the case to which a run belongs: what came in, and beside it the one that is chosen, with the places that the agents used. `files/<file>/<page>` in the address. */
import { useEffect, useMemo, useState } from 'react'
import { wordOfType } from '@nexgile/agent-spec/file-kinds'
import type { Answer } from '../../api/client.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { PageViewer } from '../../files/PageViewer.tsx'
import { Reading } from '../../files/Reading.tsx'
import type { FileOfCase, Value } from '../../files/recognised.ts'
import { aboutFileOfCase, isArchive, kindName, standingOf } from '../../files/words.ts'
import { FileLink } from '../../inbox/pages/GivenFiles.tsx'
import { FIELD } from '../../ui/field.ts'
import { sizeOf } from '../../ui/FormField.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { Link } from '../../ui/Link.tsx'
import { useIsLong } from '../../ui/ListForm.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Said, useHeard } from '../../ui/Voice.tsx'
import { valuesOfAgents } from '../agent-values.ts'
import type { Times } from '../times.ts'
import type { RunEventView } from '../types.ts'
import type { Words } from '../words.ts'
import { LongList } from './LongList.tsx'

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
  const file = first ?? files.find(({ id }) => id === chosen)
  useEffect(() => {
    if (first) address.go(areaPath(area.id, 'runs', run, 'files', first.id), { replace: true })
  }, [first, address, area.id, run])
  return (
    <KnownPart known={known} isSecond>
      {files.length === 0 ? (
        <Notice title={hidden > 0 ? t('paper.case.allHidden', { count: hidden }) : t('paper.case.none')}>{t(hidden > 0 ? 'paper.case.allHidden.more' : 'paper.case.none.more')}</Notice>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(18rem,26rem)_minmax(0,1fr)]">
          <CameIn area={area.id} run={run} files={files} hidden={hidden} chosen={file?.id ?? null} />
          {file ? <Chosen key={file.id} area={area.id} run={run} file={file} page={/^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1} values={values} times={times} onCorrected={known.refresh} /> : <Notice>{t('paper.case.unknown')}</Notice>}
        </div>
      )}
    </KnownPart>
  )
}

const LOOKS = { look: 'bg-info-tint', read: 'bg-success-tint' } as const

function CameIn({ area, run, files, hidden, chosen }: { area: string; run: string; files: readonly FileOfCase[]; hidden: number; chosen: string | null }) {
  const texts = useTexts()
  const { t } = texts
  const [looked, setLooked] = useState('')
  const isLong = useIsLong(files.length > MANY)
  const letters = looked.trim().toLocaleLowerCase()
  const shown = letters === '' ? files : files.filter(({ name }) => name.toLocaleLowerCase().includes(letters))
  return (
    <section aria-labelledby="came-in" className="min-w-0 rounded-xl border bg-paper p-4">
      <h2 id="came-in" className="mb-2 text-label-lg font-semibold">
        {t('paper.case.came')}
      </h2>
      {isLong && (
        <label className="mb-2 block text-label">
          <span className="mb-1 block text-secondary">{t('paper.case.find', { count: files.length })}</span>
          <input type="search" value={looked} autoComplete="off" onChange={(event) => setLooked(event.target.value)} className={FIELD} />
        </label>
      )}
      <Said className="mb-2 text-label text-secondary empty:hidden">{letters !== '' && t('paper.case.found', { count: shown.length })}</Said>
      <LongList items={shown} keyOf={({ id }) => id} className="divide-y divide-subtle border-t border-subtle">
        {(file) => {
          const standing = standingOf(file)
          return (
            <li>
              <Link
                to={areaPath(area, 'runs', run, 'files', file.id)}
                aria-current={file.id === chosen ? 'true' : undefined}
                className="flex min-h-11 items-start gap-2.5 px-1 py-2 text-label hover:bg-fill-hover aria-[current=true]:bg-accent-tint"
              >
                <Icon name={wordOfType(file.type) === 'picture' ? 'picture' : 'file'} className="mt-0.5" />
                <span className="min-w-0 flex-1">
                  <bdi className="block font-semibold wrap-anywhere">{visible(file.name)}</bdi>
                  <span className="block break-words text-secondary">{aboutFileOfCase(texts, file)}</span>
                </span>
                {standing && <span className={`mt-0.5 shrink-0 rounded-full px-2.5 py-0.5 font-medium ${LOOKS[standing]}`}>{t(`files.standing.${standing}`)}</span>}
              </Link>
            </li>
          )
        }}
      </LongList>
      {hidden > 0 && <p className="mt-3 text-label text-secondary">{t('paper.case.hidden', { count: hidden })}</p>}
    </section>
  )
}

interface ChosenProps {
  area: string
  run: string
  file: FileOfCase
  page: number
  values: readonly Value[]
  times: Times
  onCorrected(): Promise<void>
}

function Chosen({ area, run, file, page, values, times, onCorrected }: ChosenProps) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  const name = visible(file.name)
  useHeard(() => t('paper.case.shown', { name }), { when: file.id })
  const facts = useMemo(
    () => [kindName(t, file.type), sizeOf(language, file.size), t('inbox.files.by', { who: visible(file.givenBy ?? '') || t('inbox.somebody') }), times.moment(file.addedAt), file.lookedBy === null ? t('inbox.files.notLooked') : t('inbox.files.clean', { program: visible(file.lookedBy) })].join(' · '),
    [file, t, language, times],
  )
  return (
    <section aria-labelledby="chosen-file" className="min-w-0 rounded-xl border bg-sunken p-4">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="chosen-file" className="min-w-0 text-label-lg font-semibold wrap-anywhere">
          <bdi>{name}</bdi>
        </h2>
        {file.state === 'ready' && <FileLink area={area} file={file}>{t('files.save')}</FileLink>}
      </div>
      <p className="mb-4 text-label break-words text-secondary">{facts}</p>
      {file.state !== 'ready' ? null : file.hasPassword && !isArchive(file) ? (
        <Notice>{t('files.password')}</Notice>
      ) : file.hasPictures ? (
        <div className="space-y-4">
          {file.read && (file.recognised === null || file.read.noticed.length > 0) && <Reading read={file.read} />}
          <PageViewer area={area} file={file} values={values} title={t('paper.places.ofAgents')} page={page} goTo={(to) => address.go(areaPath(area, 'runs', run, 'files', file.id, String(to)))} onCorrected={onCorrected} />
        </div>
      ) : file.read ? (
        <Reading read={file.read} />
      ) : (
        <p className="text-label">{t('paper.case.noPages')}</p>
      )}
    </section>
  )
}
