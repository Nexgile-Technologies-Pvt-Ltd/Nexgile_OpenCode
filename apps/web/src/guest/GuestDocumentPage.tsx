/**
 * A document as a guest reads it, `/shared/:orgSlug/:documentId` (SGN-2.2): its title, which organisation shared it,
 * what the guest may do and until when, their approval (`GuestSigning`), and the document in SPC-03's editor with its
 * comments. `guest` on the editor keeps to what a guest's routes answer: the Comments tab, no versions, downloads,
 * checks or suggestions, and links into the organisation's pages are plain text.
 *
 * The page reads the document again every minute, on window focus, and at once when the live connection says that the
 * rights changed: an access that ended closes the document within seconds, in place, with a sentence that says so.
 *
 * Who was given a part of a project moves in it as a member does: the features above the document, the documents of the same spec beside
 * it, what stands under a feature, and the links in the text that lead to another document of theirs (`GuestDocumentDetail.around`, `links`).
 *
 * KNW-5: the clickable designs and slides of the document stand above it, and open in its place (`?drawing=<id>`).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { GuestDocumentDetail, GuestPlace, SpecMapWordsOfDocument } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { Notice, SecondaryButton } from '../pages/page-parts'
import { nameProps, shortName } from '../shell/display'
import { usePageHeadingFocus } from '../shell/page-heading'
import { platform } from '../shell/platform'
import { useSession } from '../shell/session'
import { useShellTitle } from '../shell/titles'
import { OnlyRead } from '../specs/components/only-read'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../specs/components/parts'
import { DrawingsOfSharedDocument, SharedDrawing, useDrawingOfAddress } from '../specs/drawings/DrawingsOfDocument'
import { SpecDocumentEditor } from '../specs/editor/SpecDocumentEditor'
import type { SpecsClient } from '../specs/hooks/useSpecsProject'
import { sharedFileName } from '../specs/shares/model'
import { specsProblem } from '../specs/specs-errors'
import { NO_MAP_WORDS, type ProjectMapWords } from '../specs/terms/map-words'
import { InvitationMessage } from './GuestInvitePage'
import { DocumentSignatures } from '../specs/signatures/DocumentSignatures'
import { GuestSigning } from './GuestSigning'
import { GUEST_MAY_KEYS, lastDay, mayDo } from './model'
import type { GuestOrg } from './orgs'
import { guestDocumentPath, guestHomePath } from './paths'
import { GUEST_RECHECK_MS } from './recheck'
import { setGuestWelcome, useGuestWelcome } from './welcome'
// the panels a guest has (registered with `guest: true`)
import '../specs/comments'
import '../specs/depth'
import '../specs/summaries/shared-look'

/** A burst of changed rights is one read. */
const SETTLE_MS = 300

type Loaded = { status: 'loading' } | { status: 'ready'; value: GuestDocumentDetail } | { status: 'gone'; title: string | null } | { status: 'error'; error: unknown }

