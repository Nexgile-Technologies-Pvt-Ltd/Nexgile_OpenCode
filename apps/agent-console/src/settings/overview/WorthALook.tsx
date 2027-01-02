/** "Worth a look" (SEE-6): what is unusual in the record of the area, each with why, and who has seen it. It never says that somebody did wrong. */
import { serverNow } from '@nexgile/ui/server-clock'
import { useRef, useState } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { type Times, timesIn } from '../../runs/times.ts'
import { type Shown, useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import type { Answer } from '../../api/client.ts'
import { useActWith } from '../../ui/act.tsx'
import { Button } from '../../ui/Button.tsx'
import { CARD } from '../../ui/card.ts'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { dayIn } from '../../ui/time.ts'
import { type Asked, type Look, pathToChanges, timeQuery } from './asked.ts'
import { actorIn, filtersOf, lookWords } from './words.ts'

/** Nobody watches these lines, and the Runtime reads a quarter of the record for them. */
const EVERY_MS = 120_000
/** So many stand there at first. */
const FEW = 7
const WHY: Readonly<Record<string, TextKey>> = { seen_already: 'changes.over.see.already', not_seen: 'changes.over.see.notSeen' }

type Looks = Answer<'changes.looks'>
export const useLooks = (area: string, asked: Asked) => useAnswer('changes.looks', { params: { area }, query: timeQuery(asked) }, { every: EVERY_MS })

export function WorthALook({ area, me, asked, known, onList }: { area: AreaOfMe; me: string; asked: Asked; known: Shown<Looks>; /** The list below is asked for something. */ onList(): void }) {
  const texts = useTexts()
  const { t, language } = texts
  const [isLong, setLong] = useOpened('looks', false)
  const heading = useRef<HTMLHeadingElement>(null)
  const { data } = known
  const looks = data?.looks ?? []
  const now = new Date(serverNow()).toISOString()
  const times = timesIn(language, data?.timeZone ?? 'UTC', looks.reduce((first, { at }) => (at < first ? at : first), now), now)
  const isCut = data !== undefined && asked.from === '' && asked.days !== '7' && asked.days !== '30' && asked.days !== '90'
  return (
    <section aria-labelledby="changes-looks" className={CARD}>
      <h2 id="changes-looks" ref={heading} tabIndex={-1} className="text-title">{t('changes.over.looks')}</h2>
      <p className="mb-2 text-label text-secondary">
        {t('changes.over.looks.more')}
        {isCut && ` ${t('changes.over.looks.cut', { from: dayIn(language, data.from) })}`}
      </p>
      <KnownPart known={known} isSecond>
        {looks.length === 0 ? (
          <Notice>
            <p>{t('changes.over.looks.none')}</p>
            <p className="text-secondary">{t('changes.over.looks.none.more')}</p>
          </Notice>
        ) : (
          <>
            <Table
              label={t('changes.over.looks')}
              look="few"
              columns={[{ id: 'what', name: t('changes.over.looks.what') }, { id: 'why', name: t('changes.over.looks.why'), className: 'w-[27%]' }, { id: 'seen', name: t('changes.over.looks.seen'), className: 'w-[30%]' }]}
            >
              {(isLong ? looks : looks.slice(0, FEW)).map((look) => (
                <OneLook key={look.id} area={area} me={me} asked={asked} look={look} times={times} known={known} onList={onList} toHeading={() => heading.current} />
              ))}
            </Table>
            <div className="mt-3 flex flex-wrap items-center gap-3 empty:hidden">
              {looks.length > FEW && (
                <Button aria-expanded={isLong} onClick={() => setLong(!isLong)}>
                  {isLong ? t('changes.over.looks.fewer') : t('changes.over.looks.all', { count: looks.length })}
                </Button>
              )}
              {data !== undefined && data.more > 0 && (isLong || looks.length <= FEW) && <p className="text-label text-secondary">{t('changes.over.looks.others', { count: data.more })}</p>}
            </div>
          </>
        )}
      </KnownPart>
    </section>
  )
}

interface OneLookProps {
  area: AreaOfMe
  me: string
  asked: Asked
  look: Look
  times: Times
  known: Shown<Looks>
  onList(): void
  toHeading(): HTMLElement | null
}

function OneLook({ area, me, asked, look, times, known, onList, toHeading }: OneLookProps) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  /** Somebody writes a note: the dialog stays with it, also when another one was faster. */
  const [isWriting, setWriting] = useState(false)
  const { what, why, tone } = lookWords(texts, look, times)
  const { id, seen } = look
  const params = { area: area.id }
  const filters = filtersOf(look)
  const mayUnsee = seen !== null && (seen.by?.id === me || area.roles.includes('administrator'))
  const words = { unsure: 'changes.over.see.unsure', refused: (error: NonNullable<Failure['error']>) => <NotTaken error={error} /> } as const
  const act = useActWith(known, words)
  const isUnseen = (data: Looks): boolean => data.looks.every((one) => one.id !== id || one.seen === null)
  return (
    <Row data-look={look.kind}>
      <RowName>
        {what}
        {filters && (
          <>
            {' '}
            <Link to={pathToChanges(area.id, asked, filters)} onClick={onList} aria-label={t('changes.over.look.inList.named', { what })} className="text-label whitespace-nowrap underline underline-offset-2">
              {t('changes.over.look.inList')}
            </Link>
          </>
        )}
      </RowName>
      <Cell of="why"><Pill tone={tone} hasName>{why}</Pill></Cell>
      <Cell of="seen">
        {seen === null || isWriting ? (
          <ReasonDialog
            label={t('changes.over.see')}
            named={t('changes.over.see.named', { what })}
            title={t('changes.over.see.title')}
            confirm={t('changes.over.see.now')}
            confirmLook="main"
            reasonLabel={t('changes.over.see.note')}
            send={(note) => client('changes.see', { params, body: { id, note } })}
            failed={({ error, isHeard }) => (error === null ? <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'changes.over.see.unsure')}</Notice> : <NotTaken error={error} />)}
            refresh={() => void known.refresh()}
            at={known.at}
            hasArrived={({ reason }) => known.data?.looks.some((one) => one.id === id && one.seen?.by?.id === me && one.seen.note === reason) ?? false}
            said={() => t('changes.over.see.said')}
            onDone={() => void known.refresh()}
            onOpen={() => setWriting(true)}
            onClose={() => setWriting(false)}
            goesAway={toHeading}
          >
            <p className="font-medium wrap-anywhere">{what}</p>
            <p className="text-label text-secondary">{t('changes.over.see.more')}</p>
          </ReasonDialog>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <p className="min-w-0 rounded-lg bg-fill-selected px-2.5 py-1 text-label wrap-anywhere">
              {t('changes.over.look.seenBy', { name: seen.by ? actorIn(texts, seen.by) : t('shell.somebody'), note: visible(seen.note) })}
              <span className="block text-label-sm text-secondary">{times.moment(seen.at)}</span>
            </p>
            {mayUnsee && (
              <Button
                aria-label={t('changes.over.unsee.named', { what })}
                disabled={act.isBusy}
                onClick={() => void act.run(() => client('changes.unsee', { params, body: { id } }), { isDone: isUnseen, said: t('changes.over.unsee.said'), onDone: () => toHeading()?.focus() })}
              >
                {t('changes.over.unsee')}
              </Button>
            )}
            {act.trouble}
          </div>
        )}
      </Cell>
    </Row>
  )
}

function NotTaken({ error }: { error: NonNullable<Failure['error']> }) {
  const { t } = useTexts()
  const text = error.status === 404 ? 'changes.over.see.gone' : WHY[error.reason ?? '']
  return text ? <Notice kind="bad">{t(text)}</Notice> : <ErrorWords error={error} />
}
