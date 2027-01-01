/**
 * The facts out of the documents (docs/agents/knowledge.md, "Facts out of documents"): what waits for a yes beside the words that say it,
 * what a document does not say any more, what cannot all be true, and which names could mean one thing. Each press is saved by itself.
 */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Check, Sparkles, Trash2, Waypoints } from 'lucide-react'
import type { PackageFiles, PackageModel } from '@nexgile/agent-spec/files'
import { graphOf } from '@nexgile/agent-spec/graph'
import { filePath, isObjectLink, PACKAGE_LIMITS, type Fact } from '@nexgile/agent-spec/schema'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { keepUnsentText, unsentText } from '../assistant/unsent'
import { LINK, SCROLLS } from '../changes/parts'
import { EditTools } from '../edit/EditNotes'
import type { Editing } from '../edit/use-editing'
import { EmptyState } from '../EmptyState'
import { CARD, PAGE_STACK, SECTION_TITLE } from '../layout'
import { studioProjectPath } from '../paths'
import { FIELD } from '../tests/parts'
import { addFact, approve, kindOf, makeOne, passage, relationOf, stateOf, takeOut, tellApart, thingOf, type FactAt, type FactsState } from './facts'
import { LookUp, Words, type FactsPlace } from './LookUp'
import { documentsOf } from './shelf'
import { WhoAsks } from './WhoAsks'

/** So many entries of a list are on the page at once. */
const STEP = 20

interface Props {
  projectId: string
  files: PackageFiles
  model: PackageModel
  editing: Editing | null
  notes: ReactNode
  /** Only the facts of this document wait on the page. */
  only: string | null
  place: { thing: string; to: string }
  listHref: string
  hrefOf(place: FactsPlace): string
  documentHref(id: string): string
}

export function FactsPage({ projectId, files, model, editing, notes, only, place, listHref, hrefOf, documentHref }: Props) {
  const { t } = useTranslation()
  const state = useMemo(() => stateOf(model), [model])
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus({ preventScroll: true }), [])
  const { graph, waiting, gone } = state
  const parts = { model, editing, documentHref }
  return (
    <div className={SCROLLS} data-keeps-place="page" data-facts={graph.facts.length} data-ready="">
      <div className={PAGE_STACK}>
        <p><ShellLink href={listHref} className={`${LINK} inline-flex items-center gap-1.5 py-1`} data-documents-back=""><ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />{t('studio.documents.back')}</ShellLink></p>
        <div className="flex min-w-0 flex-wrap items-start gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-1 basis-72 flex-col gap-1">
            <h2 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('studio.facts.title')}</h2>
            <p className="text-secondary">{t('studio.facts.about')}</p>
          </div>
          {editing && <EditTools editing={editing} />}
        </div>
        {notes}
        {editing && <Draft projectId={projectId} model={model} only={only} />}
        {waiting.filter(({ document }) => only === null || document === only).map(({ document, drafts, wrong }) => <WaitingList key={document} document={document} drafts={drafts} wrong={wrong} {...parts} />)}
        <Problems state={state} {...parts} />
        {gone.length > 0 && <Gone gone={gone} {...parts} />}
        {state.same.length > 0 && <Same state={state} hrefOf={hrefOf} {...parts} />}
        {graph.facts.length > 0 && <LookUp key={`${place.thing} ${place.to}`} graph={graph} model={model} thing={place.thing} to={place.to} hrefOf={hrefOf} documentHref={documentHref} />}
        {graph.facts.length > 0 && <WhoAsks asking="facts" projectId={projectId} files={files} model={model} editing={editing} />}
        {graph.facts.length === 0 && waiting.length === 0 && gone.length === 0 && <EmptyState inset={false} icon={Waypoints} data-no-facts=""><p className="max-w-md text-label text-secondary">{t(editing ? 'studio.facts.none' : 'studio.facts.noneToRead')}</p></EmptyState>}
        {editing && <ByHand model={model} editing={editing} only={only} projectId={projectId} />}
      </div>
    </div>
  )
}

