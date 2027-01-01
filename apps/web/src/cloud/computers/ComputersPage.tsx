/**
 * `/o/:orgSlug/agents/computers` (CLI-7, docs/desktop/share-a-folder.md): the computers of which this person lets their own chats use folders, whether each one
 * is there, until when, and Stop for each: also from a phone, while the computer is far away. Which folders they are is on the computer only.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Laptop } from 'lucide-react'
import type { Computer } from '@nexgile/platform-client'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { LoadFailed } from '../../settings/components/LoadFailed'
import { guidePath } from '../../guides/guides'
import { ListEmpty } from '../../settings/components/SettingsList'
import { useLoaded } from '../../settings/components/use-loaded'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import type { ShellPageProps } from '../../shell/routes'
import { ShellLink } from '../../shell/ShellLink'
import { coworkPath } from '../agents/agents-model'
import { CARD } from '../looks'
import type { VisitClient } from '../published/visit'
import { computerRulePath, computersProblem, mayKey, REACH_KEYS, SYSTEM_KEYS, untilWords, usedWords } from './computers-model'

/** So often the page looks again whether the computers are there. */
const LOOK_MS = 15_000

export default function ComputersPage({ client = platform }: ShellPageProps & { client?: VisitClient }) {
  const { orgId } = useCurrentOrg()
  // Another organisation starts anew: nothing of the one before shows
  return <Computers key={orgId} client={client} />
}

function Computers({ client }: { client: VisitClient }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const org = useCurrentOrg()
  const heading = usePageHeadingFocus()
  const [stopping, setStopping] = useState<Computer | null>(null)
  const [notice, setNotice] = useState('')
  const { state, reload, refresh, isLate } = useLoaded(`computers:${org.orgId}`, () => client.call('computers.list', { params: { orgId: org.orgId } }))
  useEffect(() => {
    const look = () => { if (document.visibilityState === 'visible') refresh() }
    const timer = setInterval(look, LOOK_MS)
    document.addEventListener('visibilitychange', look)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', look)
    }
  }, [refresh])
  const list = state.status === 'ready' ? state.data : null
  const toRules = list?.mayChangeRules ? <>{' '}<ShellLink href={computerRulePath(org.slug)} className="text-accent underline underline-offset-4 max-sm:flex max-sm:min-h-11 max-sm:items-center" data-computer-rule-link="">{t('cloud.computers.toRule')}</ShellLink></> : null
  return (
    <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-4 px-4 pt-4 pb-8 font-sans text-foreground sm:px-8 sm:pt-6" data-own-computers={list?.computers.length ?? ''}>
      <ShellLink href={coworkPath(org.slug)} className={`${PROJECT_BACK} self-start max-sm:min-h-11`}><ArrowLeft aria-hidden="true" className="size-4" />{t('web.titles.cowork')}</ShellLink>
      <div className="flex min-w-0 flex-col gap-1">
        <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('web.titles.ownComputers')}</h1>
        <p className={PAGE_DESCRIPTION}>
          {t('cloud.computers.lead')}{' '}
          <a href={guidePath('own-computers')} target="_blank" rel="noreferrer noopener" className="font-medium text-accent underline underline-offset-4 max-sm:flex max-sm:min-h-11 max-sm:items-center" data-computers-guide="">{t('cloud.computers.guide')}</a>
        </p>
      </div>
      <div role="status" className="empty:hidden">{notice && <Notice tone="info">{notice}</Notice>}</div>
      {isLate && <Notice tone="info">{t('cloud.computers.late')}</Notice>}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} />}
      {state.status === 'loading' && <p role="status" className="text-label-sm text-secondary">{t('web.titles.loading')}</p>}
      {list?.reach === 'off' && <Notice tone="info">{t('cloud.computers.off')}{toRules}</Notice>}
      {list && list.reach !== 'off' && list.computers.length === 0 && <ListEmpty icon={Laptop} title={t('cloud.computers.empty')}>{t('cloud.computers.emptyHint')}</ListEmpty>}
      {list && list.computers.length > 0 && (
        <ul className="flex min-w-0 flex-col gap-3">
          {list.computers.map((one) => (
            <li key={one.id} className={`${CARD} flex min-w-0 flex-col gap-3 p-4`} data-own-computer={one.id} data-there={one.isThere ? '' : undefined}>
              <div className="flex min-w-0 flex-wrap items-start gap-3">
                <Laptop aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-secondary" />
                <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
                  <h2 className="text-label font-medium wrap-anywhere">{one.name}</h2>
                  <span className="text-label-sm text-secondary" data-computer-state="">{t(one.isThere ? 'cloud.computers.there' : 'cloud.computers.away', { system: t(SYSTEM_KEYS[one.system]) })}</span>
                </div>
                <SecondaryButton className="max-sm:min-h-11 max-sm:w-full" aria-label={t('cloud.computers.stop.of', { name: one.name })} onClick={() => { setNotice(''); setStopping(one) }} data-stop-computer={one.id}>
                  {t('cloud.computers.stop.button')}
                </SecondaryButton>
              </div>
              <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-label-sm">
                <dt className="text-secondary">{t('cloud.computers.row.may')}</dt>
                <dd className="wrap-anywhere">{t(mayKey(one, list.reach))}</dd>
                <dt className="text-secondary">{t('cloud.computers.row.until')}</dt>
                <dd className="wrap-anywhere"><time dateTime={one.until}>{untilWords(one.until, locale, t)}</time></dd>
              </dl>
              <p className="text-label-sm text-secondary wrap-anywhere">{usedWords(one, locale, t)} {t('cloud.computers.onlyYours')}</p>
            </li>
          ))}
        </ul>
      )}
      {list && list.reach !== 'off' && list.computers.length > 0 && (
        <p className="text-label-sm text-secondary">{t('cloud.computers.most', { most: t(REACH_KEYS[list.reach]) })}{toRules}</p>
      )}
      {stopping && (
        <ConfirmDialog
          name="stop-computer" danger title={t('cloud.computers.stop.title', { name: stopping.name })} description={<p>{t('cloud.computers.stop.text')}</p>}
          confirmLabel={t('cloud.computers.stop.button')} busyLabel={t('cloud.computers.stop.busy')} onClose={() => setStopping(null)} describe={computersProblem}
          onConfirm={async () => {
            await client.call('computers.stop', { params: { orgId: org.orgId, computerId: stopping.id } })
            setStopping(null)
            setNotice(t('cloud.computers.stop.done', { name: stopping.name }))
            refresh()
          }}
        />
      )}
    </div>
  )
}