export function GuestDocumentPage({ org, documentId, client = platform }: { org: GuestOrg; documentId: string; client?: SpecsClient }) {
  const { t, i18n } = useTranslation()
  const { session } = useSession()
  const heading = usePageHeadingFocus()
  const welcome = useGuestWelcome(org.orgId)
  const [doc, setDoc] = useState<Loaded>({ status: 'loading' })
  const round = useRef(0)
  const shown = useRef<Loaded['status']>('loading')
  shown.current = doc.status

  const load = useCallback(
    async (again: boolean) => {
      const mine = ++round.current
      if (!again) setDoc({ status: 'loading' })
      try {
        const value = await client.call('guest.documents.get', { params: { orgId: org.orgId, documentId } })
        if (mine === round.current) setDoc({ status: 'ready', value })
      } catch (error) {
        if (mine !== round.current) return
        if (specsProblem(error).gone) setDoc(before => ({ status: 'gone', title: before.status === 'ready' ? before.value.title : before.status === 'gone' ? before.title : null }))
        // a quiet read that fails otherwise keeps what is shown
        else if (!again) setDoc({ status: 'error', error })
      }
    },
    [client, documentId, org.orgId],
  )
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null)
  const reload = useCallback(() => {
    if (settle.current) clearTimeout(settle.current)
    settle.current = setTimeout(() => void load(true), SETTLE_MS)
  }, [load])

  useEffect(() => {
    void load(false)
    const again = () => {
      if (shown.current === 'ready' || shown.current === 'gone') void load(true)
    }
    const timer = setInterval(again, GUEST_RECHECK_MS)
    window.addEventListener('focus', again)
    return () => {
      clearInterval(timer)
      if (settle.current) clearTimeout(settle.current)
      window.removeEventListener('focus', again)
    }
  }, [load])

  const ready = doc.status === 'ready' ? doc.value : null
  const links = useMemo(() => new Map((ready?.links ?? []).map(link => [link.href, link.documentId])), [ready?.links])
  // USE-5: the same words keep their object while the document is read again, so that an open card stays
  const said = ready?.mapWords ? JSON.stringify(ready.mapWords) : null
  const mapWords = useMemo((): ProjectMapWords => (said === null ? NO_MAP_WORDS : { ...(JSON.parse(said) as SpecMapWordsOfDocument), opens: false }), [said])
  const guestPathOf = useCallback(
    (href: string) => {
      const target = links.get(href)
      return target ? `${guestDocumentPath(org.slug, target)}${href.includes('#') ? href.slice(href.indexOf('#')) : ''}` : null
    },
    [links, org.slug],
  )
  const drawing = useDrawingOfAddress()
  const title = ready ? ready.title : doc.status === 'gone' ? doc.title : null
  useShellTitle(title !== null ? 'web.guest.document.pageTitle' : null, title !== null ? { title: shortName(title, 80) } : undefined)
  if (drawing !== null && ready) return <SharedDrawing client={client} orgId={org.orgId} orgSlug={org.slug} drawingId={drawing} path={guestDocumentPath(org.slug, ready.documentId)} />
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-6 font-sans text-foreground sm:py-8" data-guest-document={documentId}>
      <nav aria-label={t('web.guest.document.above')} className="text-label-sm">
        <ol className="flex flex-wrap gap-x-1.5 gap-y-2">
          <li>
            <ShellLink href={guestHomePath(org.slug)} className="underline-offset-2 wrap-anywhere hover:underline" data-guest-home-link="">
              {t('web.guest.home.link', { org: org.name })}
            </ShellLink>
          </li>
          {ready?.around.above.map(place => (
            <li key={place.documentId} className="flex min-w-0 gap-x-1.5" data-guest-above={place.documentId}>
              <span aria-hidden="true" className="text-foreground/70">/</span>
              <ShellLink href={guestDocumentPath(org.slug, place.documentId)} className="min-w-0 underline-offset-2 wrap-anywhere hover:underline"><span {...nameProps(place.title, 80)} /></ShellLink>
            </li>
          ))}
        </ol>
      </nav>
      <h1 ref={heading} tabIndex={-1} className="break-words text-title font-semibold outline-none">
        {title !== null ? <span {...nameProps(title, 200)} /> : doc.status === 'loading' ? t('web.guest.document.loading') : t('web.guest.document.title')}
      </h1>
      {doc.status === 'loading' && <SkeletonRows rows={8} label={t('web.guest.document.loading')} />}
      {doc.status === 'error' && <SpecsProblemNotice problem={specsProblem(doc.error)} onRetry={() => void load(false)} />}
      {/* the same words whether it was never theirs, is no longer, or does not exist */}
      {doc.status === 'gone' && (
        <div data-guest-gone="">
          <Notice tone="info">{t('web.guest.document.gone')}</Notice>
        </div>
      )}
      {ready && session && (
        <div className="flex flex-col gap-4">
          <p className="text-label-sm text-foreground/80" data-guest-access={ready.role}>
            {ready.specTitle && <><span className="font-medium" {...nameProps(ready.specTitle, 80)} />{'. '}</>}
            {/* a contract is known by its file; of a text the file says nothing that its title does not */}
            {ready.kind === 'contract' && <><span className="font-mono">{sharedFileName(ready)}</span>{'. '}</>}
            {t(GUEST_MAY_KEYS[mayDo(ready)])} {t('web.guest.until', { date: lastDay(ready.endsOn, i18n.language || 'en') })}
          </p>
          <Beside ready={ready} org={org} />
          {!ready.written && <div data-guest-not-finished=""><Notice tone="info">{t('web.guest.document.notFinished')}</Notice></div>}
          {welcome?.message && (
            <div className="flex flex-col items-start gap-2 rounded-lg border border-border p-4" data-guest-welcome="">
              <InvitationMessage from={welcome.inviterName} message={welcome.message} />
              <SecondaryButton className="h-8 px-3 text-label-sm" onClick={() => setGuestWelcome(null)}>{t('common.close')}</SecondaryButton>
            </div>
          )}
          <DrawingsOfSharedDocument client={client} orgId={org.orgId} documentId={ready.documentId} path={guestDocumentPath(org.slug, ready.documentId)} />
          <SwitchedOff on={ready.switchedOffOn} />
          <GuestSigning orgId={org.orgId} orgSlug={org.slug} doc={ready} client={client} onChanged={value => { round.current += 1; setDoc({ status: 'ready', value }) }} onReload={() => load(true)} />
          <OnlyRead.Provider value={ready.switchedOffOn !== undefined}>
            <SpecDocumentEditor
              key={ready.documentId}
              orgId={org.orgId}
              projectId={ready.projectId}
              allowed={ready.allowed}
              specId={ready.specId}
              document={{ id: ready.documentId, kind: ready.kind, lock: ready.lock, title: ready.title, fileName: sharedFileName(ready), ...(ready.name ? { name: ready.name } : {}) }}
              {...(ready.specTitle ? { specTitle: ready.specTitle } : {})}
              approvedAt={null}
              user={{ id: session.user.id, name: session.user.displayName ?? session.user.email ?? '' }}
              onRightsChanged={reload}
              shared
              guest
              onePage={ready.onePage === true}
              mapWords={mapWords}
              guestPathOf={guestPathOf}
            />
          </OnlyRead.Provider>
          <Below ready={ready} org={org} />
          <DocumentSignatures key={`signatures-${ready.documentId}`} client={client} orgId={org.orgId} documentId={ready.documentId} refreshKey={`${ready.signing?.revision}:${ready.signing?.approvals.length}`} />
        </div>
      )}
    </div>
  )
}

