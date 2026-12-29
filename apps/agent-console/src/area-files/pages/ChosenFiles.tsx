/** What somebody does with the files that are ticked: save them, keep their cases for a legal case, or delete them for ever. */
import { useEffect, useId, useRef, useState } from 'react'
import { addressOf, type Answer, ApiError } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { type Console, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { caseToHold, type ListedFile, nameOfFile, whyStays } from '../look.ts'
import { Refused } from './Refused.tsx'

/** The Runtime deletes no more at once. */
const MOST_DELETED = 200
/** Each one is a file of its own in the folder of the person. */
const MOST_SAVED = 20
/** In a question. */
const MOST_NAMED = 5
/** A browser drops the first of two that begin at the same moment. */
const BETWEEN_SAVES_MS = 400

type Left = Answer<'files.delete'>['left'][number]['why']
const WHY: Record<Left, TextKey> = { gone: 'areaFiles.left.gone', open: 'areaFiles.left.open', held: 'areaFiles.left.held', base: 'areaFiles.left.base', try: 'areaFiles.left.try' }

interface ChosenProps {
  area: AreaOfMe
  chosen: ReadonlyMap<string, ListedFile>
  /** Those that the page shows now. */
  listed: readonly ListedFile[]
  /** When the page heard last. */
  at: number | null
  onChosen(files: ReadonlyMap<string, ListedFile>): void
  refresh(): void
}

interface Outcome {
  deleted: number
  deleting: number
  left: ReadonlyArray<{ name: string; why: Left }>
}

export function ChosenFiles({ area, chosen, listed, at, onChosen, refresh }: ChosenProps) {
  const texts = useTexts()
  const { t } = texts
  const { client, address } = useConsole()
  const id = useId()
  const box = useRef<HTMLHeadingElement>(null)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const done = useRef<{ words: string; outcome: Outcome | null }>({ words: '', outcome: null })
  // what the page has heard since the file was ticked counts
  const now = new Map(listed.map((file) => [file.id, file]))
  const files = [...chosen.values()].map((file) => now.get(file.id) ?? file)
  const mayChange = maySee({ needs: 'files.delete' }, area.roles)
  const open = files.filter(({ mayOpen, kept }) => mayOpen && kept.why !== 'deleting')
  const going = files.filter((file) => whyStays(file) === null)
  const staying = files.flatMap((file) => ((why) => (why === null ? [] : [{ name: nameOfFile(texts, file), why }]))(whyStays(file)))
  const cases = [...new Set(files.flatMap((file) => caseToHold(file) ?? []))]
  const none = files.length === 0
  /** Why a button does nothing now. Null: it does. */
  const because = {
    save: none ? null : open.length < files.length ? t('areaFiles.save.closed', { count: files.length - open.length }) : files.length > MOST_SAVED ? t('areaFiles.save.most', { count: MOST_SAVED }) : null,
    hold: none ? null : cases.length === 0 ? t('areaFiles.hold.none') : null,
    delete: none ? null : files.length > MOST_DELETED ? t('areaFiles.delete.most', { count: MOST_DELETED }) : going.length === 0 ? t('areaFiles.delete.none') : null,
  }
  const reasons = [...new Set([because.save, ...(mayChange ? [because.hold, because.delete] : [])].filter((one) => one !== null))]
  const offBecause = (why: string | null): string | null => (none ? `${id}-none` : why === null ? null : `${id}-why`)
  // whoever ticks the next ones has read it
  useEffect(() => {
    if (!none) setOutcome(null)
  }, [none])
  const finish = (): void => {
    setOutcome(done.current.outcome)
    onChosen(new Map())
    refresh()
  }
  return (
    <section
      aria-labelledby={`${id}-title`}
      data-tour-at="chosen"
      className={`min-w-0 flex-1 basis-80 rounded-lg border bg-sunken px-4 py-4 ${none ? '' : 'z-10 self-end shadow-elev-2 sm:sticky sm:bottom-2'}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 ref={box} id={`${id}-title`} tabIndex={-1} className="me-auto text-label-lg font-semibold">
          {none ? t('areaFiles.chosen.none') : t('areaFiles.chosen', { count: files.length })}
        </h2>
        <Button {...offOf(offBecause(because.save))} onClick={offBecause(because.save) === null ? () => void saveAll(address, area.id, files) : undefined}>
          {t('areaFiles.save')}
        </Button>
        {mayChange && (
          <>
            <ReasonDialog
              label={t('areaFiles.hold')}
              offBecause={offBecause(because.hold)}
              title={t('areaFiles.hold.title', { count: cases.length })}
              confirm={t('areaFiles.hold.go')}
              confirmLook="main"
              reasonLabel={t('areaFiles.hold.reason')}
              send={async (reason) => {
                done.current = { words: t('areaFiles.hold.said', { count: cases.length }), outcome: null }
                for (const one of cases) await holdOne(client, area.id, one, reason)
              }}
              failed={(failure) => <Refused failure={failure} gone="areaFiles.hold.gone" />}
              refresh={refresh}
              at={at}
              hasArrived={() => cases.length === 0}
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
              offBecause={offBecause(because.delete)}
              title={t('areaFiles.delete.title', { count: going.length })}
              confirm={t('areaFiles.delete.go')}
              reasonLabel={t('areaFiles.delete.reason')}
              onOpen={() => (done.current = { words: t('areaFiles.delete.said', { count: going.length }), outcome: null })}
              send={async (reason) => {
                const names = new Map(files.map((file) => [file.id, nameOfFile(texts, file)]))
                const { deleted, left, deleting } = await client('files.delete', { params: { area: area.id }, body: { files: going.map((file) => file.id), reason } }, { timeoutMs: 60_000 })
                done.current = {
                  words: t('areaFiles.delete.said', { count: deleted.length }),
                  outcome: { deleted: deleted.length, deleting, left: left.map(({ file, why }) => ({ name: names.get(file) ?? '', why })) },
                }
              }}
              failed={(failure) => <Refused failure={failure} gone="areaFiles.left.gone" />}
              refresh={refresh}
              at={at}
              hasArrived={() => going.length === 0}
              said={() => done.current.words}
              onDone={finish}
              goesAway={() => box.current}
            >
              <p className="text-label">{t('areaFiles.delete.more')}</p>
              <Names names={going.map((file) => nameOfFile(texts, file))} />
              {staying.length > 0 && <Stayed title={t('areaFiles.delete.stays', { count: staying.length })} left={staying} />}
            </ReasonDialog>
          </>
        )}
      </div>
      {none && !outcome && (
        <p id={`${id}-none`} className="mt-2 text-label text-secondary">
          {t(mayChange ? 'areaFiles.chosen.how' : 'areaFiles.chosen.howToSave')}
        </p>
      )}
      {!none && reasons.length > 0 && (
        <p id={`${id}-why`} className="mt-2 text-label">
          {reasons.join(' ')}
        </p>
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
              <bdi>{name}</bdi>: {t(WHY[why])}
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
