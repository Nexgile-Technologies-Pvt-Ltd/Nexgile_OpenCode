/**
 * SOU-3: a value, a name or a rule changed on this page, and other places of the project still have the old one (docs/specs/value-changes.md).
 *
 * - The panel has a tab of its own, the first one, for as long as something waits, and for a week after everything was written, so that it can be
 *   taken back. The bar of the page says "a value changed" while something waits.
 * - It opens by itself after this person's own change, and never takes the place of what somebody writes or decides in the panel. After typing
 *   in the text it opens only where the panel is open anyway: nothing pushes the lines aside while somebody writes. Who went on in the panel
 *   meanwhile keeps what is there, and another list that the person works with stays, with the new one above it.
 * - `?value=<id>` opens one, and `&at=<place>` goes to a place of it in the text: so the list goes along from page to page (**Look**).
 * - Who only got a link to the page, and a guest, know nothing of the project's other pages.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { focusSoon } from '@nexgile/ui/focus-soon'
import type { ValueChangePlace } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { serverNow } from '../../server-clock'
import { useFlagOffByDefault } from '../../shell/flags'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { useSession } from '../../shell/session'
import { InFrame, Said, useDocumentFrame, useFrameTabs } from '../editor/DocumentFrame'
import { useBarChip } from '../editor/document-menu'
import type { SpecDocumentContext } from '../editor/registries'
import { useSideTabMark, useSideTabThere } from '../editor/SideTabMarks'
import { projectKeyOfPage } from '../features/ChangesPanel'
import { goToPlace } from './go-to-place'
import { chipOf, isRecent, isWaiting, titleOf, valueChangeOf, valuePlaceOf, withValueChange, type ProjectAt } from './model'
import { useValueChangeList, type ValuesClient } from './use-value-changes'
import { VALUE_TITLE_ID, ValueChangePanel } from './ValueChangePanel'

export function ValueChangesHere({ ctx, client = platform }: { ctx: SpecDocumentContext; client?: ValuesClient }) {
  const org = useOptionalCurrentOrg()
  const isOn = useFlagOffByDefault('specs.full_depth', ctx.orgId) === 'on'
  const projectKey = projectKeyOfPage()
  return isOn && !ctx.shared && !ctx.guest && org && projectKey ? <OfPage key={ctx.documentId} ctx={ctx} client={client} at={{ orgSlug: org.slug, projectKey }} /> : null
}

/** Somebody writes in the panel, or goes through the suggestions there: nothing takes its place. */
function isWorkingInPanel(): boolean {
  const at = document.activeElement
  const panel = at?.closest('.frame-panel')
  return panel != null && (at!.matches('input, textarea, select, [contenteditable="true"], [contenteditable="true"] *') || panel.querySelector('[data-suggestion-accept]') !== null)
}

