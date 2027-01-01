/**
 * CTL-7, on `/account/connected-apps`: the sources that ask for the person's own account, in every organisation where they work, each with who they are
 * there, and the button to sign in or out. Once for all workspaces of the organisation.
 *
 * The card of a chat leads here with `?source=<id>`: then only that one is shown, with its button in the focus, until they ask for all.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MySource, MySourceList } from '@nexgile/platform-client'
import { IdCard } from 'lucide-react'
import { SecondaryButton } from '../../pages/page-parts'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { SettingsGuide } from '../../settings/components/SettingsGuide'
import { ListCount, ListEmpty, ListSearch } from '../../settings/components/SettingsList'
import { usePagedList, useSaidBeside } from '../../settings/components/use-paged-list'
import { useSettled } from '../../settings/components/use-settled'
import { currentPath, navigateShell, useShellSearch } from '../../shell/router'
import { useKnownSession } from '../../shell/session'
import { spaceName } from '../../shell/spaces'
import { LongList } from './LongList'
import { placeOf, signInWithKey, type SourcesClient } from './model'
import { KeyDialog, OwnSignInButton, OwnSignInNotes, SignedInAs } from './parts'
import { useOwnSignIns } from './use-own-sign-in'

const SEARCH_MS = 250
/** With so many there is a search. */
const SEARCH_FROM = 8

export function OwnSourcesCard({ client }: { client: SourcesClient }) {
  const { t } = useTranslation()
  const id = useId()
  const only = new URLSearchParams(useShellSearch()).get('source')
  const [typed, setTyped] = useState('')
  const words = useSettled(typed.trim(), SEARCH_MS)
  const [rows, list] = usePagedList<MySource, MySourceList>(
    JSON.stringify([only, words]),
    (cursor) => client.call('me.sourceSignIns.list', { query: { ...(only ? { source: only } : words ? { q: words } : {}), ...(cursor ? { cursor } : {}) } }),
    { keyOf: (source) => source.id, quiet: true },
  )
  const total = useSaidBeside(rows)?.total ?? 0
  const signIns = useOwnSignIns(client, () => list.refresh())
  const [keyFor, setKeyFor] = useState<MySource | null>(null)

  const memberships = useKnownSession().session?.memberships
  const spaces = useMemo(() => new Map(memberships?.map((one) => [one.orgId, one])), [memberships])
  /** In which organisation, for whoever works in several. */
  const inOf = ({ org }: MySource) => (spaces.size > 1 ? spaceName(spaces.get(org.id) ?? { name: org.name, personal: false }, t) : null)
  const names = new Map<string, number>()
  for (const { name } of rows.items) names.set(name, (names.get(name) ?? 0) + 1)

  // The person came for this one: its button is the next thing that they press
  const card = useRef<HTMLDivElement>(null)
  const isThere = only !== null && rows.status === 'ready'
  useEffect(() => {
    if (isThere) card.current?.querySelector<HTMLElement>('[data-own-sign-in-button]')?.focus()
  }, [isThere])

  const signIn = (source: MySource) => (source.signIn.by === 'key' ? setKeyFor(source) : signIns.signIn(placeOf(source)))
  return (
    <div ref={card} data-own-sources={rows.status}>
      <SettingsCard
        id={`${id}-title`}
        icon={IdCard}
        title={<>{t('web.ownSignIns.title')}{total > 1 && !only && <ListCount count={total} />}</>}
        subtitle={<>{t('web.ownSignIns.intro')} <SettingsGuide guide="company-control" section="your-own-account-at-a-source" /></>}
        toolbar={
          only ? <div className="flex lg:justify-end"><SecondaryButton onClick={() => navigateShell(currentPath().split(/[?#]/)[0]!)} data-own-sources-all="">{t('web.ownSignIns.showAll')}</SecondaryButton></div>
          : typed || total >= SEARCH_FROM ? <ListSearch label={t('web.ownSignIns.search')} value={typed} onChange={setTyped} /> : undefined
        }
      >
        <LongList
          name="own-sources"
          rows={rows}
          labelledBy={`${id}-title`}
          keyOf={(source) => source.id}
          onLoad={() => void list.load()}
          onMore={() => void list.loadMore()}
          none={
            words || only
              ? <p role="status" className="text-label-sm text-secondary" data-own-sources-none="">{t(only ? 'web.ownSignIns.notThisOne' : 'web.settings.table.noMatch')}</p>
              : <div data-own-sources-none=""><ListEmpty icon={IdCard} title={t('web.ownSignIns.empty')}>{t('web.ownSignIns.emptyHint')}</ListEmpty></div>
          }
        >
          {(source) => {
            const said = signIns.of(source.id)
            const where = [names.get(source.name)! > 1 ? source.host : null, inOf(source)].filter(Boolean).join(' · ')
            return (
              <div className="grid min-w-0 grid-cols-1 items-start gap-x-4 gap-y-2 @lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_7.5rem]" data-own-source={source.id} data-state={source.mine.state}>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <h3 className="font-semibold text-foreground wrap-anywhere" dir="auto">{source.name}</h3>
                  {where && <p className="text-secondary wrap-anywhere">{where}</p>}
                  {source.mode === 'both' && source.mine.state !== 'signed_in' && <p className="text-secondary">{t('web.ownSignIns.withoutYours')}</p>}
                </div>
                <p className="min-w-0 @lg:pt-0.5"><span className="sr-only">{t('web.ownSignIns.signedInAs')} </span><SignedInAs mine={source.mine} /></p>
                <div className="flex flex-wrap gap-2 @lg:justify-end">
                  <OwnSignInButton state={source.mine.state} name={source.name} said={said} onSignIn={() => signIn(source)} onSignOut={() => signIns.signOut(placeOf(source))} />
                </div>
                {said && <div className="min-w-0 empty:hidden @lg:col-span-3"><OwnSignInNotes said={said} onStartOver={() => signIn(source)} /></div>}
              </div>
            )
          }}
        </LongList>
      </SettingsCard>
      {keyFor?.signIn.by === 'key' && (
        <KeyDialog
          name={keyFor.name}
          parts={keyFor.signIn.parts}
          onClose={() => setKeyFor(null)}
          onKey={async (key) => {
            await signInWithKey(client, placeOf(keyFor), key)
            setKeyFor(null)
            await signIns.signedIn(placeOf(keyFor))
          }}
        />
      )}
    </div>
  )
}
