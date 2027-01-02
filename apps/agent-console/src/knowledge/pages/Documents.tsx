/** What is in a knowledge base: how documents come into it, those that nobody could read, and the list of all others, with the way to take some or all of them out. */
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { isNotInText, noticedTexts } from '../../files/holds.ts'
import { kindWord } from '../../files/words.ts'
import { type TextKey, withLateTexts } from '../../i18n/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { failureOf, Lost, useLostRemoval } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { sizeOf } from '../../ui/size.ts'
import { Link } from '../../ui/Link.tsx'
import { ListField, ListForm, useIsLong } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { useKeptBar } from '../../ui/use-kept-bar.ts'
import { useSaw } from '../../ui/use-saw.ts'
import { basePath, documentPath } from '../address.ts'
import type { SavedBase } from '../saved-base.ts'
import { systemCalled, systemOfDocument } from '../systems.ts'
import { forgetGiven, givenTo, takerOf } from '../taking-in.ts'
import { useBaseDesk } from '../use-base-desk.ts'
import { listOf, readerName, whyUnreadable } from '../words.ts'
import { AddingCard, ArrivedCard, DropPlace } from './AddFiles.tsx'
import type { OfBase } from './BasePage.tsx'
import { NotAsked } from './NotAsked.tsx'
import { SavedState, useSaved } from './ReadSaved.tsx'
import { Refused } from './Refused.tsx'

const KINDS = { pdf: 'files.kind.pdf', word: 'files.kind.word', excel: 'files.kind.excel', powerpoint: 'files.kind.powerpoint', text: 'files.kind.text', csv: 'files.kind.csv', web: 'files.kind.web', email: 'files.kind.email', zip: 'files.kind.zip' } as const satisfies Record<string, TextKey>
type Kind = keyof typeof KINDS
const ONLY = { in_part: 'bases.only.inPart', own_readers: 'bases.only.ownReaders' } as const satisfies Record<string, TextKey>
type Only = keyof typeof ONLY
const isIn = <Words extends object>(words: Words, one: string): one is keyof Words & string => Object.hasOwn(words, one)

interface Looked {
  search: string
  kind: '' | Kind
  only: '' | Only
}
/** A page of the list. The Runtime takes no more names in one change, so that many can be chosen one by one. */
const [ON_A_PAGE, MOST_CHOSEN] = [50, 200]
/** In a question. */
const MOST_NAMED = 5
/** A base as a file: few people come for it. */
const TAKE_IN = { path: 'knowledge-bases/take-in', load: async () => (await withLateTexts(import('./TakeIn.tsx'), 'bases', 'bases.adding', 'bases.known', 'bases.saved', 'files', 'inside', 'sending')).TakeIn }
const SAVE = { path: 'knowledge-bases/save', load: async () => (await withLateTexts(import('./SaveBase.tsx'), 'bases.saved')).SaveBase }

