/**
 * What an agent has put beside a chat (docs/agents/sheets.md), with its versions: back and forward, two of them compared, changed by hand, large, and as a file. The Console and
 * Studio have the same pane. Where it stands, and how it is asked and kept, each of them says.
 */
import { type CellChange, hasText, type SheetContent, SHEET_LIMITS, type SheetView, textOfSheet, withByHand } from '@nexgile/agent-spec/sheets'
import { type ReactNode, type RefObject, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { FileSeparator } from '@nexgile/ui/figures'
import type { Compared as ComparedPart } from './Compared.tsx'
import { cellsOfSheet, csvOfSheet } from './copied.ts'
import { BUTTON, Choice, CHOICE, FIELD, LINK, MAIN, QUIET, Sign } from './parts.tsx'
import { loadDocument, SheetContents, type SheetHost, sentenceOf } from './SheetContents.tsx'
import { titleOrKind } from './words.ts'

export interface SheetVersionAbout {
  version: number
  title: string | null
  kind: SheetContent['kind']
  by: 'agent' | 'person'
  at: string
}
export type ServerFile = 'docx' | 'pdf' | 'xlsx'
/** What a person has changed. Only what is another one than before is in it. */
export interface SheetChange {
  /** The version that they had before them, and the newest one that they knew. */
  from: number
  newest: number
  title?: string
  text?: string
  cells?: CellChange[]
}
/** Without a sentence, the page around it says why. */
export type ChangeAnswer = { ok: true; version: number } | { ok: false; sentence: string | null }

export interface SheetPaneProps {
  /** Under this name what somebody has changed and not saved is kept, as long as the page is open. */
  id: string
  /** All that are there, the oldest first. */
  versions: readonly SheetVersionAbout[]
  /** The one that is shown. */
  version: number
  /** Undefined: it is on its way. Null: nobody can read it any more. */
  content: SheetContent | null | undefined
  /** It does not come: `children` say why. */
  isLost?: boolean
  /** The one with this number, to compare. */
  read(version: number): Promise<SheetContent | null>
  onVersion(version: number): void
  view: SheetView
  onView(view: SheetView): void
  host: SheetHost
  separator: FileSeparator
  /** The address where the page or the picture of this version is a file. Null: it has none, and then a page is made into one here. */
  file(version: number): string | null
  /** A file that a server makes. Null: there is none that does, so nobody is offered one. */
  made: ((version: number, as: ServerFile, view: SheetView) => Promise<{ ok: true; blob: Blob } | { ok: false; sentence: string }>) | null
  copy(text: string): Promise<boolean>
  /** Puts the sheet on paper, without the page around it. */
  print(): void
  /** Null: this person may not. */
  change: ((change: SheetChange) => Promise<ChangeAnswer>) | null
  /** Somebody writes in it, so nothing else comes in its place. */
  onHold?(isHeld: boolean): void
  isLarge: boolean
  /** Null: it is as large as it can be. */
  onLarge: ((isLarge: boolean) => void) | null
  onClose(): void
  /** On a telephone the buttons are at the lower end, where a thumb is. */
  isUnder: boolean
  headingId: string
  heading?: RefObject<HTMLHeadingElement>
  /** What else has to be said, such as that the line is gone. */
  children?: ReactNode
}

interface Draft { title: string; text: string | null; cells: CellChange[] }
const drafts = new Map<string, Draft>()
/** With which version somebody compares: a larger window shows the same. */
const comparing = new Map<string, number>()
/** Loaded when somebody compares, and when somebody saves: most people do neither. */
const loadCompared = async (): Promise<typeof ComparedPart> => (await import('./Compared.tsx')).Compared
const loadSave = () => import('./save.ts')

/** The versions from this one on have other numbers now, because another one came before them. What somebody writes in one of them goes along. */
export function renumbered(id: string, from: number, by: number): void {
  for (const kept of [drafts, comparing] as Array<Map<string, unknown>>) {
    const moved = [...kept].filter(([key]) => key.startsWith(`${id} `) && Number(key.slice(id.length + 1)) >= from)
    for (const [key] of moved) kept.delete(key)
    for (const [key, what] of moved) kept.set(`${id} ${Number(key.slice(id.length + 1)) + by}`, what)
  }
}
/** Whether somebody has changed something in it and not saved it. */
export const hasUnsaved = (id: string): boolean => [...drafts.keys()].some((key) => key.startsWith(`${id} `))

export function SheetPane(props: SheetPaneProps) {
  const { id, versions, version, content, read, onVersion, view, onView, host, change, onHold, isLarge, onClose, isUnder, headingId, heading, children } = props
  const { words } = host
  const at = versions.findIndex((one) => one.version === version)
  const shown = versions[at] ?? versions.at(-1)
  const newest = versions.at(-1)?.version ?? version
  const kind = content?.kind ?? shown?.kind ?? 'document'
  const title = titleOrKind(shown?.title ?? null, kind, words)
  const key = `${id} ${version}`
  const [draft, setDraft] = useState<Draft | null>(() => drafts.get(key) ?? null)
  const [compared, setCompared] = useState<{ with: number; content: SheetContent | null | undefined; Part?: typeof ComparedPart } | null>(null)
  const [state, setState] = useState<{ is: 'idle' | 'works' | 'said' | 'wrong'; sentence: string }>({ is: 'idle', sentence: '' })
  const isBusy = useRef(false)
  const editButton = useRef<HTMLButtonElement>(null)
  /** Whoever has saved or given up goes on at the button with which they began, as soon as it is there again. */
  const wantsButton = useRef(false)
  useEffect(() => {
    if (!wantsButton.current || !editButton.current || editButton.current.disabled) return
    wantsButton.current = false
    // they can be somewhere else by now
    if (document.activeElement === null || document.activeElement === document.body) editButton.current.focus({ preventScroll: true })
  })
  const isEditing = draft !== null
  useEffect(() => { const other = comparing.get(key); setDraft(drafts.get(key) ?? null); if (other === undefined) setCompared(null); else void compare(other); setState((now) => (now.is === 'said' ? now : { is: 'idle', sentence: '' })) }, [key])
  useEffect(() => { onHold?.(isEditing) }, [isEditing])
  useEffect(() => () => onHold?.(false), [])

  const write = (next: Draft | null): void => {
    if (next) drafts.set(key, next)
    else drafts.delete(key)
    setDraft(next)
  }
  const begin = (): Draft | null => {
    if (!content || !change) return null
    return draft ?? { title: shown?.title ?? '', text: textOfSheet(content), cells: [] }
  }
  const drawn = useMemo((): SheetContent | null | undefined => {
    if (!content || !draft || draft.cells.length === 0 || !('data' in content)) return content
    const made = withByHand(content.data, draft.cells)
    return made.ok ? { ...content, data: made.data } : content
  }, [content, draft?.cells])
  const onCell = change === null || !content || !('data' in content) ? null : (line: number, column: number, is: string) => {
    const now = begin()!
    const cells = [...now.cells.filter((one) => one.line !== line || one.column !== column), { line, column, is }]
    const made = withByHand(content.data, cells)
    if (!made.ok) return `why.${made.why}` as const
    // a cell that says the same as before is no change
    const isAsBefore = JSON.stringify(made.data) === JSON.stringify(content.data)
    if (isAsBefore && now.title === (shown?.title ?? '')) write(null)
    else write({ ...now, cells: isAsBefore ? [] : cells })
    return null
  }

  /** One thing at a time, and what came of it in words. */
  const run = async (does: () => Promise<string | null>): Promise<void> => {
    if (isBusy.current) return
    isBusy.current = true
    setState({ is: 'works', sentence: words.say('saving') })
    try {
      const sentence = await does()
      setState(sentence === null ? { is: 'idle', sentence: '' } : { is: 'said', sentence })
      if (sentence !== null) host.say(sentence)
    } catch (error) {
      // it is an alert, which is read out by itself
      setState({ is: 'wrong', sentence: error instanceof Refused ? error.message : words.say('notSaved') })
    } finally {
      isBusy.current = false
    }
  }
  const save = (): void => {
    if (!draft || !content || !change) return
    const text = textOfSheet(content)
    const sent: SheetChange = { from: version, newest, ...(draft.title !== (shown?.title ?? '') && { title: draft.title }), ...(draft.text !== null && draft.text !== text && { text: draft.text }), ...(draft.cells.length > 0 && { cells: draft.cells }) }
    if (sent.title === undefined && sent.text === undefined && sent.cells === undefined) { write(null); return }
    void run(async () => {
      const answer = await change(sent)
      if (!answer.ok && answer.sentence === null) return null
      if (!answer.ok) throw new Refused(answer.sentence!)
      write(null)
      onVersion(answer.version)
      wantsButton.current = true
      return words.say('edit.saved', { version: answer.version })
    })
  }
  const noMore = (): void => { comparing.delete(key); setCompared(null) }
  const compare = async (other: number): Promise<void> => {
    comparing.set(key, other)
    setCompared({ with: other, content: undefined })
    const found = await Promise.all([read(other), loadCompared()]).catch(() => null)
    setCompared((now) => (now?.with === other ? (found === null ? null : { with: other, content: found[0], Part: found[1] }) : now))
    if (found !== null) return
    comparing.delete(key)
    setState({ is: 'wrong', sentence: words.say('notSaved') })
  }

  const actions = (
    <Actions
      {...props} title={title} drawn={drawn} run={run} isWorking={state.is === 'works'}
      isComparing={compared !== null} onCompare={() => (compared ? noMore() : void compare(versions[at > 0 ? at - 1 : 1]!.version))} canCompare={versions.length > 1 && !isEditing && content != null}
      isEditing={isEditing} editButton={editButton} onEdit={() => { const now = begin(); if (now) { noMore(); setState({ is: 'idle', sentence: '' }); write(now) } }}
    />
  )
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-sheet-pane={kind} data-sheet-version={version}>
      <div className="flex shrink-0 flex-col gap-2 border-b border-border px-4 py-3 print:border-b-0">
        <div className="flex min-w-0 items-start justify-between gap-2">
          <h2 id={headingId} ref={heading} tabIndex={-1} className="line-clamp-3 min-w-0 pt-1 text-label-lg font-semibold break-words"><bdi>{title}</bdi></h2>
          <button type="button" title={words.say('close')} aria-label={words.say('close')} onClick={() => { comparing.delete(key); onClose() }} className={`${QUIET} shrink-0 px-2 print:hidden`} data-sheet-close=""><Sign name="cross" /></button>
        </div>
        {!isUnder && actions}
      </div>
      <div tabIndex={0} role="group" aria-label={title} className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-4 py-3 *:shrink-0 print:overflow-visible" data-sheet-body="">
        {children}
        {version < newest && !isEditing && <p className="text-label-sm text-secondary print:hidden">{words.say('newer', { version, newest })} <button type="button" onClick={() => onVersion(newest)} className={LINK}>{words.say('toNewest', { version: newest })}</button></p>}
        <p role={state.is === 'wrong' ? 'alert' : undefined} className={`text-label-sm empty:hidden print:hidden ${state.is === 'wrong' ? 'rounded-md bg-destructive-tint px-3 py-2' : 'text-secondary'}`} data-sheet-state={state.is}>{state.sentence}</p>
        {isEditing && <Edit draft={draft} onDraft={write} onSave={save} onCancel={() => { write(null); setState({ is: 'idle', sentence: '' }); wantsButton.current = true }} words={words} isOff={state.is === 'works'} next={newest + 1} hasField={hasText(kind)} isWide={isLarge} />}
        {compared ? (
          <Comparing versions={versions} version={version} compared={compared.with} onOther={(other) => void compare(other)} onEnd={noMore} words={words}>
            {compared.content === undefined || !compared.Part ? <Waits /> : compared.content === null || !content ? <Gone sentence={words.say('gone')} /> : <compared.Part before={compared.with < version ? compared.content : content} after={compared.with < version ? content : compared.content} words={words} />}
          </Comparing>
        ) : drawn === undefined ? !props.isLost && <Waits /> : drawn === null ? <Gone sentence={words.say('gone')} /> : (
          <>
            {!(isEditing && hasText(kind)) && <SheetContents host={host} title={title} version={version} content={drawn} view={view} onView={onView} onCell={state.is === 'works' ? null : onCell} isLarge={isLarge} />}
            <p className="text-label-sm text-secondary print:hidden">{[onCell && !isEditing ? words.say('edit.hint') : null, kind === 'page' ? words.say('closed') : null].filter((one) => one !== null).join(' ')}</p>
          </>
        )}
      </div>
      {isUnder && <div className="shrink-0 border-t border-border bg-paper px-3 py-2 print:hidden">{actions}</div>}
    </div>
  )
}
class Refused extends Error {}