interface Parts { model: PackageModel; editing: Editing | null; documentHref(id: string): string }

/** The assistant reads a document and drafts what it says. The person sees the words in the box and sends them. */
function Draft({ projectId, model, only }: { projectId: string; model: PackageModel; only: string | null }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const documents = documentsOf(model)
  const [chosen, setChosen] = useState(only ?? documents.find((one) => !Object.hasOwn(model.facts, one.id))?.id ?? documents[0]?.id ?? '')
  const document = documents.find((one) => one.id === chosen)
  const begin = () => {
    const words = t('studio.facts.draft.words', { title: document!.title, file: filePath('documents', document!.id) })
    const before = unsentText(projectId, null).trimEnd()
    keepUnsentText(projectId, null, before === '' || before === words ? words : `${before}\n${words}`)
    navigateShell(studioProjectPath(org.slug, projectId, 'assistant'))
  }
  if (!document) return null
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-draft-facts="">
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id={`${id}-title`} className={SECTION_TITLE}>{t('studio.facts.draft.title')}</h3>
        <p className="text-label-sm text-secondary">{t('studio.facts.draft.about')}</p>
      </div>
      <div className="flex min-w-0 flex-col items-stretch gap-2 sm:flex-row sm:items-end">
        <DocumentChoice id={`${id}-document`} documents={documents} value={chosen} onChange={setChosen} />
        <SecondaryButton onClick={begin} className="gap-1.5" data-ask-assistant=""><Sparkles aria-hidden="true" className="size-4 shrink-0" />{t('studio.facts.draft.ask')}</SecondaryButton>
      </div>
    </section>
  )
}

function DocumentChoice({ id, documents, value, onChange }: { id: string; documents: ReturnType<typeof documentsOf>; value: string; onChange(id: string): void }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <label htmlFor={id} className="text-label-sm font-medium">{t('studio.facts.document')}</label>
      <select id={id} value={value} onChange={({ target }) => onChange(target.value)} className={`${FIELD} h-9 w-full truncate`} data-choose-document="">
        {documents.map((one) => <option key={one.id} value={one.id}>{one.title}</option>)}
      </select>
    </div>
  )
}

