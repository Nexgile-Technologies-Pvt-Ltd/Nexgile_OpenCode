/**
 * The first page of an organisation, `/o/:orgSlug/home` (docs/cloud/home.md): what waits for the person, the box to start
 * something, and what is going on. Everybody has one page, and its order follows what there is: things that wait come before
 * the box; somebody's first day shows what the products are for; whoever may set the organisation up sees what is left.
 *
 * Somebody who was invited finds what the invitation named at the top in their first week (`WelcomeCard.tsx`).
 *
 * In a personal space it says when the person's company is here (`pages/first-run/CompanyCard.tsx`).
 *
 * The order does not change below a person's hands: while there is something in the box, the parts stay where they are.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarDays } from 'lucide-react'
import { isViewOnly, memberAllows, type MemberStanding, type OrgHome, type OrgSetup } from '@nexgile/platform-client'
import { canCreateWorkspace, canInstallApp } from '../cloud/agents/agents-model'
import type { ChatRepository } from '../cloud/agents/repository-search'
import { useChatFiles } from '../cloud/agents/use-chat-files'
import { formatDate } from '../format'
import { usePeriodicRefresh } from '../settings/components/use-periodic-refresh'
import { ErrorScreen } from '../shell/ErrorScreen'
import { useProductFlags } from '../shell/flags'
import { LoadingRows } from '../shell/LoadingState'
import { useCurrentOrg } from '../shell/OrgRoute'
import { usePageHeadingFocus } from '../shell/page-heading'
import { platform } from '../shell/platform'
import { sessionStore, useKnownSession } from '../shell/session'
import { useNow } from '../shell/use-now'
import { forgetDraft, type HomeDraft } from './draft'
import { greetingFor } from './greeting'
import { HOME_REFRESH_MS, HomeStore } from './home-store'
import { ProductCards } from './ProductCards'
import { productsFor } from './products'
import { isSetupHidden, setSetupHidden } from './setup-hidden'
import { setupSteps } from './setup-steps'
import { SetupList } from './SetupList'
import { StartBox } from './StartBox'
import { isAboutCode, isAboutNumbers, suggestProduct } from './suggest-product'
import { AskForEditor } from '../pages/AskForEditor'
import { CompanyCard } from '../pages/first-run/CompanyCard'
import { WaitingCards } from './WaitingCards'
import { invitedLine, WelcomeCard, welcomePath } from './WelcomeCard'
import { AgentsAtWork, Facts, Recent, Today } from './WorkParts'
import './home.css'

/** One organisation's store at a time: going back to the page shows what was there at once, and reads it again. */
let kept: { key: string; store: HomeStore } | null = null
sessionStore.subscribe(() => {
  if (sessionStore.snapshot().state !== 'signed-out') return
  kept = null
  forgetDraft()
})
function storeFor(key: string, make: () => HomeStore): HomeStore {
  if (kept?.key !== key) kept = { key, store: make() }
  return kept.store
}

export interface HomeViewProps {
  person: { id: string; displayName: string | null; workArea?: Parameters<typeof productsFor>[0] }
  org: { orgId: string; slug: string; name: string; personal: boolean } & MemberStanding
  /** `ai`: the organisation uses AI (Settings > AI). */
  products: { specs: boolean; studio: boolean; ai: boolean }
  home: OrgHome
  setup: OrgSetup | null
  now: number
}

type Order = 'waiting' | 'first' | 'quiet'

/** What comes first: things that wait, what the products are for on somebody's first day, or the box alone. */
export function orderOf(home: Pick<OrgHome, 'waiting' | 'running' | 'recent'>): Order {
  if (home.waiting.length > 0) return 'waiting'
  return home.running.length === 0 && home.recent.length === 0 ? 'first' : 'quiet'
}

