/**
 * RVW-2, above a document with open findings: how many there are of each kind, and **Hide**, which takes all marks out of the text
 * for reading. A press on a number shows only that kind in the text and in the list, and goes to the first passage of it; one more press shows all.
 * Without a finding there is no bar. SOU-2: a page with many flags has them folded to their chips, and a button opens them all.
 *
 * It also draws the place that a finding contradicts in the side sheet (`PassageSheet`), because it stands on every page
 * with a document.
 */
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { FINDING_KINDS, type FindingKind } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { projectKeyOfPath } from '../../shell/OrgRoute'
import { useShellSearch } from '../../shell/router'
import { KindChip } from '../components/KindChip'
import { useSheet } from '../components/sheet-address'
import { DifferenceSheets } from '../differences/DifferenceSheet'
import { showSpecSidePanel, type SpecDocumentContext } from '../editor/registries'
import { COMMENT_BUTTON } from './buttons'
import { COMMENTS_PANEL_ID, showThreadText } from './attach'
import { countFlags, FLAG_ROWS_MOST } from './flags'
import { inOrder, isOpenFinding, type KindCounts } from './kinds'
import { PASSAGE, PassageSheet } from './PassageSheet'
import type { CommentStore } from './store'
import { useDocumentComments, useFindings } from './useFindings'

/** The numbers of the kinds, each a button that is pressed while only that kind is shown. */
export function FindingChips({ counts, kind, onKind }: { counts: KindCounts; kind: FindingKind | null; onKind(kind: FindingKind | null): void }) {
  const { t } = useTranslation()
  return (
    <div role="group" aria-label={t('specs.comments.kinds.show')} className="flex flex-wrap items-center gap-1.5 pointer-coarse:gap-2">
      {FINDING_KINDS.filter((one) => counts[one] > 0).map((one) => (
        <button
          key={one}
          type="button"
          aria-pressed={one === kind}
          onClick={() => onKind(one === kind ? null : one)}
          className="inline-flex min-h-6 items-center rounded-md outline-none ring-foreground/60 hover:brightness-95 focus-visible:ring-2 focus-visible:ring-accent aria-pressed:not-focus-visible:ring-1 pointer-coarse:min-h-11 dark:hover:brightness-125"
          data-findings-kind={one}
        >
          <KindChip kind={one} count={counts[one]} />
        </button>
      ))}
    </div>
  )
}

/** Shows only the findings of `kind` (null: all) in the text and in the list, and goes to the first passage of it. */
export function showKind(ctx: Pick<SpecDocumentContext, 'editor'>, store: CommentStore, kind: FindingKind | null, positions: ReadonlyMap<string, number>): void {
  store.setView({ kind, hidden: false })
  if (kind === null) return
  const first = inOrder(store.list().filter(isOpenFinding).filter((finding) => finding.kind === kind), positions, 'text')[0]
  // one whose text is gone, or that is on the whole document, has its place in the list only
  showSpecSidePanel(COMMENTS_PANEL_ID, { isQuiet: first !== undefined && showThreadText(ctx.editor, store, first.id) })
}

export function FindingsBar({ ctx }: { ctx: SpecDocumentContext }) {
  return <Bar ctx={ctx} />
}

function Bar({ ctx }: { ctx: SpecDocumentContext }) {
  const { t } = useTranslation()
  const store = useDocumentComments(ctx)
  const { threads, counts, all, view, positions } = useFindings(store)
  const flags = countFlags(threads)
  // Back, Forward and a link to this document say how it is looked at, as its address did when it opened
  const search = useShellSearch()
  useEffect(() => store.readView(search), [store, search])
  const sheet = useSheet()
  const projectKey = projectKeyOfPath(window.location.pathname)
  return (
    <>
      {all > 0 && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5" data-findings-bar="">
          <FindingChips counts={counts} kind={view.kind} onKind={(kind) => showKind(ctx, store, kind, positions)} />
          <SecondaryButton
            className={COMMENT_BUTTON}
            onClick={() => store.setView({ hidden: !view.hidden })}
            aria-label={t(view.hidden ? 'specs.comments.kinds.unhideLabel' : 'specs.comments.kinds.hideLabel')}
            data-findings-hide={view.hidden ? 'hidden' : 'shown'}
          >
            {t(view.hidden ? 'specs.comments.kinds.unhide' : 'specs.comments.kinds.hide')}
          </SecondaryButton>
          {flags > FLAG_ROWS_MOST && !view.hidden && (
            <SecondaryButton className={COMMENT_BUTTON} aria-pressed={view.isUnfolded} onClick={() => store.setView({ isUnfolded: !view.isUnfolded })} data-flags-unfold="">
              {t(view.isUnfolded ? 'specs.comments.flags.fold' : 'specs.comments.flags.unfold', { count: flags })}
            </SecondaryButton>
          )}
        </div>
      )}
      {sheet?.kind === PASSAGE && <PassageSheet sheet={sheet} ctx={ctx} store={store} />}
      {projectKey && !ctx.shared && <DifferenceSheets sheet={sheet} projectId={ctx.projectId} projectKey={projectKey} />}
    </>
  )
}