/** A list of which only the first ones are on the page. */
function Long<T>({ all, keyOf, children }: { all: readonly T[]; keyOf(one: T): string; children(one: T): ReactNode }) {
  const { t } = useTranslation()
  const [most, setMost] = useMoreLines(STEP)
  return (
    <>
      <ul role="list" className="flex min-w-0 flex-col gap-3">
        {all.slice(0, most).map((one) => <li key={keyOf(one)} className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-background p-3" data-fact={keyOf(one)}>{children(one)}</li>)}
      </ul>
      {all.length > most && <SecondaryButton onClick={() => setMost(most + STEP)} className="w-fit" data-more-facts="">{t('studio.facts.more', { shown: formatNumber(most), all: formatNumber(all.length) })}</SecondaryButton>}
    </>
  )
}

const sentenceId = (list: string, { document, fact }: FactAt): string => `${list}-${document}/${fact.id}`

/** "Alder GmbH (Supplier) supplies Valve V-7 (Part)". A button below it points to its `id`, so that it says which one is meant. */
function Sentence({ id, at: { document, fact }, model }: { id: string; at: FactAt; model: PackageModel }) {
  const side = (id: string) => {
    const { name, kind, about } = thingOf(model, document, id)
    return <><bdi className="font-medium">{name}</bdi> <span className="text-label-sm text-secondary">(<bdi>{kindOf(model, kind)}</bdi>{about !== undefined && <>: <bdi>{about}</bdi></>})</span></>
  }
  return <p id={id} className="wrap-anywhere">{side(fact.from)} <bdi>{relationOf(model, fact.link)}</bdi> {side(fact.to)}</p>
}

function TakeOut({ of, at: { document, fact }, model, editing }: { of: string; at: FactAt } & Parts) {
  const { t } = useTranslation()
  return (
    <SecondaryButton aria-describedby={of} disabled={editing!.isLocked} onClick={() => editing!.run(takeOut(model, document, [fact.id]), t('studio.facts.did.out'))} className="gap-1.5" data-take-out="">
      <Trash2 aria-hidden="true" className="size-4 shrink-0" />{t('studio.facts.takeOut')}
    </SecondaryButton>
  )
}

function WaitingList({ document, drafts, wrong, ...parts }: { document: string; drafts: readonly Fact[]; wrong: readonly Fact[] } & Parts) {
  const { t } = useTranslation()
  const { model, editing, documentHref } = parts
  const id = useId()
  const title = model.documents[document]?.title ?? document
  const all = [...drafts, ...wrong].map((fact): FactAt => ({ document, fact }))
  const isWrong = new Set(wrong)
  return (
    <section aria-labelledby={id} className={CARD} data-waiting={document}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
        <h3 id={id} className={`${SECTION_TITLE} min-w-0 flex-1 basis-60`}>{t('studio.facts.waiting', { count: all.length, number: formatNumber(all.length), title })}</h3>
        {editing && drafts.length > 1 && (
          <SecondaryButton disabled={editing.isLocked} onClick={() => editing.run(approve(model, document, drafts.map((fact) => fact.id)), t('studio.facts.did.approvedMany', { count: drafts.length, number: formatNumber(drafts.length) }))} className="gap-1.5" data-approve-all="">
            <Check aria-hidden="true" className="size-4 shrink-0" />{t('studio.facts.approveAll', { count: drafts.length, number: formatNumber(drafts.length) })}
          </SecondaryButton>
        )}
      </div>
      <Long all={all} keyOf={({ fact }) => `${document}/${fact.id}`}>
        {(at) => (
          <>
            <Sentence id={sentenceId(id, at)} at={at} model={model} />
            <Words fact={{ ...at.fact, document, place: '' }} model={model} href={documentHref(document)} around={passage(model, at)} />
            {isWrong.has(at.fact) && <p className="text-label-sm text-destructive" data-not-there="">{t('studio.facts.notThere')}</p>}
            {editing && (
              <div className="flex min-w-0 flex-wrap gap-2">
                {!isWrong.has(at.fact) && <PrimaryButton aria-describedby={sentenceId(id, at)} disabled={editing.isLocked} onClick={() => editing.run(approve(model, document, [at.fact.id]), t('studio.facts.did.approved'))} className="gap-1.5" data-approve=""><Check aria-hidden="true" className="size-4 shrink-0" />{t('studio.facts.approve')}</PrimaryButton>}
                <TakeOut of={sentenceId(id, at)} at={at} {...parts} />
              </div>
            )}
          </>
        )}
      </Long>
    </section>
  )
}

/** Facts that cannot all be true. Nobody chooses for the company, so agents hear all of them until a person takes the wrong one out. */
function Problems({ state: { graph }, ...parts }: { state: FactsState } & Parts) {
  const { t } = useTranslation()
  const id = useId()
  if (graph.contradictions.length === 0) return null
  return (
    <section aria-labelledby={id} className={CARD} data-contradictions={graph.contradictions.length}>
      <h3 id={id} className={SECTION_TITLE}>{t('studio.facts.contradict.title', { count: graph.contradictions.length, number: formatNumber(graph.contradictions.length) })}</h3>
      <p className="text-label-sm text-secondary">{t('studio.facts.contradict.about')}</p>
      <Long all={graph.contradictions} keyOf={([first]) => `${first!.document}/${first!.id}`}>
        {(group) => (
          <ul role="list" className="flex min-w-0 flex-col gap-3 divide-y divide-border">
            {group.slice(0, STEP).map((fact) => (
              <li key={`${fact.document} ${fact.id}`} className="flex min-w-0 flex-col gap-2 not-first:pt-3">
                <Sentence id={sentenceId(id, { document: fact.document, fact })} at={{ document: fact.document, fact }} model={parts.model} />
                <Words fact={fact} model={parts.model} href={parts.documentHref(fact.document)} />
                {parts.editing && <TakeOut of={sentenceId(id, { document: fact.document, fact })} at={{ document: fact.document, fact }} {...parts} />}
              </li>
            ))}
            {group.length > STEP && <li className="pt-3 text-label-sm text-secondary">{t('studio.asFile.more', { count: group.length - STEP, number: formatNumber(group.length - STEP) })}</li>}
          </ul>
        )}
      </Long>
    </section>
  )
}

function Gone({ gone, ...parts }: { gone: readonly FactAt[] } & Parts) {
  const { t } = useTranslation()
  const id = useId()
  const { editing, model } = parts
  const clear = () => editing!.run([...new Set(gone.map(({ document }) => document))].flatMap((document) => takeOut(model, document, gone.filter((one) => one.document === document).map(({ fact }) => fact.id))), t('studio.facts.did.outMany', { count: gone.length, number: formatNumber(gone.length) }))
  return (
    <section aria-labelledby={id} className={CARD} data-gone={gone.length}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
        <h3 id={id} className={`${SECTION_TITLE} min-w-0 flex-1 basis-60`}>{t('studio.facts.gone.title', { count: gone.length, number: formatNumber(gone.length) })}</h3>
        {editing && gone.length > 1 && <SecondaryButton disabled={editing.isLocked} onClick={clear} data-clear-gone="">{t('studio.facts.gone.all')}</SecondaryButton>}
      </div>
      <p className="text-label-sm text-secondary">{t('studio.facts.gone.about')}</p>
      <Long all={gone} keyOf={({ document, fact }) => `${document}/${fact.id}`}>
        {(at) => (
          <>
            <Sentence id={sentenceId(id, at)} at={at} model={model} />
            <Words fact={{ ...at.fact, document: at.document, place: '' }} model={model} href={parts.documentHref(at.document)} />
            {editing && <div className="flex"><TakeOut of={sentenceId(id, at)} at={at} {...parts} /></div>}
          </>
        )}
      </Long>
    </section>
  )
}

/** Names that could mean one thing. Only a person knows, and until then they stay two. */
function Same({ state: { same }, model, editing, hrefOf, documentHref }: { state: FactsState; hrefOf(place: FactsPlace): string } & Parts) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={id} className={CARD} data-maybe-same={same.length}>
      <h3 id={id} className={SECTION_TITLE}>{t('studio.facts.same.title', { count: same.length, number: formatNumber(same.length) })}</h3>
      <p className="text-label-sm text-secondary">{t('studio.facts.same.about')}</p>
      <Long all={same} keyOf={([one, two]) => `${one.id} ${two.id}`}>
        {([one, two]) => (
          <>
            {[one, two].map((thing) => (
              <div key={thing.id} className="flex min-w-0 flex-col gap-1">
                <p className="wrap-anywhere"><ShellLink href={hrefOf({ thing: thing.id })} className="font-medium text-accent"><bdi>{thing.names[0]}</bdi></ShellLink> <span className="text-label-sm text-secondary">(<bdi>{kindOf(model, thing.kind)}</bdi>{thing.about.length > 0 && <>: <bdi>{thing.about.join(' ')}</bdi></>})</span></p>
                <Words fact={thing.facts[0]!} model={model} href={documentHref(thing.facts[0]!.document)} />
              </div>
            ))}
            {editing && <OneOrTwo key={`${one.id} ${two.id}`} things={[one, two]} model={model} editing={editing} />}
          </>
        )}
      </Long>
    </section>
  )
}

