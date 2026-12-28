/**
 * KNW-2: the windows about a page, a folder or a file with everything below it: where it goes, how much is deleted with it, and what brings
 * it back.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeFile, KnowledgeFolder, KnowledgeTreeCounts, KnowledgeTreeInside, KnowledgeTreeItem, KnowledgeTreeRef } from '@nexgile/platform-client'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { codeOf, detailsOf, reasonOf } from '../../shell/errors'
import { SpecsProblemNotice } from '../components/parts'
import { useSending } from '../contents/useSending'
import type { SpecsProblem } from '../specs-errors'
import { EraseOffer } from './KnowledgeDialogs'
import { countOf, countsWords, foldersFor, pagesFor, treeProblem, withoutItself, type TreeSpot } from './pages-model'
import { optionsNamed, PlaceChoice, TOP, type PlaceOption } from './PlaceChoice'
import { TYPING_MS } from './use-found-files'

/** The pages whose name has these words, once the person stops typing. Null: they are being asked for. */
function useNamedPages(words: string, find: (words: string) => Promise<readonly KnowledgeFile[]>): { files: readonly KnowledgeFile[] | null; problem: SpecsProblem | null } {
  const [found, setFound] = useState<{ words: string; files: readonly KnowledgeFile[]; problem: SpecsProblem | null }>({ words: '', files: [], problem: null })
  useEffect(() => {
    if (words === '') return
    let isLatest = true
    const timer = setTimeout(async () => {
      const next = await find(words).then((files) => ({ words, files, problem: null }), (error: unknown) => ({ words, files: [], problem: treeProblem(error) }))
      if (isLatest) setFound(next)
    }, TYPING_MS)
    return () => {
      isLatest = false
      clearTimeout(timer)
    }
  }, [words, find])
  return words === '' ? { files: [], problem: null } : found.words === words ? found : { files: null, problem: null }
}

/** Another place for something: a folder, or a page. The pages with nothing below them are found by their name. */
export function MoveKnowledgeDialog({ folders, item, from, findPages, move, onClose }: {
  folders: readonly KnowledgeFolder[]
  item: KnowledgeTreeItem
  from: string | null
  findPages(words: string): Promise<readonly KnowledgeFile[]>
  move(under: KnowledgeTreeRef | null): Promise<void>
  onClose(): void
}) {
  const { t } = useTranslation()
  const [to, setTo] = useState<string | undefined>(undefined)
  const [typed, setTyped] = useState('')
  const { busy, problem, run } = useSending(treeProblem)
  const words = typed.trim()
  const named = useNamedPages(words, findPages)
  const here = t('specs.knowledge.tree.isHere')
  const optionOf = useCallback(
    ({ under, name, path, level, isPage, refused }: TreeSpot): PlaceOption => ({
      value: 'fileId' in under ? under.fileId : under.folderId,
      name,
      path,
      level,
      isPage,
      note: from !== null && 'folderId' in under && under.folderId === from ? here : refused === null ? null : t(refused === 'cycle' ? 'specs.knowledge.tree.isBelowIt' : 'specs.knowledge.tree.isTooDeep'),
    }),
    [t, from, here],
  )
  const spots = useMemo(() => foldersFor(folders, item).map(optionOf), [folders, item, optionOf])
  const pages = useMemo(() => pagesFor(folders, item, named.files ?? []).map(optionOf), [folders, item, named.files, optionOf])
  const shown = words === '' ? spots : [...optionsNamed(spots, words), ...pages]
  const underOf = (value: string): KnowledgeTreeRef | null => (value === TOP ? null : pages.some((page) => page.value === value) ? { fileId: value } : { folderId: value })
  return (
    <SettingsDialog
      name="knowledge-move"
      title={t('specs.knowledge.pages.move.title', { name: item.name })}
      busy={busy}
      wide
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        if (to !== undefined) void run(() => move(underOf(to)), onClose)
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || to === undefined} data-knowledge-move-save="">{t(busy ? 'specs.knowledge.folders.moving' : 'specs.knowledge.folders.moveButton')}</PrimaryButton>
        </>
      }
    >
      <PlaceChoice typed={typed} onTyped={setTyped} options={shown} topNote={from === null ? here : null} isSearching={named.files === null} hasFailed={named.problem !== null} chosen={to} onChoose={setTo} busy={busy} findLabel={t('specs.knowledge.pages.move.find')} />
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