export function Documents(of: OfBase) {
  const { area, me, base } = of
  const { t, language } = useTexts()
  const { desk, adding, arrived } = useBaseDesk(area.id, base.id, me)
  const { may } = base
  // a change that came through is another version, with other documents
  const done = adding ? adding.count.added + adding.count.unreadable : 0
  const refresh = useRef(of.known.refresh)
  refresh.current = of.known.refresh
  useEffect(() => {
    if (done > 0) void refresh.current()
  }, [done])
  // the card about what this person adds names those that it has just added, and nobody reads them twice
  const named = adding?.count.unreadable ?? 0
  // once there it stays: the base can say that none is left before the list does, and the list has to say what became of the last one
  const hasUnread = useRef(false)
  hasUnread.current ||= base.unreadable > named
  const [saved, setSaved] = useState<SavedBase | null>(() => givenTo(area.id, base.id))
  const choice = useSaved(setSaved)
  const { client } = useConsole()
  const taker = takerOf({ client, area: area.id, base: base.id, desk })
  const taking = useSyncExternalStore(taker.subscribe, taker.get, taker.get)
  const leave = useCallback(() => {
    forgetGiven(area.id, base.id)
    setSaved(null)
  }, [area.id, base.id])
  const isNothingYet = base.latest === 0 && base.waiting === 0 && base.unreadable === 0 && adding === null
  return (
    <>
      {may.change && (
        <>
          {arrived.length > 0 && <ArrivedCard desk={desk} arrived={arrived} />}
          <DropPlace desk={desk} most={base.mostOfAFile} isFirst={isNothingYet} everyKind={area.features?.includes('files') ?? false} classes={area.classes ?? []} onSaved={(files) => void choice.read(files)} />
          {choice.state !== 'no' && <div className="mb-4"><SavedState state={choice.state} /></div>}
          {(saved || taking) && <OpenPage page={TAKE_IN} isQuiet area={area} base={base} known={of.known} taker={taker} saved={saved} onDone={leave} />}
          {adding && <AddingCard desk={desk} adding={adding} needsApproval={base.needsApproval && !may.approve} />}
          {hasUnread.current && <Unreadable {...of} named={named} />}
        </>
      )}
      {!may.change && !may.search ? (
        <Notice>{t('bases.documents.notYours', { roles: listOf(language, [base.owner, ...base.editors, ...base.searchers]) })}</Notice>
      ) : base.latest === 0 || (!may.change && base.inUse === 0) ? (
        !may.change && <Notice>{t('bases.documents.none')}</Notice>
      ) : (
        <DocumentList {...of} />
      )}
      {may.change && may.search && base.inUse > 0 && <Save area={area.id} base={base} />}
    </>
  )
}

function Save({ area, base }: { area: string; base: OfBase['base'] }) {
  const { t } = useTexts()
  const [isOpen, setOpen] = useState(false)
  return (
    <section aria-label={t('bases.save')} className="mt-6 space-y-3">
      <Button aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>{t('bases.save')}</Button>
      {isOpen && <OpenPage page={SAVE} area={area} base={base} />}
    </section>
  )
}