function OneOrTwo({ things: [one, two], model, editing }: { things: FactsState['same'][number]; model: PackageModel; editing: Editing }) {
  const { t } = useTranslation()
  const id = useId()
  const [isOpen, setOpen] = useState(false)
  const [about, setAbout] = useState<[string, string]>([one.about[0] ?? '', two.about[0] ?? ''])
  const [isAsked, setAsked] = useState(false)
  const save = (event: FormEvent) => {
    event.preventDefault()
    setAsked(true)
    const said = about.map((text) => text.trim())
    if (said.some((text) => text === '')) return document.getElementById(`${id}-${said.indexOf('')}`)?.focus()
    editing.run(tellApart(model, { [one.id]: said[0]!, [two.id]: said[1]! }), t('studio.facts.did.two', { name: one.names[0]! }))
  }
  if (!isOpen) {
    return (
      <div className="flex min-w-0 flex-wrap gap-2">
        <SecondaryButton disabled={editing.isLocked} onClick={() => editing.run(makeOne(model, one.id, two.id), t('studio.facts.did.one', { name: one.names[0]! }))} data-make-one="">{t('studio.facts.same.one')}</SecondaryButton>
        <SecondaryButton disabled={editing.isLocked} onClick={() => setOpen(true)} data-make-two="">{t('studio.facts.same.two')}</SecondaryButton>
      </div>
    )
  }
  return (
    <form onSubmit={save} className="flex min-w-0 flex-col gap-3" data-tell-apart="">
      <p className="text-label-sm text-secondary">{t('studio.facts.same.tell')}</p>
      {[one, two].map((thing, index) => (
        <TextField
          key={thing.id} id={`${id}-${index}`} label={t(index === 0 ? 'studio.facts.same.first' : 'studio.facts.same.second')} dir="auto" value={about[index]!} maxLength={PACKAGE_LIMITS.title} autoComplete="off" autoFocus={index === 0}
          hint={t('studio.facts.same.hint', { title: model.documents[thing.facts[0]!.document]?.title ?? thing.facts[0]!.document })} error={isAsked && about[index]!.trim() === '' ? t('studio.facts.same.empty') : null}
          onChange={({ target }) => setAbout(index === 0 ? [target.value, about[1]] : [about[0], target.value])}
        />
      ))}
      <div className="flex min-w-0 flex-wrap gap-2"><PrimaryButton type="submit" disabled={editing.isLocked}>{t('studio.facts.same.save')}</PrimaryButton><SecondaryButton onClick={() => setOpen(false)}>{t('common.cancel')}</SecondaryButton></div>
    </form>
  )
}

