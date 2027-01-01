/**
 * For an administrator: which tables the database has, and a first description of some of them. The program looks at up to 1,000 documents of a collection and
 * says what is missing in some. Nothing of it is kept: somebody repairs the words here, and takes the file to Studio, where people approve it.
 */
import { useId, useRef, useState } from 'react'
import { useMoreLines } from '@nexgile/ui/page-search'
import type { Answer } from '../../api/client.ts'
import { ApiError, Unreachable } from '../../api/client.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { CARD } from '../../ui/card.ts'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Waiting } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { useFound } from '../../work/useFound.tsx'
import { type Drafted, isListIn, together } from '../fields.ts'
import type { OfDatabase } from './AskPage.tsx'
import { DraftCards } from './DraftCards.tsx'

type Listed = NonNullable<Answer<'connections.questions.look'>['seen']>
type There = Listed['tables'][number]
/** So many tables get a first description at once, and a list in documents is one of them. */
const MOST = 50
const AT_ONCE = 50
/** The program has this long for the database, and says then why there is no answer. */
const LONGEST_MS = 120_000

export function LookThere({ area, connection, database: { tables: known, isOfDocuments, studio } }: OfDatabase) {
  const { t } = useTexts()
  const { client, voice } = useConsole()
  const id = useId()
  const focus = useFocusAfterDrawing()
  const heading = useRef<HTMLHeadingElement>(null)
  const [there, setThere] = useState<Listed | null>(null)
  const [drafted, setDrafted] = useState<Drafted | null>(null)
  const [asks, setAsks] = useState<'look' | 'draft' | null>(null)
  const [problem, setProblem] = useState<{ words: string } | { error: ApiError } | 'lost' | null>(null)
  const isBusy = useRef(false)
  const params = { area: area.id, connection }

  /** Both only read, so whoever got no answer presses once more. */
  const ask = async <T,>(what: 'look' | 'draft', send: () => Promise<{ seen: T | null; problem: { message: string } | null }>, use: (seen: T) => string): Promise<void> => {
    if (isBusy.current) return
    isBusy.current = true
    setAsks(what)
    setProblem(null)
    try {
      const { seen, problem: why } = await send()
      if (seen === null) return setProblem({ words: why?.message ?? '' })
      voice.say(use(seen))
      focus(() => heading.current)
    } catch (error) {
      if (!(error instanceof ApiError || error instanceof Unreachable)) throw error
      setProblem(error instanceof ApiError ? { error } : 'lost')
    } finally {
      isBusy.current = false
      setAsks(null)
    }
  }
  const look = () => void ask('look', () => client('connections.questions.look', { params, body: {} }, { timeoutMs: LONGEST_MS }), (seen) => {
    setThere(seen)
    setDrafted(null)
    return t('asking.look.said', { count: together(namesOf(seen.tables)).length })
  })
  const draft = (tables: Array<{ schema: string; name: string }>) => void ask('draft', () => client('connections.questions.draft', { params, body: { tables } }, { timeoutMs: LONGEST_MS }), (seen) => {
    setDrafted(seen)
    return t('asking.draft.said', { count: seen.entries.filter(({ kind }) => kind === 'object').length })
  })
  return (
    <section aria-labelledby={id} data-look className={`${CARD} space-y-3`}>
      <h2 id={id} ref={heading} tabIndex={-1} className="text-title">
        {t(drafted ? 'asking.draft' : 'asking.look')}
      </h2>
      {drafted === null && <p className="text-label text-secondary">{t(isOfDocuments ? 'asking.look.what.documents' : 'asking.look.what')}</p>}
      <div role="alert" className="empty:hidden">
        {problem === 'lost' ? <Notice kind="bad">{t('asking.look.lost')}</Notice> : problem && 'words' in problem ? <Notice kind="bad" title={t('asking.look.no')}>{visible(problem.words)}</Notice> : problem && (problem.error.reason === 'busy' ? <Notice kind="bad">{t('asking.look.busy')}</Notice> : <ErrorWords error={problem.error} />)}
      </div>
      {asks !== null && <Waiting label={t(asks === 'look' ? 'asking.look.asks' : 'asking.draft.asks')} />}
      {drafted ? (
        <DraftCards connection={connection} drafted={drafted} isOfDocuments={isOfDocuments} studio={studio} onBack={() => { setDrafted(null); focus(() => heading.current) }} />
      ) : there === null ? (
        <Button onClick={look} disabled={asks !== null}>{t('asking.look.do')}</Button>
      ) : (
        <Choose there={there} known={known.map(({ place }) => place)} isOfDocuments={isOfDocuments} isOff={asks !== null} onDraft={draft} onLook={look} />
      )}
    </section>
  )
}