function DocumentList(of: OfBase) {
  const { area, base, known: ofBase } = of
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  const [kind, only] = [asked.get('kind') ?? '', asked.get('only') ?? '']
  const looked: Looked = { search: asked.get('search') ?? '', kind: isIn(KINDS, kind) ? kind : '', only: isIn(ONLY, only) ? only : '' }
  const after = asked.get('after') ?? ''
  const { may, latest, inUse } = base
  // whoever changes documents works on the newest version, also while it waits for its owner. The others see what answers
  const version = may.change ? latest : inUse
  const query = { version, limit: ON_A_PAGE, ...(looked.search !== '' && { search: looked.search }), ...(looked.kind !== '' && { kind: looked.kind }), ...(looked.only !== '' && { only: looked.only }), ...(after !== '' && { after }) }
  const known = useAnswer('knowledge_bases.documents', { params: { area: area.id, base: base.id }, query })
  // the next version comes with what somebody has just added. Until its list is there, the last one stays
  const question = JSON.stringify([looked, after])
  const before = useRef<{ question: string; known: typeof known } | null>(null)
  if (known.data) before.current = { question, known }
  const shown = known.data === undefined && known.error === null && before.current?.question === question ? before.current.known : known
  const { data } = shown
  const go = (next: Partial<Looked & { after: string }>): void => address.go(basePath(area.id, base.id, '', { ...looked, ...next }))
  const isLooking = looked.search !== '' || looked.kind !== '' || looked.only !== ''
  const isLong = useIsLong(isLooking || (data !== undefined && data.count > 10))
  const lookKey = JSON.stringify(looked)
  /** What is chosen, also while the next page is not there yet. Another look begins anew: nobody takes out what they do not see any more. */
  const [chosen, setChosen] = useState<{ of: string; names: ReadonlySet<string> | 'every' }>({ of: lookKey, names: new Set() })
  // a whole page can be closed to this person in the system that the documents come from, and the next one has some
  const nothing = nothingOn(t, after || (data?.next ?? null), t(isLooking ? 'bases.documents.found' : 'bases.documents.empty', { count: 0 }))
  return (
    <section aria-label={t('bases.tab.documents')} data-tour-at="documents">
      {isLong && (
        <ListForm key="look" values={{ ...looked }} from={after} found={data ? { count: data.documents.length, hasMore: data.next !== null, nothing } : null} send={t('bases.documents.go')} onSend={(values) => go({ ...(values as unknown as Looked), after: '' })}>
          <ListField label={t('bases.documents.search')} className="min-w-0 flex-1 basis-56 sm:max-w-90">
            <input name="search" type="search" maxLength={200} defaultValue={looked.search} className={FIELD} />
          </ListField>
          <ListField label={t('bases.documents.kind')} className="flex-1 basis-32 sm:max-w-45">
            <select name="kind" defaultValue={looked.kind} className={FIELD}>
              <option value="">{t('bases.documents.kind.any')}</option>
              {(Object.keys(KINDS) as Kind[]).map((one) => (
                <option key={one} value={one}>
                  {t(KINDS[one])}
                </option>
              ))}
            </select>
          </ListField>
          {may.change && (
            <ListField label={t('bases.documents.only')} className="flex-1 basis-32 sm:max-w-60">
              <select name="only" defaultValue={looked.only} className={FIELD}>
                <option value="">{t('bases.only.all')}</option>
                {(Object.keys(ONLY) as Only[]).map((one) => (
                  <option key={one} value={one}>
                    {t(ONLY[one])}
                  </option>
                ))}
              </select>
            </ListField>
          )}
        </ListForm>
      )}
      <KnownPart known={shown} isSecond>
        <NotAsked sources={data?.notAsked ?? []} />
        {data && data.documents.length === 0 && (
          <p className="text-label">
            {nothing}{' '}
            {(isLooking || after !== '') && (
              <Link to={basePath(area.id, base.id)} className="underline underline-offset-2">
                {t('bases.showAll')}
              </Link>
            )}
          </p>
        )}
        {data && data.documents.length > 0 && (
          <>
            <p className="mb-2 text-label text-secondary">
              {t(isLooking ? 'bases.documents.found' : 'bases.documents.count', { count: data.count })}
              {may.change && !may.search && `. ${t('bases.documents.noText')}`}
            </p>
            <Chosen
              {...of}
              looked={looked}
              isLooking={isLooking}
              list={data}
              at={shown.at}
              chosen={chosen.of === lookKey ? chosen.names : new Set()}
              onChosen={(names) => setChosen({ of: lookKey, names })}
              refresh={async () => void (await Promise.all([ofBase.refresh(), known.refresh()]))}
            />
          </>
        )}
        {data && (
          <ListPages
            label={t('bases.documents.pages')}
            back={after === '' ? null : { text: t('bases.documents.first'), go: () => go({ after: '' }) }}
            on={data.next === null ? null : { text: t('bases.documents.next'), go: () => go({ after: data.next! }) }}
          />
        )}
      </KnownPart>
    </section>
  )
}

type List = NonNullable<ReturnType<typeof useAnswer<'knowledge_bases.documents'>>['data']>

interface ChosenProps extends OfBase {
  looked: Looked
  isLooking: boolean
  list: List
  /** When the page heard last. */
  at: number | null
  /** `every`: all that the look finds, also on the other pages. */
  chosen: ReadonlySet<string> | 'every'
  onChosen(names: ReadonlySet<string> | 'every'): void
  refresh(): Promise<void>
}

