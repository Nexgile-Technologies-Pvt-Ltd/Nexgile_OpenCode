/** The models of a maker: what each reads at once, what it costs, and how a test of it went (BLD-1). The same list stands beside the form and on the page of a connection that is saved. */
import { isOld } from '@nexgile/agent-spec/model-makers'
import { type FormEvent, type ReactNode, useState } from 'react'
import { useLinesShown } from '@nexgile/ui/page-search'
import type { ApiError } from '../../api/client.ts'
import { useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import { Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { dayIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'
import { notAllowedText } from '../not-allowed.ts'
import { EachLine } from '../pages/TestLines.tsx'
import { dollarsIn, numberIn, problemText } from '../words.ts'
import { foundIn, type Forbidden, type Line, type ModelOfMaker, mostlyFrom, resultOf } from './makers.ts'
import { Outside } from './MakerFacts.tsx'

/** How a test of a model went. */
export type Tried =
  | { state: 'running' }
  /** `problem`: why it does no work at all. */
  | { state: 'over'; problem: { code: string; message: string } | null; lines: readonly Line[] }
  | { state: 'too_long' }
  | { state: 'not_allowed'; notAllowed: Forbidden | null }
  | { state: 'failed'; error: ApiError | Lost }
export type AllTried = ReadonlyMap<string, Tried>

export interface MakerModelsProps {
  models: readonly ModelOfMaker[]
  /** Today in the area. */
  today: string
  /** So many more of the list make no texts. */
  others: number
  isWhole: boolean
  tried: AllTried
  /** Null: nothing can be asked now. */
  test: ((model: ModelOfMaker) => void) | null
  /** Somebody has typed a name that the list does not have. */
  add(model: string): void
  /** What else can be done with a model. */
  more?(model: ModelOfMaker): ReactNode
}

const FIRST = 20
const FEW = 8

export function MakerModels({ models, today, others, isWhole, tried, test, add, more }: MakerModelsProps) {
  const { t, language } = useTexts()
  const [search, setSearch] = useOpened('find a model', '')
  const [soMany, setShown] = useOpened('models', FIRST)
  const shown = useLinesShown(soMany)
  const [named, setNamed] = useState('')
  const found = foundIn(models, search)
  const usual = mostlyFrom(models)
  const name = named.trim()
  const isThere = models.some(({ model }) => model === name)
  const send = (event: FormEvent): void => {
    event.preventDefault()
    if (name === '') return
    if (!isThere) add(name)
    setNamed('')
    setSearch(name)
  }
  return (
    <>
      <p className="text-label text-secondary">
        {usual === null ? t('models.makers.list.what.noPrices') : t('models.makers.list.what', { day: dayIn(language, usual.day) })}
        {usual !== null && (
          <>
            {' '}
            <Outside to={usual.page}>{t('models.makers.prices.page')}</Outside>
          </>
        )}
      </p>
      {models.length > FEW && (
        <div>
          <label className="mb-1 block text-label font-medium">
            {t('models.makers.search')}
            <input
              type="search"
              value={search}
              maxLength={200}
              autoComplete="off"
              spellCheck={false}
              className={`mt-1 font-normal ${FIELD}`}
              onChange={(event) => {
                setSearch(event.target.value)
                setShown(FIRST)
              }}
            />
          </label>
          <Said className="text-label text-secondary">{t('models.makers.count', { count: found.length })}</Said>
        </div>
      )}
      {found.length === 0 && <p className="text-label">{t(models.length === 0 ? 'models.makers.none' : 'models.makers.nothing')}</p>}
      {found.length > 0 && (
        <Table
          label={t('models.makers.models')}
          look={more ? 'numbers' : 'short'}
          isInCard
          columns={[
            { id: 'model', name: t('models.makers.column.model'), className: 'w-[34%]' },
            { id: 'reads', name: t('models.makers.column.reads') },
            { id: 'price', name: t('models.makers.column.price') },
            { id: 'test', name: t('models.makers.column.test'), className: 'w-[28%]' },
            ...(more ? [{ id: 'more', name: t('models.makers.column.more'), isUnseen: true }] : []),
          ]}
        >
          {found.slice(0, shown).map((one) => (
            <Row key={one.model}>
              <RowName>
                <span className="font-medium">{visible(one.model)}</span>
                <Marks one={one} today={today} />
              </RowName>
              <Cell of="reads" className="whitespace-nowrap tabular-nums">
                {one.reads === null ? t('models.makers.notKnown') : numberIn(language, one.reads)}
              </Cell>
              <Cell of="price" className="tabular-nums">
                <Price one={one} today={today} usual={usual} />
              </Cell>
              <Cell of="test">
                <Result one={one} tried={tried.get(one.model) ?? null} test={one.notAllowed === null ? test : null} />
              </Cell>
              {more && <Cell className="whitespace-nowrap wrap-normal @2xl:text-end">{more(one)}</Cell>}
            </Row>
          ))}
        </Table>
      )}
      {found.length > shown && <Button onClick={() => setShown(shown + FIRST)}>{t('models.more', { count: found.length - shown })}</Button>}
      {(others > 0 || !isWhole) && (
        <p className="text-label text-secondary">
          {others > 0 && t('models.makers.others', { count: others })} {!isWhole && t('models.makers.cut')}
        </p>
      )}
      <form onSubmit={send} className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 basis-48 text-label font-medium">
          {t('models.makers.other')}
          <input value={named} maxLength={2048} autoComplete="off" autoCapitalize="none" spellCheck={false} dir="ltr" className={`mt-1 font-normal ${FIELD}`} onChange={(event) => setNamed(event.target.value)} />
        </label>
        <Button type="submit">{t('models.makers.other.add')}</Button>
      </form>
    </>
  )
}

/** What somebody has to know before they choose it. */
function Marks({ one: { title, model, ends, onlyTries, tools, notAllowed }, today }: { one: ModelOfMaker; today: string }) {
  const texts = useTexts()
  const { t, language } = texts
  const hasEnded = ends !== null && ends < today
  return (
    <>
      {title !== null && title !== model && <span className="block text-secondary">{visible(title)}</span>}
      <span className="mt-1 flex flex-wrap gap-1 empty:hidden">
        {ends !== null && <Pill tone={hasEnded ? 'bad' : 'info'}>{t(hasEnded ? 'models.makers.ended' : 'models.makers.ends', { day: dayIn(language, ends) })}</Pill>}
        {onlyTries && <Pill tone="info">{t('models.onlyTries')}</Pill>}
        {tools === false && <Pill>{t('models.makers.noTools')}</Pill>}
      </span>
      {notAllowed && <span className="mt-1 block text-destructive">{notAllowedText(texts, notAllowed, 'choose')}</span>}
    </>
  )
}

/** With our own prices, and with what the maker says today where that is another one. */
function Price({ one: { price, now }, today, usual }: { one: ModelOfMaker; today: string; usual: { day: string; page: string } | null }) {
  const { t, language } = useTexts()
  const pair = ({ input, output }: { input: string; output: string }): string => `${dollarsIn(language, input)} / ${dollarsIn(language, output)}`
  const source = price?.source ?? null
  const old = source !== null && isOld(source.day, today)
  return (
    <>
      {price || now ? <span className="whitespace-nowrap">{pair(price ?? now!)}</span> : <Pill>{t('models.makers.noPrice')}</Pill>}
      {!price && now && <span className="block text-secondary">{t('models.makers.price.maker')}</span>}
      {price && now && <span className="block text-secondary">{t('models.makers.price.now', { price: pair(now) })}</span>}
      {source !== null && (old || source.day !== usual?.day || source.page !== usual.page) && (
        <span className="block text-secondary">
          <Outside to={source.page}>{t(old ? 'models.makers.price.old' : 'models.makers.price.of', { day: dayIn(language, source.day) })}</Outside>
        </span>
      )}
    </>
  )
}

function Result({ one, tried, test }: { one: ModelOfMaker; tried: Tried | null; test: MakerModelsProps['test'] }) {
  const texts = useTexts()
  const { t, language } = texts
  const again = (words: 'models.test' | 'models.makers.again') =>
    test && (
      <Button aria-label={t(words === 'models.test' ? 'models.makers.test.of' : 'models.makers.again.of', { model: visible(one.model) })} onClick={() => test(one)}>
        {t(words)}
      </Button>
    )
  if (tried === null) return again('models.test')
  if (tried.state === 'running') return <span className="text-secondary">{t('models.test.isTesting')}</span>
  if (tried.state === 'not_allowed') return tried.notAllowed ? notAllowedText(texts, tried.notAllowed, 'choose') : t('models.notAllowed.choose.why')
  if (tried.state === 'over' && tried.problem === null) {
    const { good, count, missing } = resultOf(tried.lines)
    const what = new Intl.ListFormat(language === 'en' ? 'en-GB' : 'de-DE').format(missing.map((question) => t(`models.makers.missing.${question}`)))
    return (
      <details>
        <summary className="cursor-pointer whitespace-nowrap pointer-coarse:py-2">
          <span className="inline-block max-w-[calc(100%-1rem)] align-top whitespace-normal">
            <Pill tone={missing.length === 0 ? 'good' : 'info'}>{missing.length === 0 ? t('models.makers.result', { good, count }) : t('models.makers.result.missing', { good, count, what })}</Pill>
          </span>
        </summary>
        <div className="space-y-2">
          <EachLine lines={tried.lines} />
          {again('models.makers.again')}
        </div>
      </details>
    )
  }
  return (
    <div className="space-y-2">
      {tried.state === 'over' ? (
        <p className="font-medium text-destructive">
          {problemText(texts, tried.problem!)}{' '}
          <span lang="en" className="font-normal text-secondary">
            {visible(tried.problem!.message)}
          </span>
        </p>
      ) : tried.state === 'too_long' ? (
        <p>{t('models.makers.tooLong')}</p>
      ) : tried.error instanceof Lost ? (
        <p>{t('models.makers.lost')}</p>
      ) : (
        <ErrorWords error={tried.error} />
      )}
      {again('models.makers.again')}
    </div>
  )
}
