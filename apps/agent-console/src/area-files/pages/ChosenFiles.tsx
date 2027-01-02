/** What somebody does with the files that are ticked: save them, keep their cases for a legal case, or delete them for ever. */
import { useEffect, useId, useRef, useState } from 'react'
import { addressOf, type Answer, ApiError } from '../../api/client.ts'
import { inWords } from '../../i18n/in-words.ts'
import type { TextKey } from '../../i18n/index.ts'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { type Console, useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { useKeptBar } from '../../ui/use-kept-bar.ts'
import { caseToHold, type ListedFile, namesOf, whatBecame, whyStays } from '../look.ts'
import { Refused } from './Refused.tsx'

/** The Runtime deletes no more at once. */
const MOST_DELETED = 200
/** The numbers of so many files fit into one address, also on the way through a server of the company that takes no longer one than most do. */
const MOST_ASKED = 100
/** Each one is a file of its own in the folder of the person. */
const MOST_SAVED = 20
/** In a question. */
const MOST_NAMED = 5
/** A browser drops the first of two that begin at the same moment. */
const BETWEEN_SAVES_MS = 400

type Left = Answer<'files.delete'>['left'][number]['why']
const WHY: Record<Left, TextKey> = { gone: 'areaFiles.left.gone', open: 'areaFiles.left.open', held: 'areaFiles.left.held', base: 'areaFiles.left.base', try: 'areaFiles.left.try' }

/**
 * Says from what is ticked at that moment what is ticked then. What the page shows can be older for a moment on a slow computer: whoever ticks a file
 * right after others were deleted does not tick those again.
 */
export type OnChosen = (next: (before: ReadonlyMap<string, ListedFile>) => ReadonlyMap<string, ListedFile>) => void

interface ChosenProps {
  area: AreaOfMe
  chosen: ReadonlyMap<string, ListedFile>
  /** Those that the page shows now. */
  listed: readonly ListedFile[]
  onChosen: OnChosen
  refresh(): void
}

interface Outcome {
  deleted: number
  deleting: number
  left: ReadonlyArray<{ name: string; why: Left }>
}

/** What the Runtime says of the files that are ticked, also of those on other pages of the list. One that is not in it is deleted. */
interface Became {
  at: number
  files: ReadonlyMap<string, ListedFile>
}

export function ChosenFiles({ area, chosen, listed, onChosen, refresh }: ChosenProps) {
  const texts = useTexts()
  const bar = useKeptBar()
  const { t } = texts
  const { client, address } = useConsole()
  const id = useId()
  const box = useRef<HTMLHeadingElement>(null)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const done = useRef<{ words: string; outcome: Outcome | null }>({ words: '', outcome: null })
  /** So often no answer came, for what is ticked now. */
  const [lost, setLost] = useState(0)
  const [parts, setParts] = useState<ReadonlyArray<Became | undefined>>([])
  /** What was sent last. */
  const sent = useRef<{ files: ListedFile[]; cases: string[] }>({ files: [], cases: [] })
  const asked = lost === 0 ? [] : partsOf([...chosen.keys()])
  const known = asked.flatMap((_, index) => parts[index] ?? [])
  const became: Became | null = lost === 0 || known.length < asked.length ? null : { at: Math.min(...known.map(({ at }) => at)), files: new Map(known.flatMap(({ files }) => [...files])) }
  // what the page has heard since the file was ticked counts
  const now = new Map([...(became?.files ?? []), ...listed.map((file) => [file.id, file] as const)])
  const files = [...chosen.values()].map((file) => now.get(file.id) ?? file)
  const mayChange = maySee({ needs: 'files.delete' }, area.roles)
  const open = files.filter(({ mayOpen, kept }) => mayOpen && kept.why !== 'deleting')
  const elsewhere = files.filter(({ staysIn }) => staysIn !== null).length
  const going = files.filter((file) => whyStays(file) === null)
  const names = namesOf(texts, files)
  const staying = files.flatMap((file) => ((why) => (why === null ? [] : [{ name: names.get(file.id)!, why }]))(whyStays(file)))
  const cases = [...new Set(files.flatMap((file) => caseToHold(file) ?? []))]
  const none = files.length === 0
  /** Why a button does nothing now. Null: it does. */
  const because = {
    save: none ? null : open.length < files.length ? t('areaFiles.save.closed', { count: files.length - open.length }) : elsewhere > 0 ? t('areaFiles.save.elsewhere', { count: elsewhere }) : files.length > MOST_SAVED ? t('areaFiles.save.most', { count: MOST_SAVED }) : null,
    hold: none || cases.length > 0 ? null : t(files.some(({ kept }) => kept.why === 'hold') ? 'areaFiles.hold.already' : 'areaFiles.hold.none'),
    delete: none ? null : files.length > MOST_DELETED ? t('areaFiles.delete.most', { count: MOST_DELETED }) : going.length === 0 ? t('areaFiles.delete.none') : null,
  }
  const offBecause = (what: keyof typeof because): string | null => (none ? `${id}-none` : because[what] === null ? null : `${id}-${what}`)
  // whoever ticks the next ones has read it
  useEffect(() => {
    if (!none) setOutcome(null)
  }, [none])
  const choice = [...chosen.keys()].join()
  useEffect(() => {
    setLost(0)
    setParts([])
  }, [choice])
  const finish = (): void => {
    setOutcome(done.current.outcome)
    onChosen(() => new Map())
    refresh()
  }
  const lookAgain = (): void => {
    setLost((times) => times + 1)
    refresh()
  }
  const wasDeleted = (): boolean => {
    const now = became && whatBecame(sent.current.files, became.files)
    if (!now) return false
    done.current = { words: t('areaFiles.delete.said', { count: now.deleted }), outcome: { ...now, left: now.left.map(({ file, why }) => ({ name: names.get(file.id) ?? '', why })) } }
    return true
  }
  const wereHeld = (): boolean => {
    const held = new Set([...(became?.files.values() ?? [])].flatMap(({ case: ofCase, kept }) => (ofCase && kept.why === 'hold' ? [ofCase.id] : [])))
    return sent.current.cases.every((one) => held.has(one))
  }
  return (
    <section
      aria-labelledby={`${id}-title`}
      data-tour-at="chosen"
      ref={bar}
      data-kept-bar
      className={`min-w-0 flex-1 basis-80 rounded-lg border bg-sunken px-4 py-4 ${none ? '' : 'sticky bottom-2 z-10 self-start shadow-elev-2'}`}
    >
      {asked.map((ids, index) => (
        <WhatBecame key={index} area={area.id} ids={ids} times={lost} onKnown={(part) => setParts((all) => Object.assign([...all], { [index]: part }))} />
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <h2 ref={box} id={`${id}-title`} tabIndex={-1} className="me-auto text-label-lg font-semibold">
          {none ? t('areaFiles.chosen.none') : t('areaFiles.chosen', { count: files.length })}
        </h2>
        <div className="flex max-w-full flex-wrap gap-2">
          <Button {...offOf(offBecause('save'))} onClick={offBecause('save') === null ? () => void saveAll(address, area.id, files) : undefined}>
            {t('areaFiles.save')}
          </Button>
          {mayChange && (
            <>
              <ReasonDialog
                label={t('areaFiles.hold')}
                offBecause={offBecause('hold')}
                title={t('areaFiles.hold.title', { count: cases.length })}
                confirm={t('areaFiles.hold.go')}
                confirmLook="main"
                reasonLabel={t('areaFiles.hold.reason')}
                send={async (reason) => {
                  sent.current = { files: [], cases }
                  done.current = { words: t('areaFiles.hold.said', { count: cases.length }), outcome: null }
                  for (const one of cases) await holdOne(client, area.id, one, reason)
                }}
                failed={(failure) => <Refused failure={failure} gone="areaFiles.hold.gone" />}
                refresh={lookAgain}
                at={became?.at ?? null}
                hasArrived={wereHeld}
                said={() => done.current.words}
                onDone={finish}
                goesAway={() => box.current}
              >
                <p className="text-label">{t('areaFiles.hold.more')}</p>
                <Names names={[...new Set(files.filter((file) => caseToHold(file) !== null).map(({ case: ofCase }) => ofCase?.key ?? t('areaFiles.case.forgotten')))]} />
              </ReasonDialog>
              <ReasonDialog
                label={t('areaFiles.delete')}
                look="danger"
                offBecause={offBecause('delete')}
                title={t('areaFiles.delete.title', { count: going.length })}
                confirm={t('areaFiles.delete.go')}
                reasonLabel={t('areaFiles.delete.reason')}
                send={async (reason) => {
                  sent.current = { files: going, cases: [] }
                  const { deleted, left, deleting } = await client('files.delete', { params: { area: area.id }, body: { files: going.map((file) => file.id), reason } }, { timeoutMs: 60_000 })
                  done.current = {
                    words: t('areaFiles.delete.said', { count: deleted.length }),
                    outcome: { deleted: deleted.length, deleting, left: left.map(({ file, why }) => ({ name: names.get(file) ?? '', why })) },
                  }
                }}
                failed={(failure) => <Refused failure={failure} gone="areaFiles.left.gone" />}
                refresh={lookAgain}
                at={became?.at ?? null}
                hasArrived={wasDeleted}
                said={() => done.current.words}
                onDone={finish}
                goesAway={() => box.current}
              >
                <p className="text-label">{t('areaFiles.delete.more')}</p>
                <Names names={going.map(({ id: file }) => names.get(file)!)} />
                {staying.length > 0 && <Stayed title={t('areaFiles.delete.stays', { count: staying.length })} left={staying} />}
              </ReasonDialog>
            </>
          )}
        </div>
      </div>
      {none && !outcome && (
        <p id={`${id}-none`} className="mt-2 text-label text-secondary">
          {t(mayChange ? 'areaFiles.chosen.how' : 'areaFiles.chosen.howToSave')}
        </p>
      )}
      {(mayChange ? (['save', 'hold', 'delete'] as const) : (['save'] as const)).map(
        (what) =>
          because[what] !== null && (
            <p key={what} id={`${id}-${what}`} className="mt-2 text-label">
              {because[what]}
            </p>
          ),
      )}
      {outcome && (
        <div id={`${id}-none`} className="mt-3 text-label">
          {outcome.deleted > 0 && <p className="font-medium">{t('areaFiles.delete.said', { count: outcome.deleted })}</p>}
          {outcome.deleting > 0 && <p>{t('areaFiles.delete.goesOn', { count: outcome.deleting })}</p>}
          {outcome.left.length > 0 && <Stayed title={t('areaFiles.delete.stayed', { count: outcome.left.length })} left={outcome.left} />}
        </div>
      )}
      {mayChange && <p className="mt-2 text-label text-secondary">{t('areaFiles.recordStays')}</p>}
    </section>
  )
}

/** Asks what became of the files, as soon as it can and as long as it stands there. */
function WhatBecame({ area, ids, times, onKnown }: { area: string; ids: string; times: number; onKnown(became: Became): void }) {
  const { data, at, refresh } = useAnswer('files.list', { params: { area }, query: { ids, limit: MOST_ASKED } })
  useEffect(() => void refresh(), [times])
  useEffect(() => {
    if (data && at !== null) onKnown({ at, files: new Map(data.files.map((file) => [file.id, file])) })
  }, [data, at])
  return null
}

const partsOf = (ids: readonly string[]): string[] => Array.from({ length: Math.ceil(ids.length / MOST_ASKED) }, (_, index) => ids.slice(index * MOST_ASKED, (index + 1) * MOST_ASKED).join())

const offOf = (because: string | null) => (because === null ? {} : { 'aria-disabled': true, 'aria-describedby': because, className: 'cursor-default opacity-50' })

function Names({ names }: { names: readonly string[] }) {
  const { t } = useTexts()
  return (
    <ul className="list-disc ps-5 text-label">
      {names.slice(0, MOST_NAMED).map((name, index) => (
        // two files can have the same name
        <li key={index} className="wrap-anywhere">
          <bdi>{name}</bdi>
        </li>
      ))}
      {names.length > MOST_NAMED && <li>{t('areaFiles.andMore', { count: names.length - MOST_NAMED })}</li>}
    </ul>
  )
}

function Stayed({ title, left }: { title: string; left: Outcome['left'] }) {
  const { t } = useTexts()
  return (
    <div className="mt-2 text-label">
      <Notice title={title}>
        <ul className="list-disc ps-5">
          {left.slice(0, MOST_NAMED).map(({ name, why }, index) => (
            <li key={index} className="wrap-anywhere">
              <bdi>{name}</bdi>: {inWords(t, WHY, why)}
            </li>
          ))}
          {left.length > MOST_NAMED && <li>{t('areaFiles.andMore', { count: left.length - MOST_NAMED })}</li>}
        </ul>
      </Notice>
    </div>
  )
}

/** Somebody else may have put a hold on it already, or the answer to the first try got lost: then it is as this person wants it. */
async function holdOne(client: Console['client'], area: string, one: string, reason: string): Promise<void> {
  try {
    await client('holds.put', { params: { area }, body: { case: one, reason } })
  } catch (error) {
    if (!(error instanceof ApiError && error.reason === 'held')) throw error
  }
}

async function saveAll(address: Console['address'], area: string, files: readonly ListedFile[]): Promise<void> {
  for (const [index, { id }] of files.entries()) {
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, BETWEEN_SAVES_MS))
    const link = document.createElement('a')
    link.href = address.base + addressOf('files.content', { area, file: id })
    // the answer has its name
    link.download = ''
    document.body.append(link)
    link.click()
    link.remove()
  }
}