/** The table, and what somebody does with the documents that are chosen in it. */
function Chosen({ area, base, looked, isLooking, list, at, chosen, onChosen, refresh }: ChosenProps) {
  const texts = useTexts()
  const bar = useKeptBar()
  const { t, language } = texts
  const { client } = useConsole()
  const id = useId()
  const sent = useRef<{ version: number; names: readonly string[]; count: number }>({ version: 0, names: [], count: 0 })
  const { documents, count, version } = list
  const saw = useSaw(version)
  const { may } = base
  const isChosen = (name: string): boolean => chosen === 'every' || chosen.has(name)
  const isPageChosen = documents.every(({ name }) => isChosen(name))
  const number = chosen === 'every' ? count : chosen.size
  const isTooMany = chosen !== 'every' && chosen.size > MOST_CHOSEN
  const choose = (names: readonly string[], isOn: boolean): void => {
    const now = new Set(chosen === 'every' ? documents.map(({ name }) => name) : chosen)
    for (const name of names) isOn ? now.add(name) : now.delete(name)
    onChosen(now)
  }
  const { search, kind, only } = looked
  return (
    <>
      <Table
        label={t('bases.tab.documents')}
        columns={[
          ...(may.change
            ? [{
                id: 'choose', className: 'w-10', name: (
                  <label className="flex min-h-6 items-center @max-xl:hidden pointer-coarse:min-h-11">
                    <input type="checkbox" aria-label={t('bases.documents.choosePage')} checked={isPageChosen} onChange={({ target }) => choose(documents.map(({ name }) => name), target.checked)} className="size-4" />
                  </label>
                ),
              }]
            : []),
          { id: 'document', name: t('bases.document.column') },
          { id: 'kind', name: t('bases.documents.kind') },
          { id: 'since', name: t('bases.document.since') },
          ...(may.change ? [{ id: 'readers', name: t('bases.document.readers') }] : []),
        ]}
      >
        {documents.map((document) => (
          <Row key={document.name} data-document={document.name}>
            {may.change && (
              <Cell className="w-10 @max-xl:absolute @max-xl:top-2 @max-xl:end-2 @max-xl:w-auto">
                <label className="flex min-h-6 items-center pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:justify-center">
                  <input type="checkbox" aria-label={t('bases.documents.choose', { title: visible(document.title) })} checked={isChosen(document.name)} onChange={({ target }) => choose([document.name], target.checked)} className="size-4" />
                </label>
              </Cell>
            )}
            <RowName className={may.change ? '@max-xl:pe-10' : ''}>
              <Title document={document} to={documentPath(area.id, base.id, { name: document.name, version: version === base.inUse ? null : version })} />
              {document.isInPart && (
                <span className="mt-1 block text-destructive">
                  {[t('bases.document.inPart'), noticedTexts(texts, (document.noticed ?? []).filter(isNotInText)).join(', ')].filter(Boolean).join(': ')}
                </span>
              )}
            </RowName>
            <Cell of="kind" className="@xl:whitespace-nowrap">
              {kindWord(t, document.kind)} <span className="text-secondary">{sizeOf(language, document.bytes)}</span>
            </Cell>
            <Cell of="since" className="@xl:whitespace-nowrap">{t('bases.version.short', { version: document.version })}</Cell>
            {may.change && <Cell of="readers" className="@xl:min-w-48">{document.readers ? <Pill tone="info" hasName>{t('bases.readers.some', { readers: document.readers.map((one) => (one.startsWith('person:') ? t('bases.reader.onePerson') : readerName(texts, one))).join(', ') })}</Pill> : document.isReadAsThere ? <Pill>{t('bases.readers.there', { system: systemCalled(systemOfDocument(document.name) ?? '').short })}</Pill> : t('bases.readers.all')}</Cell>}
          </Row>
        ))}
      </Table>
      {may.change && number > 0 && (
        <div ref={bar} data-kept-bar role="group" aria-label={t('bases.documents.chosen')} className="sticky bottom-0 mt-3 flex flex-wrap items-center gap-3 rounded-lg border bg-paper px-4 py-3 text-label">
          <p className="min-w-0 flex-1 basis-48">
            <span className="font-medium">{t(chosen === 'every' ? (isLooking ? 'bases.documents.everyFound' : 'bases.documents.every') : 'bases.documents.number', { count: number })}</span>{' '}
            {chosen !== 'every' && isPageChosen && count > documents.length && (
              <button type="button" onClick={() => onChosen('every')} className="underline underline-offset-2 pointer-coarse:min-h-11">
                {t(isLooking ? 'bases.documents.chooseFound' : 'bases.documents.chooseEvery', { count })}
              </button>
            )}
            {isTooMany && (
              <span id={id} className="block font-medium text-destructive">
                {t('bases.documents.tooMany', { most: MOST_CHOSEN })}
              </span>
            )}
          </p>
          <Button onClick={() => onChosen(new Set())}>{t('bases.documents.chooseNone')}</Button>
          <ReasonDialog
            label={t('bases.takeOut')}
            look="danger"
            offBecause={isTooMany ? id : null}
            title={t('bases.takeOut.title', { count: number })}
            confirm={t('bases.takeOut.go')}
            reasonLabel={null}
            onOpen={saw.open}
            send={() =>
              saw.send((seen) => {
                sent.current = { version: seen, names: chosen === 'every' ? [] : [...chosen], count: number }
                const body = { seen, ...(chosen === 'every' ? { removeAll: { ...(search !== '' && { search }), ...(kind !== '' && { kind }), ...(only !== '' && { only }) } } : { remove: [...chosen] }) }
                return client('knowledge_bases.change', { params: { area: area.id, base: base.id }, query: { wait: 15 }, body }, { timeoutMs: 60_000 })
              })
            }
            failed={(failure) => <Refused failure={failure} />}
            refresh={() => void refresh()}
            at={at}
            hasArrived={() => base.latest > sent.current.version && (sent.current.names.length === 0 ? count === 0 : !documents.some(({ name }) => sent.current.names.includes(name)))}
            said={() => t('bases.takeOut.said', { count: sent.current.count })}
            onDone={() => {
              onChosen(new Set())
              void refresh()
            }}
            goesAway
          >
            <p className="text-label">{t(base.needsApproval && !may.approve ? 'bases.takeOut.waits' : 'bases.takeOut.more')}</p>
            {chosen !== 'every' && (
              <ul className="list-disc ps-5 text-label">
                {[...chosen].slice(0, MOST_NAMED).map((name) => (
                  <li key={name} className="wrap-anywhere">
                    <bdi>{visible(documents.find((one) => one.name === name)?.title ?? name)}</bdi>
                  </li>
                ))}
                {chosen.size > MOST_NAMED && <li>{t('bases.andMore', { count: chosen.size - MOST_NAMED })}</li>}
              </ul>
            )}
          </ReasonDialog>
        </div>
      )}
    </>
  )
}

