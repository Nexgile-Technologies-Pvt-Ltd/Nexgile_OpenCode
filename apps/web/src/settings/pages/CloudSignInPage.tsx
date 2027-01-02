/**
 * `/o/<slug>/settings/cloud-sign-in` (MCH-13, docs/cloud/cloud-sign-in.md): commands of a workspace sign in to the organisation's own cloud account with a token
 * that lasts minutes, so that nobody saves a key. For whom, what to enter in the cloud, and whether it takes the token. Whoever sees which secrets there are
 * (`secret.org.read`) reads it, and whoever manages them (`secret.org.manage`) changes it.
 */
import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { memberAllows, type Cloud, type CloudSignIn, type CloudSignInList } from '@nexgile/platform-client'
import { guidePath } from '../../guides/guides'
import { Notice } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { LoadFailed } from '../components/LoadFailed'
import { SettingsLoading } from '../components/SettingsLoading'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { useLoaded } from '../components/use-loaded'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { isChangedMeanwhile, signInProblem } from './cloud-sign-in/problems'
import { SignInDialog } from './cloud-sign-in/SignInDialog'
import { SignInsCard } from './cloud-sign-in/SignInsCard'
import { StepsCard } from './cloud-sign-in/StepsCard'

/** What somebody else changed, and when a sign-in was used, show without a reload. */
const REFRESH_MS = 60_000
const LINK = 'font-medium text-accent underline underline-offset-4'

export default function CloudSignInPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { state, reload, refresh, set } = useLoaded<CloudSignInList>(`cloud-sign-ins:${org.orgId}`, () => platform.call('cloudSignIns.list', { params: { orgId: org.orgId } }))
  usePeriodicRefresh(refresh, REFRESH_MS)
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.settings.cloudSignIn.title')}>{t('web.settings.cloudSignIn.description')}</SettingsPageHeading>
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} name="cloud-sign-ins" />}
      {state.status === 'ready' && <Cards key={org.orgId} orgId={org.orgId} list={state.data} onList={set} onRefresh={refresh} />}
    </SettingsColumn>
  )
}

type Open = { kind: 'add' } | { kind: 'change' | 'delete'; id: string }

function Cards({ orgId, list, onList, onRefresh }: { orgId: string; list: CloudSignInList; onList(list: CloudSignInList): void; onRefresh(): void }) {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const mayChange = memberAllows(org, 'secret.org.manage')
  const latest = useRef(list)
  latest.current = list
  const [cloud, setCloud] = useState<Cloud>(() => list.items[0]?.settings.cloud ?? 'aws')
  const [picked, setPicked] = useState<string | null>(null)
  const [open, setOpen] = useState<Open | null>(null)
  const [said, setSaid] = useState('')
  const steps = useRef<HTMLDivElement>(null)
  const ofCloud = list.items.filter((one) => one.settings.cloud === cloud)
  const shown = ofCloud.find((one) => one.id === picked) ?? ofCloud[0] ?? null
  const opened = open && open.kind !== 'add' ? list.items.find((one) => one.id === open.id) : undefined
  const isFull = list.items.length >= list.limit

  const show = (one: CloudSignIn) => {
    setCloud(one.settings.cloud)
    setPicked(one.id)
  }
  const start = (next: Open) => {
    setSaid('')
    setOpen(next)
  }
  const saved = useCallback((one: CloudSignIn, words: string) => {
    const { items, organization, ...rest } = latest.current
    // the first one fixes the name of the organisation in every token
    onList({ ...rest, organization: { ...organization, isFixed: true }, items: [...items.filter(({ id }) => id !== one.id), one].sort((a, b) => a.name.localeCompare(b.name, i18n.language || 'en')) })
    setCloud(one.settings.cloud)
    setPicked(one.id)
    setOpen(null)
    setSaid(words)
  }, [onList, i18n.language])

  return (
    <>
      <span role="status" data-press-result="" className={said ? 'rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm' : 'sr-only'} data-sign-ins-said="">{said}</span>
      {!list.isPublic && <Notice tone="info"><span data-not-public="">{t('web.settings.cloudSignIn.notPublic', { address: list.issuer })}</span></Notice>}
      {list.items.length > 0 && (
        <SignInsCard
          list={list} shownId={shown?.id ?? null} isFull={isFull} mayChange={mayChange} onAdd={() => start({ kind: 'add' })} onChange={(id) => start({ kind: 'change', id })} onDelete={(id) => start({ kind: 'delete', id })}
          onShow={(id) => {
            const one = list.items.find((other) => other.id === id)
            if (!one) return
            show(one)
            steps.current?.scrollIntoView({ block: 'nearest' })
            steps.current?.focus({ preventScroll: true })
          }}
        />
      )}
      <div ref={steps} tabIndex={-1} className="min-w-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-accent" data-cloud-steps="">
        <StepsCard orgId={orgId} list={list} cloud={cloud} one={shown} isFull={isFull} mayChange={mayChange} onCloud={setCloud} onPick={setPicked} onAdd={() => start({ kind: 'add' })} onChange={(id) => start({ kind: 'change', id })} />
      </div>
      <div className="flex min-w-0 flex-col gap-1.5 text-label-sm text-secondary">
        <p data-org-name={list.organization.name}>{t(list.organization.isFixed ? 'web.settings.cloudSignIn.nameFixed' : 'web.settings.cloudSignIn.nameNotFixed', { name: list.organization.name })}</p>
        <p>{t('web.settings.cloudSignIn.network')}</p>
        <p data-not-tried="">{t('web.settings.cloudSignIn.notTried')}</p>
        <p><a href={guidePath('cloud-sign-in')} target="_blank" rel="noreferrer noopener" className={LINK} data-sign-ins-guide="">{t('web.settings.cloudSignIn.guide')}</a></p>
      </div>

      {(open?.kind === 'add' || (open?.kind === 'change' && opened)) && (
        <SignInDialog
          key={open.kind === 'add' ? 'add' : open.id} orgId={orgId} list={list} one={opened ?? null} cloud={cloud} onStale={onRefresh} onClose={() => setOpen(null)}
          onSaved={(one) => saved(one, t(opened ? 'web.settings.cloudSignIn.said.changed' : 'web.settings.cloudSignIn.said.added', { name: one.name }))}
        />
      )}
      {open?.kind === 'delete' && opened && (
        <ConfirmDialog
          name="cloud-sign-in-delete"
          danger
          title={t('web.settings.cloudSignIn.deleteTitle', { name: opened.name })}
          description={<p>{t('web.settings.cloudSignIn.deleteText')}</p>}
          confirmLabel={t('web.settings.cloudSignIn.delete')}
          busyLabel={t('web.settings.cloudSignIn.deleting')}
          describe={(error) => {
            if (isChangedMeanwhile(error)) onRefresh()
            return signInProblem(error)
          }}
          onClose={() => setOpen(null)}
          onConfirm={async () => {
            await platform.call('cloudSignIns.delete', { params: { orgId, signInId: opened.id }, query: { expectedVersion: opened.version } })
            onList({ ...latest.current, items: latest.current.items.filter(({ id }) => id !== opened.id) })
            setOpen(null)
            setSaid(t('web.settings.cloudSignIn.said.deleted', { name: opened.name }))
            steps.current?.focus({ preventScroll: true })
          }}
        />
      )}
    </>
  )
}
