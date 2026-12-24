/**
 * The Standards tab of a design's side panel (DSI-2): which of the company's rules the design breaks, each with the
 * passage, why, its comment and **Ask for an exception**; the rules an exception covers and until when; the ones the
 * agent could not tell; and, folded, the ones it keeps or that do not apply. **Check now** asks the agent to look again
 * at what changed since the last check. The tab shows only where the organisation checks its designs and a rule is for
 * the project (`index.ts`).
 */
import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TextSelection } from '@tiptap/pm/state'
import { findQuoteInDoc } from '@nexgile/spec-editor/collab/adapter'
import type { DesignStandardRow, PlatformClient, StandardRuleRef } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { formatShortDateTime } from '../../settings/format'
import { openThread } from '../comments/attach'
import { commentStoreFor } from '../comments/store'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useProjectEventsOf } from '../design-docs/links-store'
import { eventsProjectOf, type SpecDocumentContext } from '../editor/registries'
import { specsProblem } from '../specs-errors'
import { designStandardsStore } from './design-store'
import { AskExceptionDialog } from './exception-dialogs'
import { designGroups, failureKey, GROUP_KEYS, type DesignGroups } from './model'
import { RuleLine, useDay } from './parts'

/** A text is stored 2 s after its last change, and every 10 s while somebody types. */
const STORED_AFTER_MS = 5_000
const LINK = 'min-h-6 rounded text-label-sm underline underline-offset-2 hover:bg-foreground/[0.06]'