/**
 * RPL-9: why nothing is asked of them here any more. It stands where the approval did: on an open page that goes away, with the button or the
 * dialog that they may be at, and then the focus comes here.
 */
function SwitchedOff({ on }: { on: string | undefined }) {
  const { t, i18n } = useTranslation()
  const note = useRef<HTMLDivElement>(null)
  const before = useRef(on)
  useEffect(() => {
    if (on !== undefined && before.current === undefined && isFocusLost()) note.current?.focus()
    before.current = on
  }, [on])
  if (on === undefined) return null
  return (
    <div ref={note} tabIndex={-1} className="outline-none" data-guest-switched-off={on}>
      <Notice tone="info">{t('web.guest.document.switchedOff', { date: lastDay(on, i18n.language || 'en') })}</Notice>
    </div>
  )
}

/** The other documents of the same spec; nothing where this one is all that they have of it. */
function Beside({ ready, org }: { ready: GuestDocumentDetail; org: Pick<GuestOrg, 'slug'> }) {
  const { t } = useTranslation()
  if (ready.around.beside.length < 2) return null
  return (
    <nav aria-label={t('web.guest.document.beside', { title: ready.specTitle ?? ready.title })} data-guest-beside="">
      <ul className="flex flex-wrap gap-x-1 border-b border-border">
        {ready.around.beside.map(place => {
          const isHere = place.documentId === ready.documentId
          return (
            <li key={place.documentId} className="min-w-0">
              <ShellLink
                href={guestDocumentPath(org.slug, place.documentId)}
                aria-current={isHere ? 'page' : undefined}
                className={`-mb-px flex min-h-9 items-center rounded-b-none border-b-2 px-3 text-label-sm wrap-anywhere ${isHere ? 'border-accent font-medium' : 'border-transparent text-foreground/70 hover:border-border hover:text-foreground'}`}
              >
                <span {...nameProps(place.title, 80)} />
              </ShellLink>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/** What stands under a feature: the features right under it and the specs that change it, of which the first document opens. */
function Below({ ready, org }: { ready: GuestDocumentDetail; org: Pick<GuestOrg, 'slug'> }) {
  const { t } = useTranslation()
  if (ready.around.below.length === 0) return null
  const name = (place: GuestPlace) => nameProps(place.specTitle ?? place.title, 200)
  return (
    <section aria-labelledby="guest-below" className="flex flex-col gap-2" data-guest-below="">
      <h2 id="guest-below" className="text-label-lg font-semibold wrap-anywhere">{t('web.guest.document.below', { title: shortName(ready.title, 80) })}</h2>
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
        {ready.around.below.map(place => (
          <li key={place.documentId} className="flex min-w-0 flex-wrap items-baseline gap-x-2 px-3 py-2">
            <ShellLink href={guestDocumentPath(org.slug, place.documentId)} className="inline-flex min-h-6 min-w-0 items-center text-label underline underline-offset-2 wrap-anywhere"><span {...name(place)} /></ShellLink>
            {!place.written && <span className="text-label-sm text-foreground/70">{t('web.guest.home.notFinished')}</span>}
          </li>
        ))}
      </ul>
    </section>
  )
}
