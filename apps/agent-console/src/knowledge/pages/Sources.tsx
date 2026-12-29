/** What a knowledge base reads by itself: its websites, a new one (`/sources/new`), and what became of each page of one (`/sources/<id>`). */
import { useEffect, useId, useRef, useState } from 'react'
import { isHere } from '../../pages/index.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { LinkButton } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { basePath, sourcePath } from '../address.ts'
import { addressIn, givenOf, LIMITS, linesOf, newSource, type Source, type WrittenSource, type WrongSource, wrongSource } from '../sources.ts'
import { listOf, standsOutside } from '../words.ts'
import { useAct } from './act.tsx'
import type { OfBase } from './BasePage.tsx'
import { StandsOutside, WhereIndexIs } from './IndexPlace.tsx'
import { SourceCard, type SourcesAnswer } from './SourceCard.tsx'
import { MainFields, MoreFields, StartField } from './SourceFields.tsx'
import { SourceReport } from './SourceReport.tsx'

export function Sources(of: OfBase) {
  const { base } = of
  const { t, language } = useTexts()
  if (!base.may.change) return <Notice>{t('bases.sources.notYours', { roles: listOf(language, [base.owner, ...base.editors]) })}</Notice>
  if (standsOutside(base))
    return (
      <div className="space-y-4">
        <StandsOutside area={of.area} base={base} hasIndex={false} />
        <WhereIndexIs area={of.area} base={base} />
      </div>
    )
  return <AllSources {...of} />
}

/** While a site is read, its numbers move. */
const [WHILE_READING_MS, USUAL_MS] = [3_000, 30_000]

function AllSources(of: OfBase) {
  const { area, base, known: ofBase, part } = of
  const { t } = useTexts()
  const id = useId()
  const known = useAnswer('knowledge_bases.sources', { params: { area: area.id, base: base.id } }, { every: (last) => (last?.sources.some(({ open }) => open !== null) ? WHILE_READING_MS : USUAL_MS) })
  const { sources } = known.data ?? {}
  // a reading that has ended may have made another version
  const ended = sources?.map(({ id: one, last }) => `${one} ${last?.number ?? 0}`).join()
  const before = useRef(ended)
  const refresh = useRef(ofBase.refresh)
  refresh.current = ofBase.refresh
  useEffect(() => {
    if (before.current !== undefined && before.current !== ended) void refresh.current()
    before.current = ended
  }, [ended])
  const one = sources?.find((source) => source.id === part)
  if (part === 'new' && base.may.set) return <NewSource {...of} sources={known} />
  if (part !== '' && part !== 'new') return <KnownPart known={known} isSecond>{one ? <SourceReport area={area} base={base} source={one} known={known} /> : <Notice>{t('bases.sources.notThere')}</Notice>}</KnownPart>
  return (
    <section aria-labelledby={id} data-tour-at="sources">
      <h2 id={id} className="sr-only">
        {t('bases.tab.sources')}
      </h2>
      <KnownPart known={known} isSecond>
        {sources?.length === 0 && (
          <div className="max-w-3xl space-y-3 rounded-lg border bg-paper px-4 py-4">
            <h3 className="text-label-lg font-semibold">{t('bases.sources.none')}</h3>
            <p className="max-w-prose text-label text-secondary">{t('bases.sources.none.more')}</p>
            {base.may.set ? <LinkButton to={sourcePath(area.id, base.id, 'new')}>{t('bases.sources.first')}</LinkButton> : <p className="text-label">{t('bases.sources.none.owner', { owner: base.owner })}</p>}
          </div>
        )}
        <ul className="space-y-4">{sources?.map((source) => <SourceCard key={source.id} area={area} base={base} source={source} known={known} />)}</ul>
      </KnownPart>
      {isHere({ feature: 'outside_index' }, area) && (
        <div className="mt-4">
          <WhereIndexIs area={area} base={base} />
        </div>
      )}
    </section>
  )
}

const FIELDS = ['start', 'taken', 'depth', 'most', 'repeats', 'title'] as const

function NewSource({ area, base, sources: known }: OfBase & { sources: ReturnType<typeof useAnswer<'knowledge_bases.sources'>> }) {
  const texts = useTexts()
  const { t } = texts
  const { client, address } = useConsole()
  const [written, setWritten] = useState<WrittenSource>(() => newSource(texts))
  const [wrong, setWrong] = useState<WrongSource>({})
  const form = useRef<HTMLFormElement>(null)
  const focusOn = useFocusAfterDrawing()
  const id = useId()
  const act = useAct<SourcesAnswer>(known)
  /** Those that were there before it was sent: after an answer got lost, another one with this address is the new one. */
  const were = useRef<ReadonlySet<string>>(new Set())
  const list = basePath(area.id, base.id, 'sources')
  useEffect(() => form.current?.querySelector('textarea')?.focus(), [])
  const isFull = (known.data?.sources.length ?? 0) >= LIMITS.sources
  const add = (): void => {
    const found = wrongSource(written, { isNew: true })
    setWrong(found)
    const field = FIELDS.find((one) => found[one] !== undefined)
    if (field) return focusOn(() => form.current?.querySelector<HTMLElement>(`[data-field="${field}"] :is(input, select, textarea)`))
    const { title, ...given } = givenOf(written)
    were.current = new Set(known.data?.sources.map((one) => one.id))
    const starts = linesOf(written.start).map(addressIn).join()
    const isMine = (one: Source): boolean => !were.current.has(one.id) && one.website.start.join() === starts
    void act.run(() => client('knowledge_bases.add_source', { params: { area: area.id, base: base.id }, body: { ...given, ...(title !== '' && { title }) } }), {
      isDone: ({ sources }) => sources.some(isMine),
      said: t('bases.sources.added'),
      onDone: () => address.go(list),
    })
  }
  const fields = { written, wrong, onChange: (more: Partial<WrittenSource>) => setWritten({ ...written, ...more }) }
  return (
    <form
      ref={form}
      aria-labelledby={id}
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        add()
      }}
      className="space-y-4 rounded-lg border bg-paper px-4 py-4"
    >
      <div>
        <h2 id={id} className="text-label-lg font-semibold">
          {t('bases.sources.new')}
        </h2>
        <p className="max-w-prose text-label text-secondary">{t('bases.sources.new.more')}</p>
      </div>
      {isFull ? (
        <Notice>{t('bases.refused.tooManySources')}</Notice>
      ) : (
        <>
          <StartField {...fields} isNew />
          <MainFields {...fields} />
          <div className="max-w-2xl space-y-4">
            <MoreFields area={area} {...fields} isNew />
          </div>
          {base.needsApproval && <p className="text-label">{t('bases.sources.new.waits')}</p>}
        </>
      )}
      <div className="flex flex-wrap gap-3">
        {!isFull && (
          <Button type="submit" look="main" disabled={act.isBusy}>
            {t('bases.sources.new.go')}
          </Button>
        )}
        <LinkButton to={list}>{t('reason.back')}</LinkButton>
      </div>
      {act.trouble}
    </form>
  )
}
