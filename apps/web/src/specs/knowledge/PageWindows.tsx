/**
 * KNW-2: the windows about a page, a folder or a file with everything below it: where it goes, how much is deleted with it, and what brings
 * it back.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileText, Folder } from 'lucide-react'
import type { KnowledgeFile, KnowledgeFolder, KnowledgeTreeCounts, KnowledgeTreeInside, KnowledgeTreeItem, KnowledgeTreeRef } from '@nexgile/platform-client'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { codeOf, detailsOf, reasonOf } from '../../shell/errors'
import { ListSearch } from '../components/ListSearch'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useSending } from '../contents/useSending'
import type { SpecsProblem } from '../specs-errors'
import { EraseOffer } from './KnowledgeDialogs'
import { countOf, countsWords, foldersFor, pagesFor, treeProblem, withoutItself, type TreeSpot } from './pages-model'
import { TYPING_MS } from './use-found-files'
import { holdsWords } from '../../shell/find-words'
import { FoundMore } from '../components/FoundMore'

const sameRef = (a: KnowledgeTreeRef | null, b: KnowledgeTreeRef | null): boolean => JSON.stringify(a) === JSON.stringify(b)

type FindPages = (words: string) => Promise<{ items: readonly KnowledgeFile[]; nextCursor: string | null }>

/** The first pages whose name has these words, once the person stops typing. Null: they are being asked for. */
function useNamedPages(words: string, find: FindPages): { files: readonly KnowledgeFile[] | null; isMore: boolean; problem: SpecsProblem | null } {
  const [found, setFound] = useState<{ words: string; files: readonly KnowledgeFile[]; isMore: boolean; problem: SpecsProblem | null }>({ words: '', files: [], isMore: false, problem: null })
  useEffect(() => {
    if (words === '') return
    let isLatest = true
    const timer = setTimeout(async () => {
      const next = await find(words).then(({ items, nextCursor }) => ({ words, files: items, isMore: nextCursor !== null, problem: null }), (error: unknown) => ({ words, files: [], isMore: false, problem: treeProblem(error) }))
      if (isLatest) setFound(next)
    }, TYPING_MS)
    return () => {
      isLatest = false
      clearTimeout(timer)
    }
  }, [words, find])
  return words === '' ? { files: [], isMore: false, problem: null } : found.words === words ? found : { files: null, isMore: false, problem: null }
}

/** Another place for something: a folder, or a page. The pages with nothing below them are found by their name. */
export function MoveKnowledgeDialog({ folders, item, from, findPages, move, onClose }: {
  folders: readonly KnowledgeFolder[]
  item: KnowledgeTreeItem
  from: string | null
  findPages: FindPages
  move(under: KnowledgeTreeRef | null): Promise<void>
  onClose(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  /** Undefined: nothing is chosen; null: the top. */
  const [to, setTo] = useState<KnowledgeTreeRef | null | undefined>(undefined)
  const [typed, setTyped] = useState('')
  const { busy, problem, run } = useSending(treeProblem)
  const words = typed.trim()
  const named = useNamedPages(words, findPages)
  const spots = useMemo(() => foldersFor(folders, item), [folders, item])
  const shown = useMemo((): TreeSpot[] => {
    if (words === '') return spots
    return [...spots.filter(({ name, path }) => holdsWords(words, ...path, name)), ...pagesFor(folders, item, named.files ?? [])]
  }, [spots, words, folders, item, named.files])
  const option = (under: KnowledgeTreeRef | null, label: string, level: number, note: string | null, isPage = false) => {
    const Icon = isPage ? FileText : Folder
    const value = under === null ? 'top' : 'fileId' in under ? under.fileId : under.folderId
    return (
      <label key={value} className={`flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-label-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${note ? 'opacity-60' : 'hover:bg-hover'}`} style={{ paddingInlineStart: `${level * 0.75}rem` }}>
        <input type="radio" name={`${id}-to`} checked={to !== undefined && sameRef(to, under)} disabled={note !== null || busy} onChange={() => setTo(under)} data-knowledge-move-to={value} />
        {under !== null && <Icon aria-hidden="true" className="size-4 shrink-0 text-accent" />}
        <span className="min-w-0 wrap-anywhere">{label}</span>
        {note && <span className="shrink-0 text-muted-foreground">{note}</span>}
      </label>
    )
  }
  const here = t('specs.knowledge.tree.isHere')
  const noteOf = ({ under, refused }: TreeSpot) => (from !== null && sameRef(under, { folderId: from }) ? here : refused === null ? null : t(refused === 'cycle' ? 'specs.knowledge.tree.isBelowIt' : 'specs.knowledge.tree.isTooDeep'))
  return (
    <SettingsDialog
      name="knowledge-move"
      title={t('specs.knowledge.pages.move.title', { name: item.name })}
      busy={busy}
      wide
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        if (to !== undefined) void run(() => move(to), onClose)
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || to === undefined} data-knowledge-move-save="">{t(busy ? 'specs.knowledge.folders.moving' : 'specs.knowledge.folders.moveButton')}</PrimaryButton>
        </>
      }
    >
      <div className="[&_input]:h-9 [&_input]:rounded-md pointer-coarse:[&_input]:h-11">
        <ListSearch
          aria-label={t('specs.knowledge.pages.move.find')}
          placeholder={t('specs.knowledge.pages.move.find')}
          value={typed}
          maxLength={120}
          onChange={(event) => {
            setTyped(event.target.value)
            // what is chosen is always in sight
            setTo(undefined)
          }}
        />
      </div>
      <fieldset className="flex min-w-0 flex-col gap-0.5" aria-busy={named.files === null} data-knowledge-move-places={shown.length}>
        <legend className="sr-only">{t('specs.knowledge.folders.chooseWhere')}</legend>
        {words === '' && option(null, t('specs.knowledge.folders.top'), 1, from === null ? here : null)}
        {shown.map((spot) => option(spot.under, words === '' ? spot.name : [...spot.path, spot.name].join(' / '), words === '' ? spot.level : 1, noteOf(spot), spot.isPage))}
        {named.files === null && <SkeletonRows rows={2} label={t('specs.knowledge.search.searching')} />}
        {words !== '' && named.files !== null && !named.problem && shown.length === 0 && <p role="status" className="text-label-sm text-muted-foreground">{t(named.isMore ? 'specs.sources.add.nothingYet' : 'specs.knowledge.tree.nothingFound')}</p>}
        <FoundMore count={named.isMore && shown.length > 0 ? shown.length : null} className="text-muted-foreground" />
      </fieldset>
      <SpecsProblemNotice problem={problem ?? named.problem} />
    </SettingsDialog>
  )
}

