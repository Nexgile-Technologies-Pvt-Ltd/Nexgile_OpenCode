/**
 * The code of a repository by what is known of it (DBR-8): probably unused, not confirmed, not seen, used, and put back, by
 * folder, 50 pieces at a time. Each with the reasons, so that a person who knows better can put it back.
 */
import { SPECS_LIST as LIST } from '../components/specs-styles'
import { useId, useRef, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { UNUSED_CODE_LIMITS, UNUSED_CODE_VIEWS, type UnusedCode, type UnusedCodeItem, type UnusedCodeLook, type UnusedCodeView } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { folderOf } from '../code-uses/model'
import { FileLink } from '../code-uses/UsesResult'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD, SPECS_PANEL } from '../components/SpecsScreen'
import { useTyped } from '../hooks/useInAddress'
import { useOneAction } from '../hooks/useOneAction'
import { knownWords, unusedProblem, VIEW_KEYS } from './model'

export interface CodeListProps {
  code: Pick<UnusedCode, 'items' | 'total' | 'counts'>
  view: UnusedCodeView
  /** What was searched for, and where the page begins. */
  words: string
  offset: number
  busy: boolean
  mayKeep: boolean
  onView(view: UnusedCodeView): void
  onSearch(words: string): void
  onOffset(offset: number): void
  onKeep(item: UnusedCodeItem, kept: boolean): Promise<void>
}