const namesOf = (tables: readonly There[]) => tables.map((table) => ({ ...table, place: table.schema === '' ? table.name : `${table.schema}.${table.name}` }))

interface ChooseProps {
  there: Listed
  /** The places that a package describes already. */
  known: readonly string[]
  isOfDocuments: boolean
  isOff: boolean
  onDraft(tables: Array<{ schema: string; name: string }>): void
  onLook(): void
}

function Choose({ there, known, isOfDocuments, isOff, onDraft, onLook }: ChooseProps) {
  const { t, language } = useTexts()
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [most, setMost] = useMoreLines(AT_ONCE)
  const all = together(namesOf(there.tables)).map(([first, ...lists]) => ({ ...first!, lists }))
  const { found, field } = useFound(all, { textsOf: ({ place }) => [place], label: isOfDocuments ? 'asking.find.documents' : 'asking.find', said: 'asking.found' })
  const picked = all.filter(({ place }) => chosen.has(place)).flatMap(({ lists, ...table }) => [table, ...lists.filter((list) => list.readable)])
  const isKnown = ({ place, name }: { place: string; name: string }): boolean => known.some((one) => one === place || one === name || isListIn(place, one) || isListIn(name, one))
  const number = new Intl.NumberFormat(language)
  const turn = (place: string): void => {
    const next = new Set(chosen)
    if (!next.delete(place)) next.add(place)
    setChosen(next)
  }
  return (
    <div className="space-y-3">
      {there.warnings.map((warning) => (
        <Notice key={warning} kind="bad" title={t('asking.look.warning')}>
          {visible(warning)}
        </Notice>
      ))}
      {all.length === 0 ? (
        <Notice>{t(isOfDocuments ? 'asking.look.nothing.documents' : 'asking.look.nothing')}</Notice>
      ) : (
        <>
          {field}
          {found.length === 0 && <p className="text-label text-secondary">{t('asking.notFound')}</p>}
          <fieldset disabled={isOff} className="min-w-0">
            <legend className="mb-1 text-label font-medium">{t(isOfDocuments ? 'asking.choose.documents' : 'asking.choose')}</legend>
            <ul className="max-h-96 divide-y divide-subtle overflow-y-auto rounded-lg border border-subtle">
              {found.slice(0, most).map((table) => (
                <li key={table.place} className="px-3 py-2">
                  <label className="flex min-h-8 items-start gap-2 text-label pointer-coarse:min-h-11 pointer-coarse:items-center">
                    <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={chosen.has(table.place)} disabled={!table.readable} onChange={() => turn(table.place)} />
                    <span className="min-w-0 flex-1 wrap-anywhere">
                      <bdi className="font-medium">{visible(isOfDocuments ? table.name : table.place)}</bdi>
                      <span className="text-secondary">
                        {table.rows !== null && ` · ${t(isOfDocuments ? 'asking.documents' : 'asking.rows', { count: table.rows, shown: number.format(table.rows) })}`}
                        {table.lists.length > 0 && ` · ${t('asking.lists', { count: table.lists.length, lists: table.lists.map((list) => visible(list.place.slice(table.place.length + 1))).join(', ') })}`}
                      </span>
                    </span>
                    {!table.readable ? <Pill tone="bad">{t('asking.unreadable')}</Pill> : isKnown(table) && <Pill tone="good">{t('asking.isDescribed')}</Pill>}
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
          {found.length > most && <Button onClick={() => setMost(most + AT_ONCE)}>{t('asking.more', { count: found.length - most })}</Button>}
        </>
      )}
      {there.more > 0 && <p className="text-label text-secondary">{t('asking.look.more', { count: there.more })}</p>}
      {picked.length > MOST && <p role="alert" className="text-label font-medium text-destructive">{t('asking.choose.most', { most: MOST, count: picked.length })}</p>}
      <div className="flex flex-wrap gap-2">
        {all.length > 0 && (
          <Button look="main" disabled={isOff || picked.length === 0 || picked.length > MOST} onClick={() => onDraft(picked.map(({ schema, name }) => ({ schema, name })))}>
            {t('asking.draft.do')}
          </Button>
        )}
        <Button disabled={isOff} onClick={onLook}>{t('asking.look.again')}</Button>
      </div>
    </div>
  )
}