/** The new numbers that the server answers when there is more or less below it by now. */
const countsIn = (error: unknown): KnowledgeTreeCounts | null => (codeOf(error) === 'conflict' && reasonOf(error) === 'changed' ? ((detailsOf(error).counts as KnowledgeTreeCounts | undefined) ?? null) : null)

/** Asks before something is deleted, once it is known how much goes with it. */
export function DeleteTogetherDialog({ item, look, remove, onErase, onClose }: {
  item: Pick<KnowledgeTreeItem, 'kind' | 'name'>
  look(): Promise<KnowledgeTreeInside>
  remove(counts: KnowledgeTreeCounts): Promise<void>
  onErase?: (() => void) | undefined
  onClose(): void
}) {
  const { t } = useTranslation()
  const [inside, setInside] = useState<KnowledgeTreeInside | null>(null)
  const [failed, setFailed] = useState<SpecsProblem | null>(null)
  const { busy, problem, run } = useSending(treeProblem)
  const ask = useRef(look)
  ask.current = look
  const count = useCallback(async () => {
    setFailed(null)
    try {
      setInside(await ask.current())
    } catch (error) {
      setFailed(treeProblem(error))
    }
  }, [])
  useEffect(() => void count(), [count])
  const { name } = item
  const below = inside && withoutItself(item, inside.counts)
  const refused = inside?.refused ?? null
  const words = !inside || !below ? null
    : refused ? t(`specs.knowledge.pages.delete.refused.${refused}`, { name, count: inside.hidden })
    : countOf(below) === 0 ? t('specs.knowledge.pages.delete.alone')
    : t('specs.knowledge.pages.delete.with', { what: countsWords(t, below) })
  return (
    <SettingsDialog
      name="knowledge-delete"
      title={t('specs.knowledge.pages.delete.title', { name })}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        if (!inside || refused) return
        void run(async () => {
          try {
            await remove(inside.counts)
          } catch (error) {
            const counts = countsIn(error)
            if (!counts) throw error
            setInside({ ...inside, counts })
            return { key: 'specs.knowledge.pages.refused.changed' }
          }
        }, onClose)
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t(refused ? 'specs.knowledge.strip.close' : 'specs.knowledge.cancel')}</SecondaryButton>
          {!refused && <DangerButton type="submit" disabled={busy || !inside} data-knowledge-delete-confirm="">{t(busy ? 'specs.knowledge.folders.deleting' : 'specs.knowledge.deleteYes')}</DangerButton>}
        </>
      }
    >
      <div role="status" className="text-label-sm" data-knowledge-delete-counts={below ? countOf(below) : ''}>
        {words ?? (!failed && t('specs.knowledge.pages.delete.counting'))}
      </div>
      <SpecsProblemNotice problem={failed} onRetry={() => void count()} />
      <EraseOffer busy={busy} onErase={onErase} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** What only some people may open would go, or come back, to where others may open it too. */
export function OpenToAllDialog({ name, isBack, go, onClose }: { name: string; /** It was deleted, and comes back. */ isBack: boolean; go(): Promise<void>; onClose(): void }) {
  const { t } = useTranslation()
  const { busy, problem, run } = useSending(treeProblem)
  const [title, text, yes] = isBack
    ? [t('specs.knowledge.pages.openToAll.title', { name }), t('specs.knowledge.pages.openToAll.text'), t('specs.knowledge.pages.openToAll.yes')]
    : [t('specs.knowledge.pages.move.opens.title', { name }), t('specs.knowledge.pages.move.opens.text'), t('specs.knowledge.pages.move.opens.yes')]
  return (
    <SettingsDialog
      name="knowledge-open-to-all"
      title={title}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void run(go, onClose)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} data-knowledge-open-to-all="">{busy ? t(isBack ? 'specs.knowledge.pages.restoring' : 'specs.knowledge.folders.moving') : yes}</PrimaryButton>
        </>
      }
    >
      <p className="text-label-sm">{text}</p>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
