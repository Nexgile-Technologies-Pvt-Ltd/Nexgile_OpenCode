/**
 * RPL-8: one merge: the products with their sums, the rows of what they do with a choice for each, and the features of the
 * target that follow from the choices (`?view=target`). The address names the merge with its view, filter and words, so
 * that each can be sent as a link and Back leaves it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot, Check, FolderTree, GitMerge, Pencil, Trash2 } from 'lucide-react'
import { PRODUCT_MERGE_LIMITS, type MergeShow, type ProductMerge, type ProductMergeChanged, type ProductMergeRow, type ProductMergeTree, type SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { usePagedList } from '../../settings/components/use-paged-list'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useFlag } from '../../shell/flags'
import { navigateShell } from '../../shell/router'
import { useSession } from '../../shell/session'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useMembers } from '../open-points/parts'
import { useSave } from '../parity/closing/dialogs'
import type { ParityProblem } from '../parity/model'
import { askToCompare, askToCompareShown, MERGE_AGENT_FLAGS } from './ask-agent'
import { ChooseDialog, JoinDialog, MakeDialog, RenameDialog, RowDialog, SplitDialog } from './dialogs'
import { mayChange, mergeProblem, mergeSearch, nameOfSide, refOf, SEARCH_CHARS, SHOW_KEYS, showsOf, type MergeQuery } from './model'
import { LIST, Progress, Row, Sides, Tree } from './parts'

const PAGE = 50
type Dialog = { kind: 'choose' | 'join'; rows: readonly ProductMergeRow[] } | { kind: 'row' | 'split' | 'open'; row: ProductMergeRow } | { kind: 'rename' | 'delete' | 'make' }

export function MergeView({ org, project, client, mergeId, enabled, query, seq, onMerge, onDeleted }: { org: CurrentOrg; project: Pick<SpecProjectDetail, 'id' | 'key'>; client: SpecsClient; mergeId: string; enabled: boolean; query: MergeQuery; seq: number; onMerge(merge: ProductMerge): void; onDeleted(): void }) {
  const { t } = useTranslation()
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id, mergeId }), [org.orgId, project.id, mergeId])
  const [merge, setMerge] = useState<ProductMerge | null>(null)
  const [tree, setTree] = useState<ProductMergeTree | null>(null)
  const [problem, setProblem] = useState<ParityProblem | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set())
  const [done, setDone] = useState<string | null>(null)
  const [words, setWords] = useState(query.q)
  const round = useRef(0)
  const total = useRef(0)
  const me = useSession().session?.user.id ?? ''
  const members = useMembers(org, project.id, client)
  // the button shows again when a switch changes while the page is open
  useFlag(MERGE_AGENT_FLAGS[0], org.orgId)
  useFlag(MERGE_AGENT_FLAGS[1], org.orgId)
  const target = query.view === 'target'

  const read = useCallback(async () => {
    const mine = ++round.current
    try {
      const [answer, features] = await Promise.all([client.call('specs.productMerges.get', { params }), target ? client.call('specs.productMerges.tree', { params }) : null])
      if (mine !== round.current) return
      setMerge(answer)
      setTree(features)
      setProblem(null)
    } catch (error) {
      if (mine === round.current) setProblem(mergeProblem(error))
    }
  }, [client, params, target])
  const asked = JSON.stringify([mergeId, query.show, query.q.trim()])
  const [rows, list] = usePagedList<ProductMergeRow>(asked, async (cursor) => {
    const q = query.q.trim()
    const page = await client.call('specs.productMerges.rows', { params, query: { limit: PAGE, ...(query.show ? { show: query.show } : {}), ...(q ? { q } : {}), ...(cursor ? { cursor } : {}) } })
    total.current = page.total
    return page
  })
  useEffect(() => {
    void read()
    return () => {
      // an answer after the page is left is nobody's
      round.current += 1
    }
  }, [read, seq])
  // the list has read its first page by itself; what changed since is read again without taking away what is shown
  const readFor = useRef(seq)
  useEffect(() => {
    if (readFor.current === seq) return
    readFor.current = seq
    void list.refresh()
  }, [list, seq])
  const go = useCallback((change: Partial<MergeQuery>, replace = false) => navigateShell(`${window.location.pathname}${mergeSearch({ ...query, merge: mergeId, ...change })}`, { replace }), [query, mergeId])
  // what is typed is looked for when the typing stops; what an address brings is typed
  const sent = useRef(query.q)
  useEffect(() => {
    if (query.q !== sent.current) {
      sent.current = query.q
      setWords(query.q)
    }
  }, [query.q])
  useEffect(() => {
    if (words.trim() === sent.current.trim()) return
    const timer = setTimeout(() => {
      sent.current = words.trim()
      setTicked(new Set())
      go({ q: words }, true)
    }, 300)
    return () => clearTimeout(timer)
  }, [words, go])

  const again = () => {
    void read()
    void list.refresh()
  }
  const { busy, problem: failed, run } = useSave(again, mergeProblem)
  const put = (next: ProductMerge) => {
    // a read that started before this answer is older than it
    round.current += 1
    setMerge(next)
    onMerge(next)
  }
  const changed = (say: string) => (answer: ProductMergeChanged) => {
    put(answer.merge)
    const now = new Map(answer.rows.map((r) => [r.id, r]))
    const gone = new Set(answer.gone)
    list.update((shown) => shown.flatMap((r) => (gone.has(r.id) ? [] : [now.get(r.id) ?? r])))
    // a new row of its own, and a filter that no longer fits, are the list's to say
    if (gone.size > 0 || answer.rows.some((r) => !rows.items.some((x) => x.id === r.id))) void list.refresh()
    setTicked(new Set())
    setDialog(null)
    setDone(say)
  }
  if (!merge) return problem ? <SpecsProblemNotice problem={problem} onRetry={again} /> : <SkeletonRows rows={6} label={t('specs.parity.loading')} />

  const open = (d: Dialog) => {
    setDone(null)
    setDialog(d)
  }
  const { counts } = merge
  const chosen = rows.items.filter((r) => ticked.has(r.id) && mayChange(r, merge))
  const free = rows.items.filter((r) => mayChange(r, merge))
  const tooMany = chosen.length > PRODUCT_MERGE_LIMITS.rowsPerChange
  /** The row as it is now; one that somebody joined with another stays as it was, and the API says that it is gone. */
  const now = (r: ProductMergeRow) => rows.items.find((x) => x.id === r.id) ?? r
  const common = { client, params, merge, onClose: () => setDialog(null), onStale: again }
  const waiting = tree ? tree.waiting.features + tree.waiting.drops : 0
  const listProblem = rows.error ? mergeProblem(rows.error) : null
  const view = (to: MergeQuery['view'], label: string, Icon: typeof Check) => (
    <ShellLink href={`${window.location.pathname}${mergeSearch({ merge: mergeId, view: to })}`} aria-current={query.view === to ? 'page' : undefined} className={`inline-flex items-center gap-2 rounded-md border px-3 py-1.5 ${query.view === to ? 'border-accent bg-accent-tint text-accent' : 'border-border hover:bg-foreground/5'}`} data-merge-view={to ?? 'rows'}>
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      {label}
    </ShellLink>
  )

  return (
    <div className="flex min-w-0 flex-col gap-5" data-merge={merge.id}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-label-lg font-semibold wrap-anywhere">{merge.name}</h2>
          <p className="text-label-sm text-muted-foreground wrap-anywhere">{t('specs.productMerge.into', { name: merge.target.folder ? `${merge.target.name}: ${merge.target.folder}` : merge.target.name })}</p>
        </div>
        <span className="flex min-w-0 flex-wrap gap-2">
          {askToCompareShown(org.orgId, merge) && <SecondaryButton className="gap-2" onClick={() => askToCompare(org.orgId, project.id, merge)} data-merge-ask-agent=""><Bot aria-hidden="true" className="size-4 shrink-0" />{t('specs.productMerge.agent.ask')}</SecondaryButton>}
          {merge.mayEdit && <SecondaryButton className="gap-2" onClick={() => open({ kind: 'rename' })} data-merge-rename=""><Pencil aria-hidden="true" className="size-4 shrink-0" />{t('specs.productMerge.rename.open')}</SecondaryButton>}
          {merge.mayDelete && <SecondaryButton className="gap-2" onClick={() => open({ kind: 'delete' })} data-merge-delete=""><Trash2 aria-hidden="true" className="size-4 shrink-0" />{t('specs.productMerge.delete.open')}</SecondaryButton>}
        </span>
      </div>
      {!enabled && <p className="rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm" data-merge-off="">{t('specs.productMerge.off')}</p>}
      <div role="status" className="empty:hidden">{done && <p className="rounded-md border border-border bg-accent-tint px-3 py-2 text-label-sm wrap-anywhere" data-merge-done="">{done}</p>}</div>
      <SpecsProblemNotice problem={problem ?? failed} onRetry={problem ? again : undefined} />
      <Progress counts={counts} />
      <Sides merge={merge} orgSlug={org.slug} projectKey={project.key} />
      <nav aria-label={t('specs.productMerge.views')} className="flex min-w-0 flex-wrap gap-2 text-label-sm">
        {view(null, t('specs.productMerge.viewRows'), GitMerge)}
        {view('target', t('specs.productMerge.viewTarget'), FolderTree)}
      </nav>

      {target ? (
        <section aria-labelledby="merge-tree" className="flex min-w-0 flex-col gap-3">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <h3 id="merge-tree" className="text-label font-semibold">{t('specs.productMerge.tree.title')}</h3>
            {merge.mayMake && waiting > 0 && <PrimaryButton className="gap-2" onClick={() => open({ kind: 'make' })} data-merge-make=""><Check aria-hidden="true" className="size-4 shrink-0" />{t('specs.productMerge.make.open')}</PrimaryButton>}
          </div>
          <p className="max-w-3xl text-label-sm text-muted-foreground">{t('specs.productMerge.tree.intro')}</p>
          {tree ? <Tree merge={merge} tree={tree} orgSlug={org.slug} projectKey={project.key} /> : !problem && <SkeletonRows rows={6} label={t('specs.parity.loading')} />}
        </section>
      ) : (
        <section aria-label={t('specs.productMerge.viewRows')} className="flex min-w-0 flex-col gap-3">
          <div className="flex min-w-0 flex-wrap items-end gap-3">
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor="merge-show" className="text-label-sm font-medium">{t('specs.productMerge.show.label')}</label>
              <select
                id="merge-show"
                className={`${SPECS_FIELD} max-w-full`}
                value={query.show ?? ''}
                onChange={(event) => {
                  setTicked(new Set())
                  go({ show: (event.target.value || null) as MergeShow | null })
                }}
              >
                <option value="">{t('specs.productMerge.show.all')}</option>
                {showsOf(merge).map((s) => <option key={s} value={s}>{s === 'a' || s === 'b' || s === 'c' ? t(SHOW_KEYS[s], { name: nameOfSide(merge, s) }) : t(SHOW_KEYS[s])}</option>)}
              </select>
            </div>
            <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1 sm:max-w-sm">
              <label htmlFor="merge-q" className="text-label-sm font-medium">{t('specs.productMerge.search')}</label>
              <input id="merge-q" type="search" className={SPECS_FIELD} value={words} maxLength={SEARCH_CHARS} onChange={(event) => setWords(event.target.value)} />
            </div>
          </div>
          {free.length > 0 && (
            <div className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm" data-merge-bar={chosen.length}>
              <label className="flex items-center gap-2"><input type="checkbox" className="size-4 shrink-0" checked={chosen.length === free.length} disabled={busy} onChange={(event) => setTicked(new Set(event.target.checked ? free.map((r) => r.id) : []))} data-merge-tick-all="" />{t('specs.productMerge.tickAll')}</label>
              {chosen.length > 0 && (
                <>
                  <span>{t('specs.productMerge.ticked', { count: chosen.length, formatted: formatNumber(chosen.length) })}</span>
                  <SecondaryButton disabled={busy || tooMany} onClick={() => open({ kind: 'choose', rows: chosen })} data-merge-choose-ticked="">{t('specs.productMerge.choose.open')}</SecondaryButton>
                  {chosen.length > 1 && chosen.length <= PRODUCT_MERGE_LIMITS.rowsPerJoin && <SecondaryButton disabled={busy} onClick={() => open({ kind: 'join', rows: chosen })} data-merge-join="">{t('specs.productMerge.join.open')}</SecondaryButton>}
                  {tooMany && <span className="text-destructive">{t('specs.productMerge.tooManyTicked', { max: formatNumber(PRODUCT_MERGE_LIMITS.rowsPerChange) })}</span>}
                </>
              )}
            </div>
          )}
          {rows.status === 'loading' && <SkeletonRows rows={6} label={t('specs.parity.loading')} />}
          {rows.status !== 'loading' && rows.items.length === 0 && !listProblem && <p className="text-label-sm text-foreground/70" data-merge-no-rows="">{t(query.show || query.q.trim() ? 'specs.productMerge.noMatch' : 'specs.productMerge.noRows')}</p>}
          {rows.items.length > 0 && (
            <>
              <p className="text-label-sm text-foreground/80" data-merge-shown={rows.items.length} data-merge-total={total.current}>{t('specs.productMerge.shown', { count: total.current, formatted: formatNumber(total.current), shown: formatNumber(rows.items.length) })}</p>
              <ul className={LIST}>
                {rows.items.map((r) => (
                  <Row
                    key={r.id}
                    merge={merge}
                    row={r}
                    orgSlug={org.slug}
                    projectKey={project.key}
                    ticked={ticked.has(r.id)}
                    busy={busy}
                    acts={{
                      onTick: (row, on) =>
                        setTicked((was) => {
                          const next = new Set(was)
                          if (on) next.add(row.id)
                          else next.delete(row.id)
                          return next
                        }),
                      onChoose: (row) => open({ kind: 'choose', rows: [row] }),
                      onOpenAgain: (row) => open({ kind: 'open', row }),
                      onEdit: (row) => open({ kind: 'row', row }),
                      onSplit: (row) => open({ kind: 'split', row }),
                      onAnswer: (row, answer) => {
                        setDone(null)
                        void run(async () => changed(t(answer === 'accept' ? 'specs.productMerge.done.accepted' : 'specs.productMerge.done.refused'))(await client.call('specs.productMerges.answer', { params, body: { rows: [refOf(row)], answer } })))
                      },
                    }}
                  />
                ))}
              </ul>
            </>
          )}
          <SpecsProblemNotice problem={listProblem} onRetry={() => void list.refresh()} />
          {rows.hasMore && <SecondaryButton className="w-fit" disabled={rows.loadingMore} onClick={() => void list.loadMore()} data-merge-more="">{t(rows.loadingMore ? 'specs.parity.loading' : 'specs.productMerge.more')}</SecondaryButton>}
        </section>
      )}

      {dialog?.kind === 'rename' && (
        <RenameDialog
          {...common}
          onSaved={(saved) => {
            put(saved)
            setDialog(null)
            setDone(t('specs.productMerge.done.renamed'))
          }}
        />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          name="merge-delete"
          title={t('specs.productMerge.delete.title', { name: merge.name })}
          description={<p>{t('specs.productMerge.delete.intro')}</p>}
          confirmLabel={t('specs.productMerge.delete.open')}
          busyLabel={t('specs.parity.delete.busy')}
          danger
          describe={mergeProblem}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await client.call('specs.productMerges.delete', { params })
            setDialog(null)
            onDeleted()
          }}
        />
      )}
      {dialog?.kind === 'choose' && <ChooseDialog {...common} rows={dialog.rows.map(now)} members={members} me={me} onChanged={changed(t('specs.productMerge.done.chosen', { count: dialog.rows.length, formatted: formatNumber(dialog.rows.length) }))} />}
      {dialog?.kind === 'join' && <JoinDialog {...common} rows={dialog.rows.map(now)} onChanged={changed(t('specs.productMerge.done.joined'))} />}
      {dialog?.kind === 'row' && <RowDialog {...common} row={now(dialog.row)} onChanged={changed(t('specs.productMerge.done.changed', { name: dialog.row.name }))} />}
      {dialog?.kind === 'split' && <SplitDialog {...common} row={now(dialog.row)} onChanged={changed(t('specs.productMerge.done.split'))} />}
      {dialog?.kind === 'open' && (
        <ConfirmDialog
          name="merge-open"
          title={t('specs.productMerge.takeBack.title', { name: dialog.row.name })}
          description={<p>{t('specs.productMerge.takeBack.intro')}</p>}
          confirmLabel={t('specs.productMerge.choose.takeBack')}
          busyLabel={t('specs.parity.form.saving')}
          describe={(error) => {
            const found = mergeProblem(error)
            if (found.stale) again()
            return found
          }}
          onClose={() => setDialog(null)}
          onConfirm={async () => changed(t('specs.productMerge.done.opened'))(await client.call('specs.productMerges.choose', { params, body: { rows: [refOf(now(dialog.row))], choice: 'open' } }))}
        />
      )}
      {dialog?.kind === 'make' && tree && (
        <MakeDialog
          {...common}
          tree={tree}
          alone={org.personal}
          onMade={(answer) => {
            put(answer.merge)
            setTree(answer.tree)
            void list.refresh()
            setDialog(null)
            setDone([...(answer.made > 0 ? [t('specs.productMerge.done.made', { count: answer.made, formatted: formatNumber(answer.made) })] : []), ...(answer.dropped > 0 ? [t('specs.productMerge.done.dropped', { count: answer.dropped, formatted: formatNumber(answer.dropped) })] : [])].join(' ') || t('specs.productMerge.done.nothingNew'))
          }}
        />
      )}
    </div>
  )
}