const Gone = ({ sentence }: { sentence: string }) => <p role="note" className="rounded-md bg-sunken px-3 py-2 text-label text-secondary">{sentence}</p>
/** Something is on its way. */
const Waits = () => <div aria-busy="true" className="flex min-w-0 flex-col gap-2" data-sheet-waits=""><span className="h-4 w-1/2 rounded bg-sunken motion-safe:animate-pulse" /><span className="h-40 w-full rounded bg-sunken motion-safe:animate-pulse" /></div>

interface ActionsProps extends SheetPaneProps {
  title: string
  drawn: SheetContent | null | undefined
  run(does: () => Promise<string | null>): Promise<void>
  isWorking: boolean
  isComparing: boolean
  canCompare: boolean
  onCompare(): void
  isEditing: boolean
  editButton: RefObject<HTMLButtonElement>
  onEdit(): void
}

function Actions({ versions, version, onVersion, view, host, separator, file, made, copy, print, change, isLarge, onLarge, isUnder, title, drawn, run, isWorking, isComparing, canCompare, onCompare, isEditing, editButton, onEdit }: ActionsProps) {
  const { words } = host
  const at = versions.findIndex((one) => one.version === version)
  const [earlier, later] = [versions[at - 1], versions[at + 1]]
  const under = drawn && 'data' in drawn ? drawn.data.sources.map((source) => sentenceOf(source, words)) : []
  /** Makes a file with code that is loaded for it, and says what it is called. */
  const kept = async (end: string, make: (save: Awaited<ReturnType<typeof loadSave>>) => Promise<Blob | string> | Blob | string, type?: string): Promise<string> => {
    const save = await loadSave()
    const name = save.fileName(title, end)
    save.saveFile(name, await make(save), type)
    return words.say('saved', { name })
  }
  const drawnBy = (save: Awaited<ReturnType<typeof loadSave>>) => {
    const found = drawn ? save.pictureOfSheet(drawn, { title, words, under }) : null
    if (!found) throw new Error('nothing is drawn')
    return found
  }
  const byServer = async (as: ServerFile): Promise<string> => {
    const answer = await made!(version, as, view)
    if (!answer.ok) throw new Refused(answer.sentence)
    return kept(as, () => answer.blob)
  }
  const canDraw = drawn?.kind === 'chart' || (drawn?.kind === 'diagram' && drawn.drawn !== null)
  /** Of a page and a picture: null when no address has it. */
  const address = drawn?.kind === 'page' || drawn?.kind === 'picture' ? file(version) : null
  const files: Array<{ id: string; label: string; does?: () => Promise<string | null>; href?: string; name?: string }> = !drawn ? [] : [
    ...(canDraw ? [
      { id: 'png', label: words.say('save.png'), does: () => kept('png', (save) => save.asPng(drawnBy(save))) },
      { id: 'pdf', label: words.say('save.pdf'), does: () => kept('pdf', (save) => save.asPdf(drawnBy(save), title)) },
      { id: 'svg', label: words.say('save.svg'), does: () => kept('svg', (save) => drawnBy(save).svg, 'image/svg+xml;charset=utf-8') },
    ] : []),
    ...(drawn.kind === 'document' && made ? [{ id: 'docx', label: words.say('save.docx'), does: () => byServer('docx') }, { id: 'pdf', label: words.say('save.pdf'), does: () => byServer('pdf') }] : []),
    ...('data' in drawn ? [...(made ? [{ id: 'xlsx', label: words.say('save.xlsx'), does: () => byServer('xlsx') }] : []), { id: 'csv', label: words.say('save.csv'), does: () => kept('csv', () => csvOfSheet(drawn.data, view, separator), 'text/csv;charset=utf-8') }] : []),
    ...(drawn.kind === 'document' ? [{ id: 'html', label: words.say('save.html'), does: () => kept('html', async () => (await loadDocument()).htmlOfDocument(title, drawn.text, words.language), 'text/html;charset=utf-8') }, { id: 'md', label: words.say('save.md'), does: () => kept('md', () => drawn.text, 'text/markdown;charset=utf-8') }] : []),
    ...(drawn.kind === 'page' ? [{ id: 'html', label: words.say('save.html'), ...(address === null ? { does: () => kept('html', () => drawn.html, 'text/html;charset=utf-8') } : { href: address }) }] : []),
    ...(drawn.kind === 'picture' && address !== null ? [{ id: 'file', label: words.say('save.file'), href: address, name: drawn.name }] : []),
    ...(drawn.kind === 'code' || drawn.kind === 'diagram' ? [{ id: 'txt', label: words.say('save.text'), does: () => kept('txt', () => drawn.text) }] : []),
    ...(drawn.kind !== 'page' && !isUnder ? [{ id: 'print', label: words.say('save.print'), does: async () => { print(); return null } }] : []),
  ]
  const copied = !drawn || drawn.kind === 'picture' ? null : (): string => ('data' in drawn ? cellsOfSheet(drawn.data, view, words) : (textOfSheet(drawn) ?? ''))
  const isOff = isWorking || !drawn
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 print:hidden">
      <div role="group" aria-label={words.say('version', { version, all: versions.length })} className="flex min-w-0 items-center">
        <button type="button" title={words.say('earlier')} aria-label={words.say('earlier')} disabled={!earlier || isEditing} onClick={() => onVersion(earlier!.version)} className={`${QUIET} px-1.5`} data-sheet-earlier=""><Sign name="back" /></button>
        <span className="text-label-sm whitespace-nowrap text-secondary tabular-nums" data-sheet-at="">{words.say(isUnder ? 'versionShort' : 'version', { version, all: versions.at(-1)?.version ?? version })}</span>
        <button type="button" title={words.say('later')} aria-label={words.say('later')} disabled={!later || isEditing} onClick={() => onVersion(later!.version)} className={`${QUIET} px-1.5`} data-sheet-later=""><Sign name="on" /></button>
      </div>
      <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
        {change && !isEditing && drawn && drawn.kind !== 'picture' && <button ref={editButton} type="button" title={words.say('edit')} aria-label={words.say('edit')} disabled={isOff} onClick={onEdit} className={`${BUTTON} px-2`} data-sheet-edit=""><Sign name="pen" /></button>}
        {copied !== null && <button type="button" title={words.say('copy')} aria-label={words.say('copy')} disabled={isOff} onClick={() => void run(async () => { if (!(await copy(copied()))) throw new Refused(words.say('notCopied')); return words.say('copied') })} className={`${BUTTON} px-2`} data-sheet-copy=""><Sign name="copy" /></button>}
        {versions.length > 1 && <button type="button" aria-pressed={isComparing} disabled={!canCompare} onClick={onCompare} className={BUTTON} data-sheet-compare="">{words.say('compare')}</button>}
        {onLarge && <button type="button" aria-pressed={isLarge} onClick={() => onLarge(!isLarge)} className={BUTTON} data-sheet-large="">{words.say(isLarge ? 'small' : 'large')}</button>}
        {files.length > 0 && (
          <Choice label={words.say('save')} isUp={isUnder} isOff={isOff}>
            {(close) => files.map(({ id, label, does, href, name }) => (href !== undefined
              ? <a key={id} href={href} download={href.startsWith('data:') ? name : true} onClick={close} className={CHOICE} data-sheet-as={id}>{label}</a>
              : <button key={id} type="button" onClick={() => { close(); void run(does!) }} className={CHOICE} data-sheet-as={id}>{label}</button>))}
          </Choice>
        )}
      </div>
    </div>
  )
}