export function HomeView({ person, org, products: on, home, setup, now }: HomeViewProps) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const [text, setText] = useState('')
  const files = useChatFiles()
  const [repository, setRepository] = useState<ChatRepository | null>(null)
  const [hidden, setHidden] = useState(() => isSetupHidden(org.orgId, person.id))
  const mayStart = canCreateWorkspace(org)
  const products = productsFor(person.workArea, on)
  const hasCode = home.facts.repositories > 0
  const mayConnect = canInstallApp(org)
  const draft: HomeDraft = { text, files: files.files, repository, isWhereAsked: !repository && hasCode && isAboutCode(text) }
  const isEmpty = text.trim() === '' && files.files.length === 0 && !repository
  const fits = suggestProduct(text, products, { files: files.files.length > 0, repository: repository !== null })
  // a number of the organisation is counted in its sources, and no product is started for it
  const isAsk = home.asks === true && fits === 'agents' && files.files.length === 0 && !repository && isAboutNumbers(text)
  const order = useRef<Order>('quiet')
  if (isEmpty) order.current = orderOf(home)
  const steps = setup ? setupSteps(setup, { personal: org.personal, who: org, usesAi: on.ai }) : []
  const left = steps.filter(step => !step.done).length
  const hide = (next: boolean) => {
    setHidden(next)
    setSetupHidden(org.orgId, person.id, next)
  }
  const waits = order.current === 'waiting' && home.waiting.length > 0
  const list = left > 0 && !hidden
  const welcome = home.welcome ?? null
  const start = welcome?.start ?? null
  // whoever has worked here already knows who invited them, unless there is still something to show
  const invited = welcome && (start || order.current === 'first') ? t(invitedLine(welcome.invitedBy), { name: welcome.invitedBy, org: org.name }) : null
  // whoever was invited to see something sees that first, and may ask for more below it (QAL-1)
  const ask = isViewOnly(org) && !mayStart && <AskForEditor orgId={org.orgId} title={t('web.roles.ask.homeTitle')} mayHide />
  return (
    <div className="home" data-home={order.current}>
      <header>
        <h1 ref={heading} tabIndex={-1}>{greetingFor(t, person.displayName, now)}</h1>
        <span className="home-date"><CalendarDays aria-hidden="true" size={16} />{formatDate(now)}</span>
        <p data-home-line="">
          {waits ? t('web.home.waiting.count', { count: home.waitingTotal })
            : invited ? <>{invited}{!mayStart && !start && ` ${t('web.home.line.look')}`}</>
            : !mayStart ? t('web.home.line.look')
              : order.current === 'first' && list && !org.personal ? t('web.home.line.open', { name: org.name }) : t('web.home.line.start')}
        </p>
      </header>
      {org.personal && <CompanyCard userId={person.id} mayHide />}
      {!start && ask}
      {start && <WelcomeCard kind={start.kind} name={start.kind === 'spec' ? start.specName : start.name} mayWrite={start.mayWrite} who={org} line={waits && invited ? invited : undefined} href={welcomePath(org.slug, start)} />}
      {waits && <WaitingCards entries={home.waiting} total={home.waitingTotal} orgSlug={org.slug} now={now} />}
      {mayStart && (
        <StartBox
          orgId={org.orgId} orgSlug={org.slug} draft={draft} onText={setText} files={files} product={fits} slim={waits} asks={isAsk ? 'now' : home.asks ? 'may' : null}
          code={hasCode || mayConnect ? { orgId: org.orgId, userId: person.id, mayConnect, onChoose: setRepository } : null}
        />
      )}
      {/* Whoever may start nothing can still ask for a number */}
      {!mayStart && home.asks && <StartBox orgId={org.orgId} orgSlug={org.slug} draft={draft} onText={setText} files={files} product={null} slim={waits} code={null} asks="only" />}
      {mayStart && !waits && <ProductCards orgSlug={org.slug} products={products} fits={isAsk ? null : fits} draft={draft} pictures={order.current === 'first' && !list} />}
      {home.running.length > 0 && <AgentsAtWork runs={home.running} orgSlug={org.slug} now={now} />}
      {(home.recent.length > 0 || list) && (
        <div className="home-details">
          {home.recent.length > 0 && <Recent entries={home.recent} orgSlug={org.slug} now={now} />}
          {list && <SetupList steps={steps} orgSlug={org.slug} personal={org.personal} onHide={() => hide(true)} />}
        </div>
      )}
      {home.today.length > 0 && <Today entries={home.today} orgName={org.name} orgSlug={org.slug} now={now} />}
      {start && ask}
      <Facts facts={home.facts} usesAi={on.ai}>
        {left > 0 && hidden && <li><button type="button" className="home-quiet" onClick={() => hide(false)} data-home-setup-show="">{t('web.home.setup.show', { count: left })}</button></li>}
      </Facts>
    </div>
  )
}

export default function HomePage() {
  const [now] = useNow()
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const user = useKnownSession().session?.user
  const { specsOn, studioOn, aiOn } = useProductFlags(org.orgId)
  const mayManage = memberAllows(org, 'org.update')
  const key = `${user?.id}/${org.orgId}/${mayManage}`
  const store = useMemo(() => storeFor(key, () => new HomeStore(platform, org.orgId, mayManage)), [key, org.orgId, mayManage])
  const { home, setup, error } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  useEffect(() => void store.read(), [store])
  usePeriodicRefresh(() => void store.read(), HOME_REFRESH_MS)
  if (!user) return null
  if (!home) {
    return error === null
      ? <LoadingRows className="w-full p-4 sm:p-8" label={t('web.home.loading')} />
      : <ErrorScreen title={t('web.home.failed')} message={t('web.home.failedHint')} onRetry={() => void store.read()} />
  }
  return <HomeView key={key} person={user} org={{ ...org, personal: org.personal === true }} products={{ specs: specsOn, studio: studioOn, ai: aiOn }} home={home} setup={setup} now={now} />
}