export function CodeList({ code: { items, total, counts }, view, words, offset, busy, mayKeep, onView, onSearch, onOffset, onKeep }: CodeListProps) {
  const { t } = useTranslation()
  const id = useId()
  const [typed, setTyped] = useTyped(words)
  const count = useRef<HTMLParagraphElement>(null)
  const { busy: sending, problem, run } = useOneAction(unusedProblem)
  const go = (next: number) => {
    onOffset(next)
    // the button that was pressed may be gone on the next page
    count.current?.focus()
  }
  const keep = (item: UnusedCodeItem) =>
    void run(async () => {
      await onKeep(item, view !== 'kept')
      // its row went to another view
      count.current?.focus()
    })
  return (
    <section aria-labelledby={`${id}-title`} aria-busy={busy} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4 sm:p-5`} data-unused-code={view} data-unused-shown={items.length}>
      <h2 id={`${id}-title`} className="text-label-lg font-semibold">{t('specs.unusedCode.code.title')}</h2>
      <div className="flex min-w-0 flex-wrap items-end gap-x-6 gap-y-3">
        <div className="flex min-w-0 max-w-full flex-col gap-1">
          <label htmlFor={`${id}-view`} className="text-label-sm font-medium">{t('specs.unusedCode.code.show')}</label>
          <select id={`${id}-view`} className={SPECS_FIELD} value={view} onChange={(event) => onView(event.target.value as UnusedCodeView)} data-unused-view="">
            {UNUSED_CODE_VIEWS.map((v) => <option key={v} value={v}>{t('specs.unusedCode.code.option', { label: t(VIEW_KEYS[v].name), number: formatNumber(counts[v]) })}</option>)}
          </select>
        </div>
        <form
          onSubmit={(event: FormEvent) => {
            event.preventDefault()
            onSearch(typed.trim())
          }}
          role="search"
          className="flex min-w-[min(20rem,100%)] max-w-xl flex-1 flex-wrap items-end gap-2"
        >
          <div className="flex min-w-[min(12rem,100%)] flex-1 flex-col gap-1">
            <label htmlFor={`${id}-search`} className="text-label-sm font-medium">{t('specs.unusedCode.code.search')}</label>
            <input id={`${id}-search`} type="search" value={typed} maxLength={UNUSED_CODE_LIMITS.searchChars} autoComplete="off" spellCheck={false} onChange={(event) => setTyped(event.target.value)} className={SPECS_FIELD} data-unused-search="" />
          </div>
          <SecondaryButton type="submit" className="min-h-11">{t('specs.unusedCode.code.find')}</SecondaryButton>
        </form>
      </div>
      <p className="max-w-3xl text-label-sm text-foreground/70">{t(VIEW_KEYS[view].help)}</p>
      <SpecsProblemNotice problem={problem} />
      <p ref={count} role="status" tabIndex={-1} className="text-label-sm outline-none" data-unused-total={total}>
        {total > 0 ? t('specs.unusedCode.code.shown', { count: total, first: formatNumber(offset + 1), last: formatNumber(offset + items.length), total: formatNumber(total) }) : words ? t('specs.unusedCode.none.found', { words }) : t(VIEW_KEYS[view].none)}
      </p>
      <Folders items={items} canPress={mayKeep && (view === 'probably_unused' || view === 'kept')} view={view} sending={sending} onKeep={keep} />
      {(offset > 0 || offset + items.length < total) && (
        <div className="flex min-w-0 flex-wrap gap-2" data-unused-pages="">
          <SecondaryButton onClick={() => go(Math.max(0, offset - UNUSED_CODE_LIMITS.page))} disabled={busy || offset === 0} aria-disabled={busy || offset === 0} data-unused-previous="">{t('specs.unusedCode.code.previous')}</SecondaryButton>
          <SecondaryButton onClick={() => go(offset + UNUSED_CODE_LIMITS.page)} disabled={busy || offset + items.length >= total} aria-disabled={busy || offset + items.length >= total} data-unused-next="">{t('specs.unusedCode.code.next')}</SecondaryButton>
        </div>
      )}
    </section>
  )
}

const FOLDER = 'font-mono text-label-sm text-foreground/70 wrap-anywhere'

/** The pieces come in the order of their files, so those of a folder can be apart: each stands once, with all of its pieces. */
function byFolder<T extends { file: string }>(items: readonly T[]): Array<{ folder: string; of: T[] }> {
  const folders = new Map<string, T[]>()
  for (const item of items) folders.set(folderOf(item.file), [...(folders.get(folderOf(item.file)) ?? []), item])
  return [...folders].map(([folder, of]) => ({ folder, of }))
}

function Folders({ items, view, canPress, sending, onKeep }: { items: readonly UnusedCodeItem[]; view: UnusedCodeView; canPress: boolean; sending: boolean; onKeep(item: UnusedCodeItem): void }) {
  const { t } = useTranslation()
  return (
    <>
      {byFolder(items).map(({ folder, of }) => (
        <div key={folder} className="flex min-w-0 flex-col gap-1">
          <h3 className={FOLDER} data-unused-folder={folder}>{folder ? <bdi>{folder}/</bdi> : t('specs.codeUses.rootFolder')}</h3>
          <ul className={LIST}>
            {of.map((item) => <Piece key={`${item.file}:${item.line}:${item.in ?? ''}:${item.name}`} item={item} view={view} canPress={canPress} sending={sending} onKeep={() => onKeep(item)} />)}
          </ul>
        </div>
      ))}
    </>
  )
}

const fullName = ({ in: outer, name }: Pick<UnusedCodeItem, 'in' | 'name'>) => (outer ? `${outer}.${name}` : name)

function Piece({ item, view, canPress, sending, onKeep }: { item: UnusedCodeItem; view: UnusedCodeView; canPress: boolean; sending: boolean; onKeep(): void }) {
  const { t } = useTranslation()
  const name = fullName(item)
  const put = view === 'kept'
  return (
    <li className="flex min-w-0 flex-col gap-2 p-3 text-label-sm sm:flex-row sm:items-start sm:justify-between sm:gap-4" data-unused-piece={name} data-unused-class={item.class} data-unused-whole={item.leftOut ? '' : undefined}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="min-w-0 wrap-anywhere">
          <span className="font-mono font-medium"><bdi>{name}</bdi></span> <span className="text-foreground/70">{item.what}</span>
        </p>
        <p className="min-w-0 text-foreground/70">
          <span className="font-mono"><FileLink url={item.url} file={item.file} line={item.line}>{`${item.file}:${item.line}`}</FileLink></span>
          {item.lines !== null && <> {t('specs.unusedCode.code.lines', { count: item.lines, lines: formatNumber(item.lines) })}</>}
        </p>
        {item.runs && <p className="min-w-0 text-foreground/70">{t('specs.unusedCode.code.runs')} <span className="font-mono"><FileLink url={item.runs.url} file={item.runs.file} line={item.runs.line}>{item.runs.name}</FileLink></span></p>}
        {knownWords(item).map(({ key, values }) => <p key={key} className="wrap-anywhere">{t(key, values)}</p>)}
        {view === 'probably_unused' && <p className={item.leftOut ? 'font-medium' : 'text-foreground/70'}>{t(item.leftOut ? 'specs.unusedCode.code.leftOut' : 'specs.unusedCode.code.staysIn')}</p>}
        {item.kept && <p className="text-foreground/70" data-unused-kept="">{item.kept.by?.name ? t('specs.unusedCode.code.keptBy', { name: item.kept.by.name, when: formatDateTime(item.kept.at) }) : t('specs.unusedCode.code.keptAt', { when: formatDateTime(item.kept.at) })}</p>}
      </div>
      {canPress && <SecondaryButton className="shrink-0 self-start" onClick={onKeep} disabled={sending} aria-disabled={sending} aria-label={t(put ? 'specs.unusedCode.code.takeBackOf' : 'specs.unusedCode.code.putBackOf', { name })} data-unused-keep={name}>{t(put ? 'specs.unusedCode.code.takeBack' : 'specs.unusedCode.code.putBack')}</SecondaryButton>}
    </li>
  )
}

/** What no code calls but something names, such as a row of a table: it is not claimed, and a person can look at the place. */
export function NamedElsewhere({ look: { named, namedTotal } }: { look: Pick<UnusedCodeLook, 'named' | 'namedTotal'> }) {
  const { t } = useTranslation()
  return (
    <section aria-labelledby="unused-named" className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 sm:p-5`} data-unused-named={namedTotal}>
      <div className="max-w-3xl min-w-0">
        <h2 id="unused-named" className="text-label-lg font-semibold">{t('specs.unusedCode.named.title')}</h2>
        <p className="text-label-sm text-foreground/70">{t('specs.unusedCode.named.intro')}</p>
      </div>
      <ul className={LIST}>
        {named.map((n) => (
          <li key={`${n.file}:${n.line}:${n.in ?? ''}:${n.name}`} className="flex min-w-0 flex-col gap-0.5 p-3 text-label-sm" data-unused-named-piece={fullName(n)}>
            <p className="wrap-anywhere"><span className="font-mono font-medium"><bdi>{fullName(n)}</bdi></span> <span className="text-foreground/70">{n.what}</span></p>
            <p className="font-mono text-foreground/70"><FileLink url={n.url} file={n.file} line={n.line}>{`${n.file}:${n.line}`}</FileLink></p>
            <p>{n.at ? <>{n.at.name ? t('specs.unusedCode.named.atOther', { name: n.at.name }) : t('specs.unusedCode.named.at')} <span className="font-mono"><FileLink url={n.at.url} file={n.at.file} line={n.at.line}>{`${n.at.file}:${n.at.line}`}</FileLink></span></> : t('specs.unusedCode.named.somewhere')}</p>
          </li>
        ))}
      </ul>
      {namedTotal > named.length && <p className="text-label-sm text-foreground/70">{t('specs.unusedCode.named.more', { count: namedTotal - named.length, names: formatNumber(namedTotal - named.length) })}</p>}
    </section>
  )
}