function OfPage({ ctx, client, at }: { ctx: SpecDocumentContext; client: ValuesClient; at: ProjectAt }) {
  const { t } = useTranslation()
  const reveal = useDocumentFrame()?.reveal
  const { shown } = useFrameTabs()
  const userId = useSession().session?.user.id ?? null
  const { list, more, reload } = useValueChangeList(client, ctx, true)
  const search = useShellSearch()
  const asked = valueChangeOf(search)
  /** The one that the person looks at stays, also when the last of its places is done. */
  const [kept, setKept] = useState<string | null>(null)
  const all = list ?? []
  const waiting = all.filter(isWaiting)
  const here = [...waiting, ...all.filter((c) => !isWaiting(c) && (c.id === kept || isRecent(c, serverNow())))]
  const chosen = asked ?? kept ?? here[0]?.id ?? null
  useSideTabThere('value', chosen !== null)

  const pick = useCallback((id: string | null) => {
    setKept(id)
    // an address that names another one would win
    if (valueChangeOf(window.location.search) !== null) navigateShell(`${window.location.pathname}${withValueChange(window.location.search, id)}${window.location.hash}`, { replace: true })
  }, [])

  // ── one that came while the page is open ────────────────────────────────────
  const known = useRef<Set<string> | null>(null)
  const [unseen, setUnseen] = useState<ReadonlySet<string>>(new Set())
  const [said, setSaid] = useState('')
  const isOpen = shown !== null
  const isTabOpen = shown === 'value'
  /** The person chose or ticked something in the list that is open. */
  const isInUse = useRef(false)
  useEffect(() => {
    if (!isTabOpen) isInUse.current = false
  }, [isTabOpen])
  /** What the person works with stays: `id` is another one that they chose. */
  const use = (id = chosen) => {
    isInUse.current = true
    if (id !== chosen) pick(id)
    else setKept(id)
  }

  const waitingIds = waiting.map(({ id }) => id).join(' ')
  useEffect(() => {
    if (list === null) return
    const before = known.current
    known.current = new Set([...(before ?? []), ...waiting.map(({ id }) => id)])
    const came = before === null ? [] : waiting.filter(({ id }) => !before.has(id))
    const [newest] = came
    if (!newest) return
    setUnseen((was) => new Set([...was, ...came.map(({ id }) => id)]))
    setSaid(`${titleOf(newest, t)}. ${t('specs.valueChange.mark', { count: newest.counts.open, number: formatNumber(newest.counts.open) })}`)
    if (newest.decidedBy?.id !== userId || isWorkingInPanel() || (isTabOpen && isInUse.current)) return
    pick(newest.id)
    // whoever typed and then went on in the panel, in its comments for example, keeps what they read there: the tab has a mark
    if (newest.how === 'typed' && (!isOpen || document.activeElement?.closest('.frame-panel'))) return
    // what had the focus in the panel goes with its tab
    if (document.activeElement?.closest('.frame-panel')) focusSoon(() => document.getElementById(VALUE_TITLE_ID))
    reveal?.('value', 'address')
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each one that came, with what the page knows at that moment
  }, [list === null, waitingIds])
  useEffect(() => {
    if (isTabOpen) setUnseen((was) => (was.size === 0 ? was : new Set()))
  }, [isTabOpen, unseen])

  // ── the address ─────────────────────────────────────────────────────────────
  useEffect(() => {
    // the panel of a comment or of a suggestion that the address names, too, comes first
    if (asked && !/[?&](?:thread|suggestion)=/.test(search)) reveal?.('value', valuePlaceOf(search) ? 'address' : 'link')
  }, [asked, reveal, search])
  const { editor, kind, orgId, projectId, documentId } = ctx
  const [missed, setMissed] = useState<string | null>(null)
  const stopGoing = useRef<(() => void) | null>(null)
  const go = useCallback((place: ValueChangePlace, isOpening = false) => {
    stopGoing.current?.()
    setMissed(null)
    // the name of a page is above its text
    if (editor && place.foundOn === 'page') stopGoing.current = goToPlace(editor, kind, place, { isOpening, onMissed: () => setMissed(place.id) })
  }, [editor, kind])
  useEffect(() => () => stopGoing.current?.(), [])
  const placeId = asked && valuePlaceOf(search)
  useEffect(() => {
    if (!asked || !placeId || !editor) return
    let isLeft = false
    // also where the panel has no room: the panel itself is not read then. A link to a place that is gone shows the page.
    client.call('specs.valueChanges.get', { params: { orgId, projectId, changeId: asked } }).then(
      ({ places }) => {
        const place = isLeft ? undefined : places.find(({ id }) => id === placeId)
        if (place?.documentId === documentId) go(place, true)
      },
      () => {},
    )
    return () => {
      isLeft = true
    }
  }, [asked, placeId, editor, client, orgId, projectId, documentId, go])

  // ── what the page says of it ────────────────────────────────────────────────
  const open = waiting.reduce((sum, { counts }) => sum + counts.open, 0)
  useSideTabMark('value', { count: open, isNew: unseen.size > 0, words: t('specs.valueChange.mark', { count: open, number: formatNumber(open) }) })
  const [first] = waiting
  // it asks for something: whoever can do nothing about it finds the tab
  const mayAct = ctx.allowed.includes('document.suggest') || ctx.allowed.includes('document.comment')
  useBarChip('value-changes', mayAct && first && {
    id: 'value-changed',
    label: chipOf(first, t),
    data: { 'data-value-chip': first.id },
    onSelect: () => {
      if (!asked && !waiting.some(({ id }) => id === kept)) setKept(first.id)
      reveal?.('value', 'person')
      focusSoon(() => document.getElementById(VALUE_TITLE_ID))
    },
  })
  return (
    <>
      <Said>{said}</Said>
      <InFrame part="value" isLazy>
        {chosen && (
          <ValueChangePanel
            key={chosen} client={client} ctx={ctx} at={at} changeId={chosen} others={here.filter(({ id }) => id !== chosen)} more={more}
            missed={missed} onPick={use} onActed={reload} onGo={go} onUse={() => use()}
          />
        )}
      </InFrame>
    </>
  )
}