/** The name, the text, and what is not saved yet. */
function Edit({ draft, onDraft, onSave, onCancel, words, isOff, next, hasField, isWide }: { draft: Draft; onDraft(draft: Draft): void; onSave(): void; onCancel(): void; words: SheetHost['words']; isOff: boolean; next: number; hasField: boolean; isWide: boolean }) {
  const id = useId()
  const first = useRef<HTMLInputElement>(null)
  const isOpenedByCell = useRef(draft.cells.length > 0)
  useEffect(() => { if (!isOpenedByCell.current) first.current?.focus() }, [])
  return (
    <form onSubmit={(event) => { event.preventDefault(); if (!isOff) onSave() }} onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onCancel() } }} className="flex min-w-0 flex-col gap-2 rounded-lg border border-accent bg-accent-tint p-3 print:hidden" data-sheet-draft={draft.cells.length}>
      <label htmlFor={`${id}-title`} className="text-label-sm font-medium">{words.say('edit.title')}</label>
      <input ref={first} id={`${id}-title`} dir="auto" value={draft.title} maxLength={SHEET_LIMITS.title} readOnly={isOff} onChange={({ target }) => onDraft({ ...draft, title: target.value })} className={FIELD} />
      {hasField && draft.text !== null && (
        <>
          <label htmlFor={`${id}-text`} className="text-label-sm font-medium">{words.say('edit.text')}</label>
          <textarea id={`${id}-text`} dir="auto" value={draft.text} readOnly={isOff} rows={isWide ? 24 : 14} spellCheck={false} onChange={({ target }) => onDraft({ ...draft, text: target.value })} className={`${FIELD} max-h-[60dvh] min-h-40 resize-y font-mono text-mono-ui`} />
        </>
      )}
      <p className="text-label-sm text-secondary">{draft.cells.length > 0 ? words.say('byHandCount', { count: draft.cells.length }) : words.say('edit.unsaved')}</p>
      <div className="flex flex-wrap gap-2">
        <button type="submit" aria-disabled={isOff || undefined} className={`${MAIN} aria-disabled:opacity-50`} data-sheet-save-change="">{words.say('edit.save', { version: next })}</button>
        <button type="button" disabled={isOff} onClick={onCancel} className={BUTTON}>{words.say('edit.cancel')}</button>
      </div>
    </form>
  )
}

function Comparing({ versions, version, compared, onOther, onEnd, words, children }: { versions: readonly SheetVersionAbout[]; version: number; compared: number; onOther(version: number): void; onEnd(): void; words: SheetHost['words']; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-3">
      <h3 id={`${id}-title`} className="text-label font-semibold">{words.say('compared', { before: Math.min(compared, version), after: Math.max(compared, version) })}</h3>
      <div className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm">
        <label htmlFor={id}>{words.say('compareWith')}</label>
        <select id={id} value={compared} onChange={({ target }) => onOther(Number(target.value))} className={`${FIELD} max-w-full`}>
          {versions.filter((one) => one.version !== version).toReversed().map((one) => <option key={one.version} value={one.version}>{words.say('versionShort', { version: one.version, all: versions.at(-1)!.version })} · {words.moment(one.at)}{one.by === 'person' ? ` · ${words.say('byPerson')}` : ''}</option>)}
        </select>
        <button type="button" onClick={onEnd} className={LINK}>{words.say('compareEnd')}</button>
      </div>
      {children}
    </section>
  )
}