function Title({ document: { name, title, source, cameFrom }, to }: { document: Pick<List['documents'][number], 'name' | 'title' | 'source' | 'cameFrom'>; to: string }) {
  const { t } = useTexts()
  const system = systemOfDocument(name)
  // the number that a file has in SharePoint says nothing to anybody, and where it is there does: the chosen place, and its folder below it
  const place = system === null ? name : [systemCalled(system).short, [source?.title, source?.folder].filter(Boolean).join(' / ')].filter(Boolean).join(' · ')
  return (
    <>
      <Link to={to} className="font-medium underline-offset-2 hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
        <bdi>{visible(title)}</bdi>
      </Link>
      {/* two files with the same name in two folders: the path says which is which */}
      {(place !== title || cameFrom?.workflow) && (
        <span className="block text-secondary">
          {place !== title && <bdi>{visible(place)}</bdi>}
          {cameFrom?.workflow && ` ${place === title ? '' : '· '}${t('bases.documents.byWorkflow', { workflow: visible(cameFrom.workflowTitle ?? cameFrom.workflow) })}`}
        </span>
      )}
    </>
  )
}

/** So many are named. Whoever has more takes the first ones off, and then sees the next. */
const MOST_UNREAD = 100

/** Those that nobody could read, with the reason and what to do. One goes from the list when its file comes again, or when somebody has seen it. */
function Unreadable({ area, base, known: ofBase, named }: OfBase & { named: number }) {
  const texts = useTexts()
  const { t } = texts
  const { client, voice } = useConsole()
  const id = useId()
  const known = useAnswer('knowledge_bases.unreadable', { params: { area: area.id, base: base.id }, query: { limit: MOST_UNREAD } })
  const [state, setState] = useState<string | Failed | null>(null)
  const { documents } = known.data ?? {}
  const list = useRef<HTMLElement>(null)
  // another change has brought more, or a file has come again
  const { unreadable: count } = base
  const ask = useRef(known.refresh)
  ask.current = known.refresh
  useEffect(() => void ask.current(), [count])
  const isThere = ({ id }: { id: string }): boolean => documents === undefined || (id === '' ? documents.length > 0 : documents.some(({ name }) => name === id))
  // also after an answer: the list without the line is there first, and then the keyboard goes to what is left
  const [, onSent] = useLostRemoval<{ id: string }>('', known.at, isThere, () => {
    setState(null)
    // its button is not there any more, and after the last one the whole list is not
    ;(list.current?.querySelector<HTMLElement>('h2') ?? document.querySelector<HTMLElement>('main h1'))?.focus()
    voice.say(t('bases.unreadable.gone'))
  })
  /** One of them, or all with an empty name: no document has that. */
  const forget = async (name: string): Promise<void> => {
    setState(name)
    try {
      await client('knowledge_bases.forget_unreadable', { params: { area: area.id, base: base.id }, query: { ...(name !== '' && { name }) } })
      onSent({ id: name })
    } catch (error) {
      const why = failureOf(error)
      setState({ why })
      if (why instanceof Lost) onSent({ id: name })
    }
    await Promise.all([known.refresh(), ofBase.refresh()])
  }
  if (!documents || documents.length === 0 || count <= named) return null
  const isBusy = typeof state === 'string'
  return (
    <section ref={list} aria-labelledby={id} className="mb-4 rounded-lg border border-destructive/40 bg-destructive-tint px-4 py-3 text-label">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={id} tabIndex={-1} className="font-semibold">
          {t('bases.unreadable', { count })}
        </h2>
        {documents.length > 1 && (
          <Button disabled={isBusy} onClick={() => void forget('')}>
            {t('bases.unreadable.all')}
          </Button>
        )}
      </div>
      <ul className="mt-2 max-h-96 divide-y divide-destructive/20 overflow-y-auto">
        {documents.map(({ name, why, isThere }) => (
          <li key={name} data-unreadable={name} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-2">
            <div className="min-w-0 flex-1 basis-60 wrap-anywhere">
              <bdi className="font-medium">{visible(name)}</bdi>
              <p>
                {whyUnreadable(texts, why)} {isThere && t('bases.unreadable.isThere')}
              </p>
            </div>
            <Button disabled={isBusy} aria-label={t('bases.unreadable.off.of', { name: visible(name) })} onClick={() => void forget(name)}>
              {t('bases.unreadable.off')}
            </Button>
          </li>
        ))}
      </ul>
      {count > documents.length && <p>{t('bases.andMore', { count: count - documents.length })}</p>}
      <div role="alert" className="mt-2 empty:hidden">
        {state !== null && !isBusy && (state.why instanceof Lost ? <NoAnswer text="bases.unsure" at={known.at} lost={state.why} /> : <Refused failure={{ error: state.why, isHeard: true }} />)}
      </div>
    </section>
  )
}
type Failed = { why: ReturnType<typeof failureOf> }