/** Selects `passage` in the editor and goes there; false when the words are not there once (changed, or twice). */
export function revealPassage(editor: SpecDocumentContext['editor'], passage: string): boolean {
  if (!editor || editor.isDestroyed) return false
  // the words as the page shows them: the check quotes the design's Markdown
  const shown = passage.replace(/\*\*|__|`/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  for (const exact of new Set([passage, shown, ...shown.split('\n')].map((s) => s.replace(/^\s*(?:[-*+]|\d+[.)]|#{1,6}|>)\s+/, '').trim()))) {
    if (exact.length < 3) continue
    const found = findQuoteInDoc(editor.state.doc, { exact, prefix: '', suffix: '' })
    if (found.count !== 1 || found.from === undefined || found.to === undefined) continue
    const { state } = editor
    editor.view.dispatch(state.tr.setSelection(TextSelection.between(state.doc.resolve(found.from), state.doc.resolve(found.to))).scrollIntoView())
    editor.view.focus()
    return true
  }
  return false
}

export interface StandardsPanelViewProps {
  rows: readonly DesignStandardRow[]
  mayAsk: boolean
  onAsk(rule: StandardRuleRef): void
  onPassage(passage: string): boolean
  onThread(threadId: string): void
}

function Row({ row, onAsk, onPassage, onThread, mayAsk }: { row: DesignStandardRow } & Omit<StandardsPanelViewProps, 'rows'>) {
  const { t } = useTranslation()
  const day = useDay()
  const [lost, setLost] = useState(false)
  const mayAskHere = mayAsk && row.verdict === 'breaks' && !row.requested
  return (
    <li className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-border bg-raised p-3 text-label-sm" data-design-rule={row.rule.number} data-rule-verdict={row.verdict ?? 'unchecked'} data-rule-excepted={row.exception ? row.exception.until : undefined}>
      <RuleLine rule={row.rule} />
      {row.passage && (
        <blockquote className="border-s-2 border-border ps-2 wrap-anywhere whitespace-pre-line" dir="auto" data-rule-passage="">
          {row.passage}
        </blockquote>
      )}
      {row.why && <p className="text-foreground/80 wrap-anywhere" dir="auto">{row.why}</p>}
      {row.doubt && <p className="text-foreground/70">{t(row.doubt === 'not_answered' ? 'specs.standards.panel.notAnswered' : 'specs.standards.panel.passageNotFound')}</p>}
      {row.outdated && <p className="text-foreground/70" data-rule-outdated="">{t('specs.standards.panel.rowOutdated')}</p>}
      {row.exception && <p data-rule-exception="">{t(row.exception.forProject ? 'specs.standards.panel.exceptedProject' : 'specs.standards.panel.exceptedDesign', { day: day(row.exception.until) })}</p>}
      {row.requested && <p className="text-foreground/70" data-rule-requested="">{t('specs.standards.panel.requested')}</p>}
      {(row.passage || row.threadId || mayAskHere) && (
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          {row.passage && (
            <button type="button" className={LINK} onClick={() => setLost(!onPassage(row.passage!))} aria-label={t('specs.standards.panel.showOf', { number: row.rule.number })} data-rule-show="">
              {t('specs.standards.panel.show')}
            </button>
          )}
          {row.threadId && (
            <button type="button" className={LINK} onClick={() => onThread(row.threadId!)} aria-label={t('specs.standards.panel.commentOf', { number: row.rule.number })} data-rule-comment="">
              {t('specs.standards.panel.comment')}
            </button>
          )}
          {mayAskHere && (
            <button type="button" className={LINK} onClick={() => onAsk(row.rule)} aria-label={t(row.exception ? 'specs.standards.panel.extendOf' : 'specs.standards.panel.askOf', { number: row.rule.number })} data-rule-ask="">
              {t(row.exception ? 'specs.standards.panel.extend' : 'specs.standards.panel.ask')}
            </button>
          )}
        </div>
      )}
      <p role="status" className="text-foreground/70 empty:sr-only" data-rule-lost="">{lost ? t('specs.standards.panel.passageGone') : ''}</p>
    </li>
  )
}

/** The rows by what the design does with them (unit tests render it with `react-dom/server`). */
export function StandardsPanelView(p: StandardsPanelViewProps) {
  const { t } = useTranslation()
  const groups = designGroups(p.rows)
  const list = (key: keyof DesignGroups, rows: readonly DesignStandardRow[], folded = false): ReactNode => {
    if (rows.length === 0) return null
    const items = <ul className="flex min-w-0 flex-col gap-2">{rows.map((row) => <Row key={row.rule.id} row={row} mayAsk={p.mayAsk} onAsk={p.onAsk} onPassage={p.onPassage} onThread={p.onThread} />)}</ul>
    const title = t(GROUP_KEYS[key], { count: rows.length })
    return folded ? (
      <details data-standards-group={key}>
        <summary className="cursor-pointer text-label-sm font-medium">{title}</summary>
        <div className="mt-2">{items}</div>
      </details>
    ) : (
      <section className="flex min-w-0 flex-col gap-2" data-standards-group={key}>
        <h3 className="text-label-sm font-medium">{title}</h3>
        {items}
      </section>
    )
  }
  return (
    <>
      {list('breaks', groups.breaks)}
      {list('unclear', groups.unclear)}
      {list('excepted', groups.excepted)}
      {list('unchecked', groups.unchecked, true)}
      {list('keeps', groups.keeps, true)}
      {list('notApplicable', groups.notApplicable, true)}
    </>
  )
}

export function StandardsPanel({ ctx, client }: { ctx: SpecDocumentContext; client: Pick<PlatformClient, 'call'> }) {
  const { t, i18n } = useTranslation()
  const store = designStandardsStore(client, ctx.orgId, ctx.documentId)
  const { value, error, starting, problem } = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  const [asking, setAsking] = useState<StandardRuleRef | null>(null)
  const [said, setSaid] = useState('')
  // an edit of the text sends no event of the project: read again once it had time to be stored
  useEffect(() => {
    const editor = ctx.editor
    if (!editor) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const later = () => {
      clearTimeout(timer)
      timer = setTimeout(() => void store.load(), STORED_AFTER_MS)
    }
    editor.on('update', later)
    return () => {
      clearTimeout(timer)
      editor.off('update', later)
    }
  }, [ctx.editor, store])
  useProjectEventsOf(ctx.orgId, eventsProjectOf(ctx), (event) => event.documentId === undefined || event.documentId === ctx.documentId, () => void store.load())

  const onPassage = useCallback((passage: string) => revealPassage(ctx.editor, passage), [ctx.editor])
  const onThread = useCallback((id: string) => openThread(commentStoreFor(client as PlatformClient, ctx.orgId, ctx.documentId), id), [client, ctx.documentId, ctx.orgId])

  if (value === null) return error ? <SpecsProblemNotice problem={specsProblem(error)} onRetry={() => void store.load()} /> : <SkeletonRows rows={3} label={t('specs.standards.loading')} />
  const { breaksMust, breaksShould, excepted } = value.counts
  const broken = breaksMust + breaksShould
  const running = value.state === 'running' || starting
  const checkedAt = value.checkedAt ? formatShortDateTime(value.checkedAt, i18n.language) : null
  return (
    <div className="flex min-w-0 flex-col gap-3" data-standards-panel={value.state}>
      <div className="flex min-w-0 flex-col gap-1.5">
        <p className="text-label-sm" role="status" data-standards-count={broken}>
          {running
            ? t('specs.standards.panel.running')
            : value.state === 'unchecked'
              ? t('specs.standards.panel.unchecked')
              : value.state === 'failed'
                ? t('specs.standards.panel.failed')
                : broken === 0
                  ? t(excepted > 0 ? 'specs.standards.panel.cleanWithExceptions' : 'specs.standards.panel.clean')
                  : t('specs.standards.panel.broken', { count: broken })}
        </p>
        {value.state === 'failed' && !running && <p className="text-label-sm text-foreground/70" data-standards-failure={value.reason ?? ''}>{t(failureKey(value.reason))}</p>}
        {value.state === 'outdated' && !running && <p className="text-label-sm text-foreground/70" data-standards-outdated="">{t('specs.standards.panel.outdated')}</p>}
        {checkedAt && !running && <p className="text-label-sm text-foreground/70">{t('specs.standards.panel.checkedAt', { at: checkedAt })}</p>}
        {value.mayCheck && (
          <div>
            <SecondaryButton onClick={() => void store.check()} disabled={running} aria-disabled={running} data-standards-check="">{running ? t('specs.standards.panel.checking') : t('specs.standards.panel.check')}</SecondaryButton>
          </div>
        )}
        <SpecsProblemNotice problem={problem} />
        <p className="sr-only" aria-live="polite" data-standards-said="">{said}</p>
      </div>
      <StandardsPanelView rows={value.rows} mayAsk={value.mayAsk} onAsk={setAsking} onPassage={onPassage} onThread={onThread} />
      {asking && (
        <AskExceptionDialog
          client={client}
          orgId={ctx.orgId}
          projectId={ctx.projectId}
          rules={[asking]}
          document={{ id: ctx.documentId }}
          onAsked={() => {
            setSaid(t('specs.standards.ask.sent'))
            setAsking(null)
            void store.load()
          }}
          onClose={() => setAsking(null)}
        />
      )}
    </div>
  )
}
