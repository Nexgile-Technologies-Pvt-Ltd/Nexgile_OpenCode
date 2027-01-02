/** `areas/<area>/changes/print`: the overview for paper or a PDF (SEE-6), with who made it, when, for which area and which time. It has every number in words. */
import { serverNow } from '@nexgile/ui/server-clock'
import type { ReactNode } from 'react'
import { inWords } from '../../i18n/in-words.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { timesIn } from '../../runs/times.ts'
import { useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { nameInList } from '../../ui/ForTests.tsx'
import { Button } from '../../ui/Button.tsx'
import { LinkButton } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Failed, Page, Waiting } from '../../ui/Page.tsx'
import { dayIn, momentIn } from '../../ui/time.ts'
import { settingName } from '../words.ts'
import { askedOf, pathToChanges } from './asked.ts'
import { useTiles } from './Numbers.tsx'
import { useFilterWords, useNumbers } from './Overview.tsx'
import { sealWords, useSeal } from './SealCard.tsx'
import { actorIn, daysIn, lookWords, numberIn, RESULT_NAMES, shareIn } from './words.ts'
import { useLooks } from './WorthALook.tsx'

const CELL = 'px-2 py-1 align-top'

/** Every column but the first one has numbers. */
function Lines({ title, head, rows }: { title: string; head: readonly string[]; rows: ReadonlyArray<readonly string[]> }) {
  return (
    <section className="mt-6 break-inside-avoid-page">
      <h2 className="mb-1 text-label-lg font-semibold">{title}</h2>
      <table className="w-full border-collapse text-label tabular-nums">
        <thead>
          <tr>{head.map((name, index) => <th key={index} scope="col" className={`${CELL} border-b font-semibold ${index > 0 ? 'text-end' : 'text-start'}`}>{name}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((cells, row) => (
            <tr key={row} className="break-inside-avoid border-t border-subtle">
              {cells.map((cell, index) => index === 0
                ? <th key={index} scope="row" className={`${CELL} min-w-26 text-start font-normal wrap-anywhere`}>{cell}</th>
                : <td key={index} className={`${CELL} text-end`}>{cell}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

export function Paper({ area, me }: { area: AreaOfMe; me: { name: string } }) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  usePlace()
  const asked = askedOf(address.query())
  const [numbers, looks, seal] = [useNumbers(area.id, asked), useLooks(area.id, asked), useSeal(area.id)]
  const filters = useFilterWords(asked, numbers.data?.person)
  const error = numbers.error ?? looks.error ?? seal.error
  const isReady = numbers.data !== undefined && looks.data !== undefined && seal.data !== undefined
  return (
    <Page title={t('changes.over.paper')}>
      <div className="max-w-4xl">
        <div className="mb-4 flex flex-wrap gap-3 print:hidden">
          <Button look="main" disabled={!isReady} onClick={() => window.print()}>{t('changes.over.paper.print')}</Button>
          <LinkButton to={pathToChanges(area.id, asked)}>{t('changes.over.paper.toPage')}</LinkButton>
        </div>
        {error ? <Failed error={error} refresh={numbers.refresh} isPage /> : isReady ? <Sheet area={area} me={me} numbers={numbers.data!} looks={looks.data!} seal={seal.data!} filters={filters.map(({ words }) => words).join(', ')} at={momentIn(language, serverNow(), numbers.data!.timeZone)} /> : <Waiting label={t('changes.over.paper.waits')} isLost={[numbers, looks, seal].some(({ isLost }) => isLost)} />}
      </div>
    </Page>
  )
}

interface SheetProps {
  area: AreaOfMe
  me: { name: string }
  numbers: NonNullable<ReturnType<typeof useNumbers>['data']>
  looks: NonNullable<ReturnType<typeof useLooks>['data']>
  seal: NonNullable<ReturnType<typeof useSeal>['data']>
  filters: string
  /** When it was made. */
  at: string
}

function Sheet({ area, me, numbers, looks, seal, filters, at }: SheetProps): ReactNode {
  const texts = useTexts()
  const { t, language } = texts
  const { timeZone, from, to, before, times, step, sums, results, names, otherNames } = numbers
  const tiles = useTiles(numbers)
  const now = new Date(serverNow()).toISOString()
  const moments = timesIn(language, timeZone, looks.looks.reduce((first, one) => (one.at < first ? one.at : first), now), now)
  const number = (value: number): string => numberIn(texts, value)
  const share = (name: string, count: number): string[] => [name, number(count), shareIn(texts, count, sums.all)]
  const { title, lines } = sealWords(texts, seal, timeZone, momentIn(language, Date.parse(seal.checkedAt), timeZone))
  return (
    <div data-paper="">
      <p className="text-title">{visible(nameInList(t, area))}</p>
      <p>{t('changes.over.paper.time', { span: daysIn(texts, from, to), zone: timeZone })}</p>
      {filters !== '' && <p>{t('changes.over.paper.only', { filters })}</p>}
      <p className="text-secondary">{t('runs.printed', { who: visible(me.name), at })}</p>
      <Lines
        title={t('changes.over.numbers')}
        head={['', t('changes.over.paper.now'), before ? t('changes.over.paper.before', { span: daysIn(texts, before.from, before.to) }) : t('changes.over.paper.noBefore')]}
        rows={tiles.map(({ label, value, before: was }) => [label, value, was ?? '–'])}
      />
      {sums.all > 0 && (
        <>
          <Lines
            title={t(`changes.over.by.${step}`)}
            head={[t('changes.over.paper.when'), t('changes.over.paper.count'), t('changes.over.paper.notDone')]}
            rows={times.filter(({ all }) => all > 0).map((one) => [daysIn(texts, one.from, one.to), number(one.all), number(one.notDone)])}
          />
          <Lines title={t('changes.over.byResult')} head={[t('changes.over.result'), t('changes.over.paper.count'), t('changes.over.paper.share')]} rows={results.map(({ result, count }) => share(inWords(t, RESULT_NAMES, result), count))} />
          <Lines
            title={t('changes.over.byName')}
            head={[t('changes.setting'), t('changes.over.paper.count'), t('changes.over.paper.share')]}
            rows={[...names.map(({ name, count }) => share(settingName(texts, name), count)), ...(otherNames.names > 0 ? [share(t('changes.over.otherNames', { count: otherNames.names }), otherNames.count)] : [])]}
          />
        </>
      )}
      <section className="mt-6 text-label">
        <h2 className="mb-1 text-label-lg font-semibold">{t('changes.over.looks')}</h2>
        {looks.looks.length === 0 && <p>{t('changes.over.looks.none')}</p>}
        <ul className="divide-y divide-subtle">
          {looks.looks.map((look) => {
            const { what, why } = lookWords(texts, look, moments)
            const { seen } = look
            return (
              <li key={look.id} className="break-inside-avoid px-2 py-1.5 wrap-anywhere">
                <p className="font-medium">{what}</p>
                <p>{t('changes.over.looks.why')}: {why}</p>
                <p>{t('changes.over.looks.seen')}: {seen === null ? t('changes.over.paper.notSeen') : `${seen.by ? actorIn(texts, seen.by) : t('shell.somebody')}, ${moments.moment(seen.at)}: ${visible(seen.note)}`}</p>
              </li>
            )
          })}
        </ul>
        {looks.from > from && <p className="mt-1 text-secondary">{t('changes.over.looks.cut', { from: dayIn(language, looks.from) })}</p>}
        {looks.more > 0 && <p className="mt-1 text-secondary">{t('changes.over.looks.others', { count: looks.more })}</p>}
      </section>
      <section className="mt-6 break-inside-avoid">
        <h2 className="mb-1 text-label-lg font-semibold">{t('changes.over.seal')}</h2>
        <p className="font-medium">{title}</p>
        {lines.map((line) => <p key={line} className="text-label">{line}</p>)}
      </section>
    </div>
  )
}
