/** The list of all files of an area, the newest first, and what somebody does with those that are ticked in it. */
import { type ReactNode, useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { inWords } from '../../i18n/in-words.ts'
import type { TextKey } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { type Kind, kindsInWords } from '../../pages/kinds.ts'
import { areaPath } from '../../state/address.ts'
import { type Shown, useConsole, useNow, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { sizeOf } from '../../ui/size.ts'
import { visible } from '../../ui/outside.ts'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { dateIn, momentIn } from '../../ui/time.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { addressText, ageIn, isLooking, type ListedFile, type Looked, nameOfFile, placeText, type Space, whoText } from '../look.ts'
import { ChosenFiles, type OnChosen } from './ChosenFiles.tsx'
import { FileInHand } from './FileInHand.tsx'
import { Look } from './Look.tsx'
import { roomText } from './Room.tsx'

/** The Runtime counts no more cases with the same file (`files.list`). */
const MOST_COUNTED = 100

interface FileListProps {
  area: AreaOfMe
  looked: Looked
  /** Where in the list this page begins. Empty: with the newest. */
  before: string
  known: Shown<Answer<'files.list'>>
  space: Shown<Space>
  refresh(): void
  /** Stands beside what is ticked. */
  beside: ReactNode
}

export function FileList({ area, looked, before, known, space, refresh, beside }: FileListProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  const { data } = known
  const path = areaPath(area.id, 'files')
  const go = (next: Looked, from = '', replace = false): void => address.go(path + addressText(next, from), { replace, isByPerson: true })
  const lookKey = addressText(looked)
  /** What is ticked, also on the other pages of the list. Another look begins anew: nobody deletes what they do not see any more. */
  const [ticked, setTicked] = useState<{ of: string; files: ReadonlyMap<string, ListedFile> }>({ of: lookKey, files: new Map() })
  const ofThisLook = ({ of, files }: typeof ticked): ReadonlyMap<string, ListedFile> => (of === lookKey ? files : new Map<string, ListedFile>())
  const chosen = ofThisLook(ticked)
  const onChosen: OnChosen = (next) => setTicked((before) => ({ of: lookKey, files: next(ofThisLook(before)) }))
  // the numbers stay while the next ones are on their way
  const last = useRef<Space | null>(null)
  if (space.data) last.current = space.data
  const found = isLooking(looked) ? space.data?.found : null
  const nothing = before !== '' ? t('areaFiles.noMore') : t(isLooking(looked) ? 'areaFiles.nothing' : 'areaFiles.empty')
  useHeard(() => (data === undefined ? null : data.files.length === 0 ? nothing : t(`shell.list.${before === '' ? 'shows' : 'goesOn'}${data.next === null ? '' : '.more'}`, { count: data.files.length })), { when: lookKey + before })
  return (
    <>
      <Look looked={looked} onLook={(next, { isTyped }) => go(next, '', isTyped && looked.search !== '')}>
        {last.current && <p>{roomText(texts, last.current)}</p>}
        {found && <p>{found.files === 0 ? t('areaFiles.found.none') : t('areaFiles.found', { count: found.files, files: found.files.toLocaleString(language), size: sizeOf(language, found.bytes) })}</p>}
      </Look>
      <FileInHand area={area} looked={looked} files={data?.files} go={(next) => go(next)} />
      <div className="flex flex-wrap items-stretch gap-4">
        <section aria-label={t('areaFiles.title')} className="min-w-0 basis-full" data-tour-at="files">
          <KnownPart known={known} isSecond>
            {data && data.files.length === 0 && (
              <Notice>
                {nothing}{' '}
                {(isLooking(looked) || before !== '') && (
                  <Link to={path} className="underline underline-offset-2">
                    {t('areaFiles.showAll')}
                  </Link>
                )}
              </Notice>
            )}
            {data && data.files.length > 0 && <Files area={area.id} files={data.files} timeZone={data.timeZone} chosen={chosen} onChosen={onChosen} />}
            {data && (
              <ListPages
                label={t('areaFiles.pages')}
                back={before === '' ? null : { text: t('areaFiles.newest'), go: () => go(looked) }}
                on={data.next === null ? null : { text: t('agents.list.more'), go: () => go(looked, data.next!) }}
              />
            )}
            {data && data.files.length > 0 && <p className="mt-2 text-label text-secondary">{t('areaFiles.zone', { zone: data.timeZone })}</p>}
          </KnownPart>
        </section>
        <ChosenFiles
          area={area}
          chosen={chosen}
          listed={data?.files ?? []}
          onChosen={onChosen}
          refresh={refresh}
        />
        <div className="min-w-0 flex-1 basis-80">{beside}</div>
      </div>
    </>
  )
}

interface FilesProps {
  area: string
  files: readonly ListedFile[]
  timeZone: string
  chosen: ReadonlyMap<string, ListedFile>
  onChosen: OnChosen
}

function Files({ area, files, timeZone, chosen, onChosen }: FilesProps) {
  const texts = useTexts()
  const { t, language } = texts
  const now = useNow()
  // one that is being deleted cannot be ticked any more
  const there = files.filter(({ kept }) => kept.why !== 'deleting')
  const tick = (some: readonly ListedFile[], isOn: boolean): void =>
    onChosen((before) => {
      const next = new Map(before)
      for (const file of some) isOn ? next.set(file.id, file) : next.delete(file.id)
      return next
    })
  return (
    <Table
      look="many"
      label={t('areaFiles.title')}
      columns={[
        {
          id: 'choose', className: 'w-10', name: (
            <label className="flex min-h-6 items-center @max-4xl:hidden pointer-coarse:min-h-11">
              <input type="checkbox" aria-label={t('areaFiles.tickPage')} checked={there.length > 0 && there.every(({ id }) => chosen.has(id))} disabled={there.length === 0} onChange={({ target }) => tick(there, target.checked)} className="size-4" />
            </label>
          ),
        },
        { id: 'name', name: t('areaFiles.name') },
        { id: 'case', name: t('areaFiles.case') },
        { id: 'who', name: t('areaFiles.who') },
        { id: 'size', name: t('areaFiles.size') },
        { id: 'age', name: t('areaFiles.age') },
        { id: 'kept', name: t('areaFiles.kept') },
      ]}
    >
      {files.map((file) => (
        <Row key={file.id} data-file={file.id}>
          <Cell className="w-10 @max-4xl:absolute @max-4xl:end-2 @max-4xl:top-2 @max-4xl:w-auto">
            {file.kept.why !== 'deleting' && (
              <label className="flex min-h-6 items-center pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:justify-center">
                <input type="checkbox" aria-label={t('areaFiles.tick', { name: nameOfFile(texts, file) })} checked={chosen.has(file.id)} onChange={({ target }) => tick([file], target.checked)} className="size-4 scroll-mb-48" />
              </label>
            )}
          </Cell>
          <RowName className="@max-4xl:pe-10">
            <NameOf area={area} file={file} />
          </RowName>
          <Cell of="case" className="@4xl:min-w-32">
            <CaseOf area={area} file={file} />
          </Cell>
          <Cell of="who" className="@4xl:min-w-28">
            <bdi>{whoText(texts, file)}</bdi>
          </Cell>
          <Cell of="size" className="@4xl:whitespace-nowrap">{sizeOf(language, file.size)}</Cell>
          <Cell of="age" className="@4xl:whitespace-nowrap">
            <time dateTime={file.addedAt} title={momentIn(language, Date.parse(file.addedAt), timeZone)}>
              {ageIn(texts, now - Date.parse(file.addedAt))}
            </time>
          </Cell>
          <Cell of="kept" className="@4xl:min-w-32">
            <KeptOf file={file} now={now} timeZone={timeZone} />
          </Cell>
        </Row>
      ))}
    </Table>
  )
}

function NameOf({ area, file }: { area: string; file: ListedFile }) {
  const texts = useTexts()
  const { t } = texts
  const { id, who, isDrawn, aiWords, kept, personal, sameElsewhere, mayOpen, staysIn, case: ofCase } = file
  const name = <bdi className="font-semibold">{nameOfFile(texts, file)}</bdi>
  const kinds = kindsInWords(texts, personal as Kind[], true)
  return (
    <>
      <span className="inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-1">
        {mayOpen && ofCase?.run && kept.why !== 'deleting' ? (
          <Link to={areaPath(area, 'runs', ofCase.run, 'files', id)} className="min-w-0 underline-offset-2 hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
            {name}
          </Link>
        ) : (
          <span className="min-w-0">{name}</span>
        )}
        {who.kind === 'agent' && <Pill tone="good">{t(isDrawn ? 'areaFiles.byModel' : 'areaFiles.byAgent')}</Pill>}
        {who.kind === 'workflow' && <Pill tone="good">{t(aiWords === null ? 'areaFiles.byWorkflow' : 'areaFiles.byWorkflow.words')}</Pill>}
        {kept.why === 'hold' && <Pill tone="info">{t('areaFiles.held')}</Pill>}
        {personal.length > 0 && <Pill tone="bad">{t('areaFiles.personal')}</Pill>}
      </span>
      {staysIn !== null && <span className="block text-secondary">{t('files.stays', { place: visible(staysIn) })}</span>}
      {kinds !== '' && <span className="block text-secondary">{kinds}</span>}
      {sameElsewhere > 0 && <span className="block text-secondary">{t(sameElsewhere < MOST_COUNTED ? 'areaFiles.same' : 'areaFiles.sameMany', { count: sameElsewhere })}</span>}
    </>
  )
}

function CaseOf({ area, file }: { area: string; file: ListedFile }) {
  const texts = useTexts()
  const { t } = texts
  const { case: ofCase, base } = file
  const key = placeText(texts, file)
  if (base) {
    return (
      <Link to={areaPath(area, 'knowledge-bases', base.id)} className="underline underline-offset-2">
        <bdi>{key}</bdi>
      </Link>
    )
  }
  if (ofCase === null) return <span className="text-secondary">{key}</span>
  return (
    <>
      {ofCase.run ? (
        <Link to={areaPath(area, 'runs', ofCase.run)} className="underline underline-offset-2">
          <bdi>{key}</bdi>
        </Link>
      ) : (
        <bdi>{key}</bdi>
      )}
      {ofCase.isTry && <span className="block text-secondary">{t('areaFiles.case.try')}</span>}
    </>
  )
}

const KEPT = { hold: 'areaFiles.kept.hold', open: 'areaFiles.kept.open', base: 'areaFiles.kept.base', always: 'areaFiles.kept.always', deleting: 'areaFiles.kept.deleting' } as const satisfies Partial<Record<ListedFile['kept']['why'], TextKey>>

function KeptOf({ file: { kept }, now, timeZone }: { file: ListedFile; now: number; timeZone: string }) {
  const { t, language } = useTexts()
  if (kept.why !== 'day' || kept.at === null) return <>{inWords(t, KEPT, kept.why === 'day' ? 'always' : kept.why)}</>
  const at = Date.parse(kept.at)
  return at <= now ? (
    <>{t('areaFiles.kept.now')}</>
  ) : (
    <time dateTime={kept.at} title={momentIn(language, at, timeZone)}>
      {dateIn(language, at, timeZone)}
    </time>
  )
}