const EMPTY = { from: '', to: '', words: '' }
/** A fact that a person writes down. The kinds follow from the link, and the words have to stand in the document. */
function ByHand({ model, editing, only, projectId }: { model: PackageModel; editing: Editing; only: string | null; projectId: string }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const documents = documentsOf(model)
  const links = Object.values(model.links).filter(isObjectLink).sort((one, other) => one.title.localeCompare(other.title))
  const [document, setDocument] = useState(only ?? documents[0]?.id ?? '')
  const [link, setLink] = useState(links[0]?.id ?? '')
  const [text, setText] = useState(EMPTY)
  const [isAsked, setAsked] = useState(false)
  const words = useRef<HTMLTextAreaElement>(null)
  const chosen = links.find((one) => one.id === link) ?? links[0]
  const at = documents.find((one) => one.id === document) ?? documents[0]
  if (!at) return null
  const graph = graphOf(model)
  const namesOf = (kind: string) => [...new Set([...graph.things.values()].filter((thing) => thing.kind === kind).map(({ names }) => names[0]!))].slice(0, 200)
  const isThere = (said: string) => stateOf({ ...model, facts: { [at.id]: { id: at.id, things: { a: { kind: 'a', name: 'a' }, b: { kind: 'b', name: 'b' } }, facts: [{ id: 'a', from: 'a', link: 'a', to: 'b', words: said, state: 'approved' }] } } }).graph.facts.length === 1
  const wrong = {
    from: text.from.trim() === '' ? t('studio.facts.byHand.noName') : null,
    to: text.to.trim() === '' ? t('studio.facts.byHand.noName') : text.to.trim().toLowerCase() === text.from.trim().toLowerCase() && chosen?.from.object === chosen?.to.object ? t('studio.facts.byHand.itself') : null,
    words: text.words.trim() === '' ? t('studio.facts.byHand.noWords') : isAsked && !isThere(text.words) ? t('studio.facts.byHand.notThere') : null,
  }
  const save = (event: FormEvent) => {
    event.preventDefault()
    setAsked(true)
    const missing = wrong.from ? 'from' : wrong.to ? 'to' : null
    if (missing) return window.document.getElementById(`${id}-${missing}`)?.focus()
    if (wrong.words || !isThere(text.words)) return words.current?.focus()
    if (!editing.run(addFact(model, { document: at.id, link: chosen!.id, ...text }), t('studio.facts.did.added'))) return
    setText(EMPTY)
    setAsked(false)
  }
  const side = (name: 'from' | 'to', kind: string) => (
    <div className="min-w-0 flex-1">
      <TextField id={`${id}-${name}`} label={kindOf(model, kind)} dir="auto" value={text[name]} maxLength={PACKAGE_LIMITS.title} autoComplete="off" list={`${id}-${name}-names`} error={isAsked ? wrong[name] : null} onChange={({ target }) => setText({ ...text, [name]: target.value })} data-fact-side={name} />
      <datalist id={`${id}-${name}-names`}>{namesOf(kind).map((known) => <option key={known} value={known} />)}</datalist>
    </div>
  )
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-by-hand="">
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id={`${id}-title`} className={SECTION_TITLE}>{t('studio.facts.byHand.title')}</h3>
        <p className="text-label-sm text-secondary">{t(chosen ? 'studio.facts.byHand.about' : 'studio.facts.byHand.noLinks')} {!chosen && <ShellLink href={studioProjectPath(org.slug, projectId, 'map')} className={LINK}>{t('studio.facts.byHand.toMap')}</ShellLink>}</p>
      </div>
      {chosen && (
        <form onSubmit={save} className="flex min-w-0 flex-col gap-3" noValidate>
          <DocumentChoice id={`${id}-document`} documents={documents} value={at.id} onChange={setDocument} />
          <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start">
            {side('from', chosen.from.object)}
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <label htmlFor={`${id}-link`} className="text-label-sm font-medium">{t('studio.facts.byHand.link')}</label>
              <select id={`${id}-link`} value={chosen.id} onChange={({ target }) => setLink(target.value)} className={`${FIELD} h-9 w-full truncate`} data-fact-link="">{links.map((one) => <option key={one.id} value={one.id}>{one.title}</option>)}</select>
            </div>
            {side('to', chosen.to.object)}
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-words`} className="text-label-sm font-medium">{t('studio.facts.byHand.words')}</label>
            <textarea ref={words} id={`${id}-words`} dir="auto" rows={2} value={text.words} maxLength={PACKAGE_LIMITS.reason} aria-invalid={isAsked && wrong.words !== null ? true : undefined} aria-describedby={`${id}-words-about`} onChange={({ target }) => setText({ ...text, words: target.value })} className={`${FIELD} w-full py-2`} data-fact-words="" />
            <p id={`${id}-words-about`} className={`text-label-sm ${isAsked && wrong.words ? 'text-destructive' : 'text-secondary'}`}>{isAsked && wrong.words ? wrong.words : t('studio.facts.byHand.wordsHint')}</p>
          </div>
          <SecondaryButton type="submit" disabled={editing.isLocked} className="w-fit" data-add-fact="">{t('studio.facts.byHand.add')}</SecondaryButton>
        </form>
      )}
    </section>
  )
}
