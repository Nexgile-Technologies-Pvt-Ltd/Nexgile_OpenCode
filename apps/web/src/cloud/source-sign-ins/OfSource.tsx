/**
 * CTL-7, on the page of a source: **Whose sign-in** the agent uses there (docs/cloud/personal-sign-ins.md). Everybody who works in the workspace sees what holds
 * and signs in themselves; an Owner or Admin chooses, sees how many people are signed in and who, and ends one sign-in or all.
 *
 * Nothing is shown for a source that has no sign-in for people, nor to somebody who can do nothing about the one sign-in for all.
 */
import { useEffect, useState, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import type { PersonSource, PersonSourceMode, WorkspacePersonSource } from '@nexgile/platform-client'
import { Info_Section } from '@/components/info'
import type { HostSourceSignIns } from '@/host/types'
import { formatDate, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { LoadFailed } from '../../settings/components/LoadFailed'
import { useLoaded } from '../../settings/components/use-loaded'
import type { WorkspacePlace } from './CardSignIn'
import { ChooseDialog } from './ChooseDialog'
import { placeOf, signInWithKey } from './model'
import { KeyDialog, OwnSignInButton, OwnSignInNotes, SignedInAs, THUMB } from './parts'
import { PeopleDialog } from './PeopleDialog'
import { useOwnSignIns } from './use-own-sign-in'

const WHOSE: Record<PersonSourceMode, string> = { all: 'web.ownSignIns.page.all', own: 'web.ownSignIns.page.own', both: 'web.ownSignIns.page.both' }

/** A source that was made just now: its workspace tells the platform of it within a moment. */
const LOOK_AGAIN_MS = [1_500, 4_000, 10_000]

export function OfSource({ place: { client, orgId, workspaceId }, slug, name, onChanged, onWhose }: ComponentProps<HostSourceSignIns['OfSource']> & { place: WorkspacePlace }) {
  const { t } = useTranslation()
  const params = { orgId, workspaceId, slug }
  const { state, reload, refresh, set } = useLoaded(`${workspaceId}/${slug}`, async () => (await client.call('personSources.ofWorkspace', { params })).source)
  const found = state.status === 'ready' ? state.data : null
  const signIns = useOwnSignIns(client, (_id, isHere) => {
    refresh()
    if (isHere) onChanged()
  })
  const [open, setOpen] = useState<'choose' | 'people' | 'key' | null>(null)
  const [looks, setLooks] = useState(0)
  const isUnknown = state.status === 'ready' && !state.data
  useEffect(() => {
    if (!isUnknown || looks >= LOOK_AGAIN_MS.length) return
    const timer = setTimeout(() => { setLooks(looks + 1); refresh() }, LOOK_AGAIN_MS[looks])
    return () => clearTimeout(timer)
  }, [isUnknown, looks, refresh])

  const mode = found?.mode ?? null
  useEffect(() => {
    onWhose(mode)
    return () => onWhose(null)
  }, [mode, onWhose])

  if (state.status === 'error') return <LoadFailed error={state.error} onRetry={reload} name="source-sign-ins" />
  if (!found || (found.mode === 'all' && !found.canChoose)) return null
  const { mine, source } = found
  const said = mine && signIns.of(mine.id)
  const signIn = () => {
    if (!mine) return
    if (mine.signIn.by === 'key') setOpen('key')
    else signIns.signIn(placeOf(mine))
  }
  const took = (next: WorkspacePersonSource) => {
    set(next)
    setOpen(null)
    onChanged()
  }

  return (
    <Info_Section
      title={t('web.ownSignIns.page.title')}
      description={t(WHOSE[found.mode])}
      actions={found.canChoose ? <SecondaryButton className={`!px-3 !py-1 !text-label-sm ${THUMB}`} onClick={() => setOpen('choose')} data-source-choose="">{t('web.ownSignIns.page.change')}</SecondaryButton> : undefined}
    >
      <div className="flex flex-col divide-y divide-border text-label-sm" data-whose-sign-in={found.mode}>
        {found.mode === 'all' && <p className="px-3.5 py-3 text-secondary">{t('web.ownSignIns.page.allHint')}</p>}
        {mine && (
          <div className="flex min-w-0 flex-col gap-2 px-3.5 py-3">
            <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
              <div className="min-w-0 flex-1 basis-48">
                <p className="font-medium">{t('web.ownSignIns.page.you')}</p>
                <p><SignedInAs mine={mine.mine} /></p>
              </div>
              <OwnSignInButton state={mine.mine.state} name={name} said={said} onSignIn={signIn} onSignOut={() => signIns.signOut(placeOf(mine))} />
            </div>
            <OwnSignInNotes said={said} onStartOver={signIn} />
          </div>
        )}
        {source && <Everybody source={source} onShow={() => setOpen('people')} />}
      </div>
      {open === 'key' && mine?.signIn.by === 'key' && (
        <KeyDialog
          name={name}
          parts={mine.signIn.parts}
          onClose={() => setOpen(null)}
          onKey={async (key) => {
            await signInWithKey(client, placeOf(mine), key)
            setOpen(null)
            await signIns.signedIn(placeOf(mine))
          }}
        />
      )}
      {open === 'choose' && <ChooseDialog client={client} params={params} name={name} now={found} onClose={() => setOpen(null)} onChosen={took} />}
      {open === 'people' && source && <PeopleDialog client={client} orgId={orgId} source={source} onEnded={() => { refresh(); onChanged() }} onClose={() => setOpen(null)} />}
    </Info_Section>
  )
}

/** For the administrators: how many people are signed in, and what else was chosen. */
function Everybody({ source, onShow }: { source: PersonSource; onShow(): void }) {
  const { t } = useTranslation()
  const { signedIn, ended } = source.people
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 px-3.5 py-3">
      <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
        <p className="font-medium" data-signed-in-people={signedIn} data-ended-people={ended}>
          {t('web.ownSignIns.page.people', { count: signedIn, shown: formatNumber(signedIn) })}
          {ended > 0 && ` ${t('web.ownSignIns.page.peopleEnded', { count: ended, shown: formatNumber(ended) })}`}
        </p>
        <p className="text-secondary">{t(source.unattended ? 'web.ownSignIns.page.unattendedOn' : 'web.ownSignIns.page.unattendedOff')}</p>
        <p className="text-secondary wrap-anywhere">
          {source.by ? t('web.ownSignIns.page.chosenBy', { name: source.by.name, date: formatDate(source.at) }) : t('web.ownSignIns.page.chosen', { date: formatDate(source.at) })}
          {` ${t('web.ownSignIns.page.workspaces', { count: source.workspaces, shown: formatNumber(source.workspaces) })}`}
        </p>
      </div>
      {signedIn + ended > 0 && <SecondaryButton className={`!px-3 !py-1 !text-label-sm ${THUMB}`} onClick={onShow} data-show-people="">{t('web.ownSignIns.page.show')}</SecondaryButton>}
    </div>
  )
}
