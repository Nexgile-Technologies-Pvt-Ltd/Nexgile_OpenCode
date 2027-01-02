/**
 * Settings > **Rule sets** (CTL-6, docs/cloud/rule-sets.md), behind `cloud.rule_sets`, for whoever manages sets of rules: what each says that differs from
 * the organisation, who has it, two of them side by side, and what holds for one person at one place. What others do meanwhile shows within half a minute.
 * With `cloud.message_rules` also what is looked for before a message goes to a model, which can hold with one set alone (CTL-13), and with
 * `cloud.plugin_rules` which plugins may be used (CTL-14).
 */
import { Suspense, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, ShieldCheck } from 'lucide-react'
import type { ReadySet, RuleSet, RuleSetList } from '@nexgile/platform-client'
import { lazyCode } from '@nexgile/ui/lazy-part'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatNumber } from '../format'
import { Notice, PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { ConfirmDialog } from '../settings/components/ConfirmDialog'
import { LoadFailed } from '../settings/components/LoadFailed'
import { SettingsGuide } from '../settings/components/SettingsGuide'
import { OlderWorkspaces } from '../settings/components/OlderWorkspaces'
import { ListSearch } from '../settings/components/SettingsList'
import { SettingsLoading } from '../settings/components/SettingsLoading'
import { SettingsColumn, SettingsPageHeading } from '../settings/components/SettingsPageHeading'
import { useLoaded } from '../settings/components/use-loaded'
import { usePeriodicRefresh } from '../settings/components/use-periodic-refresh'
import { RULE_ASKED, useMessageRules } from '../settings/pages/message-rules/use-message-rules'
import { usePluginRules } from '../settings/pages/plugins/use-plugins'
import { settingsPath } from '../settings/registry'
import { apart } from '../shell/display'
import { useSetFlag } from '../shell/flags'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { navigateShell } from '../shell/router'
import { CompareDialog } from './CompareDialog'
import { HereCard } from './HereCard'
import { matches, MESSAGE_RULES_FLAG, PLUGIN_RULES_FLAG, readyLeft, READY_WORDS, RULE_SETS_FLAG, ruleSetProblem } from './model'
import { PlacesDialog } from './PlacesDialog'
import { CARD, placeChips, SetCard, useWords } from './SetCard'
import { SetDialog } from './SetDialog'

const MessageRules = lazyCode(() => import('../settings/pages/message-rules/RulesCard').then(({ RulesCard }) => ({ default: RulesCard })))
const TryMessage = lazyCode(() => import('../settings/pages/message-rules/TryCard').then(({ TryCard }) => ({ default: TryCard })))

const Plugins = lazyCode(() => import('../settings/pages/plugins/PluginsCard').then(({ PluginsCard }) => ({ default: PluginsCard })))

const REFRESH_MS = 30_000
/** Below this many sets a search is no help. */
const SEARCH_FROM = 5
/** How many cards are drawn at first, and with each press of the button below them. */
const CARDS = 20

export default function RuleSetsPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const isOn = useSetFlag(RULE_SETS_FLAG, org.orgId)
  if (isOn) return <Loaded key={org.orgId} />
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.settings.ruleSets.title')} />
      <Notice tone="info">{t('web.settings.ruleSets.switchedOff')}</Notice>
    </SettingsColumn>
  )
}

type Open = { kind: 'new'; from: string } | { kind: 'edit' | 'places' | 'compare' | 'delete'; set: RuleSet }

function Loaded() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const words = useWords(org.name)
  const id = useId()
  const params = { orgId: org.orgId }
  const { state, reload, refresh, set: setList } = useLoaded<RuleSetList>(`rule-sets:${org.orgId}`, () => platform.call('ruleSets.list', { params }))
  usePeriodicRefresh(refresh, REFRESH_MS)
  const [open, setOpen] = useState<Open | null>(null)
  const [said, setSaid] = useState('')
  const [round, setRound] = useState(0)
  const [search, setSearch] = useState('')
  const [most, setMost] = useMoreLines(CARDS)
  const sentence = useRef<HTMLParagraphElement>(null)
  const isAtWords = useRef(false)
  const list = state.status === 'ready' ? state.data : null
  const messages = useMessageRules(org.orgId, useSetFlag(MESSAGE_RULES_FLAG, org.orgId))
  const messagesPage = settingsPath(org.slug, 'message-rules')
  const plugins = usePluginRules(org.orgId, useSetFlag(PLUGIN_RULES_FLAG, org.orgId))
  const isFull = list !== null && list.items.length >= list.limit
  const shown = list?.items.filter((set) => matches(set, search)) ?? []
  const again = () => {
    refresh()
    messages.refresh()
    plugins.refresh()
    setRound((n) => n + 1)
  }

  /** With `isGone` the button that opened the dialog is not there any more, and the keyboard goes on at the words. */
  function done(sentence: string, isGone = false) {
    setOpen(null)
    setSaid(sentence)
    isAtWords.current = isGone
    again()
  }
  useEffect(() => {
    if (!isAtWords.current || open !== null) return
    isAtWords.current = false
    sentence.current?.focus()
  })
  function saved(set: RuleSet, isNew: boolean) {
    if (list) setList({ ...list, items: [...list.items.filter((one) => one.id !== set.id), set].sort((a, b) => a.name.localeCompare(b.name, words.locale)) })
    done(t(isNew ? 'web.settings.ruleSets.new.done' : 'web.settings.ruleSets.edit.done', { name: apart(set.name) }))
  }

  return (
    <SettingsColumn>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SettingsPageHeading title={t('web.settings.ruleSets.title')}>{t('web.settings.ruleSets.description')} <SettingsGuide guide="company-control" section="rule-sets" /></SettingsPageHeading>
        {list && (
          <PrimaryButton className="min-h-9 gap-2 max-sm:w-full" disabled={isFull} aria-describedby={isFull ? `${id}-full` : undefined} onClick={() => setOpen({ kind: 'new', from: '' })} data-rule-set-new="">
            <Plus aria-hidden="true" className="size-4" />{t('web.settings.ruleSets.new.open')}
          </PrimaryButton>
        )}
      </div>
      {isFull && <p id={`${id}-full`} className="text-label-sm text-secondary">{t('web.settings.ruleSets.full', { max: list.limit })}</p>}
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} name="rule-sets" />}
      <p ref={sentence} tabIndex={-1} role="status" data-press-result="" className="rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm outline-none empty:hidden focus-visible:ring-2 focus-visible:ring-accent" data-rule-sets-said="">{said}</p>
      {list && <OlderWorkspaces older={list.older} />}
      {list && (
        <div className="@container min-w-0">
          <div className="grid min-w-0 items-start gap-4 @4xl:grid-cols-[minmax(0,1fr)_20rem] @6xl:grid-cols-[minmax(0,1fr)_24rem]" data-rule-sets={list.items.length}>
            <div className="flex min-w-0 flex-col gap-4">
              {(list.items.length > SEARCH_FROM || search !== '') && <ListSearch label={t('web.settings.ruleSets.search')} value={search} onChange={(value) => { setSearch(value); setMost(CARDS) }} />}
              {list.items.length === 0 && <Beginning ready={readyLeft(list)} onStart={(from) => setOpen({ kind: 'new', from })} />}
              {list.items.length > 0 && shown.length === 0 && <p className="text-label-sm text-secondary" role="status">{t('web.settings.ruleSets.nothingFound')}</p>}
              {shown.slice(0, most).map((set) => (
                <SetCard key={set.id} set={set} says={list.organization} words={words} onEdit={() => setOpen({ kind: 'edit', set })} onPlaces={() => setOpen({ kind: 'places', set })} onCompare={() => setOpen({ kind: 'compare', set })} onDelete={() => setOpen({ kind: 'delete', set })} />
              ))}
              {shown.length > most && <SecondaryButton className="self-start" onClick={() => setMost((n) => n + CARDS)} data-rule-sets-more="">{t('web.settings.ruleSets.moreSets', { count: shown.length - most, number: formatNumber(shown.length - most, { locale: words.locale }) })}</SecondaryButton>}
              {messages.state.status === 'error' && <LoadFailed error={messages.state.error} onRetry={messages.reload} name="message-rules" />}
              {messages.list && (
                <Suspense fallback={<SettingsLoading />}>
                  <MessageRules
                    orgId={org.orgId} list={messages.list} onRefresh={messages.refresh} onRule={messages.onRule} onGone={messages.onGone} wholeHref={messagesPage} isOlderSaid={(list.older?.count ?? 0) > 0}
                    onShowHits={({ id }) => navigateShell(`${messagesPage}?${RULE_ASKED}=${id}`, { byLink: true })}
                  />
                </Suspense>
              )}
            </div>
            <div className="flex min-w-0 flex-col gap-4">
              <HereCard orgId={org.orgId} words={words} says={list.organization} isPersonal={org.personal} readAgain={round} />
              {messages.list && <Suspense fallback={null}><TryMessage orgId={org.orgId} sets={messages.list.sets} rulesAre={messages.rulesAre} /></Suspense>}
              {plugins.state.status === 'error' && <LoadFailed error={plugins.state.error} onRetry={plugins.reload} name="plugins" />}
              {plugins.rules && <Suspense fallback={<SettingsLoading />}><Plugins isShort orgId={org.orgId} orgSlug={org.slug} rules={plugins.rules} here={plugins} wholeHref={settingsPath(org.slug, 'plugins')} /></Suspense>}
            </div>
          </div>
        </div>
      )}
      {list && open?.kind === 'new' && <SetDialog orgId={org.orgId} list={list} words={words} isPersonal={org.personal} from={open.from} onSaved={saved} onReadAgain={() => platform.call('ruleSets.list', { params }).catch(() => null)} onClose={() => setOpen(null)} />}
      {list && open?.kind === 'edit' && (
        <SetDialog
          orgId={org.orgId}
          list={list}
          words={words}
          isPersonal={org.personal}
          set={open.set}
          onSaved={saved}
          onReadAgain={async () => {
            const now = await platform.call('ruleSets.list', { params }).catch(() => null)
            if (now) setList(now)
            return now
          }}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.kind === 'places' && <PlacesDialog orgId={org.orgId} set={open.set} words={words} isPersonal={org.personal} onChanged={again} onClose={() => setOpen(null)} />}
      {list && open?.kind === 'compare' && <CompareDialog orgId={org.orgId} list={list} set={open.set} words={words} onClose={() => setOpen(null)} />}
      {open?.kind === 'delete' && <DeleteDialog orgId={org.orgId} set={list?.items.find(({ id }) => id === open.set.id) ?? open.set} places={placeChips(open.set, words).map(({ text }) => text)} messageRules={messages.list?.items.flatMap(({ name, set }) => (set?.id === open.set.id ? name : [])) ?? []} onClose={() => setOpen(null)} onReadAgain={refresh} onDone={() => done(t('web.settings.ruleSets.delete.done', { name: apart(open.set.name) }), true)} />}
    </SettingsColumn>
  )
}

/** Nothing there yet: what to do first, and the two sets to begin with. */
function Beginning({ ready, onStart }: { ready: readonly ReadySet[]; onStart(from: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={id} className={CARD} data-rule-sets-none="">
      <div className="flex items-start gap-3">
        <ShieldCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-tertiary" />
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={id} className="text-label-lg font-semibold">{t('web.settings.ruleSets.none')}</h2>
          <p className="text-label-sm text-secondary">{t('web.settings.ruleSets.noneHint')}</p>
        </div>
      </div>
      <ul className="grid min-w-0 gap-3 @lg:grid-cols-2">
        {ready.map((one) => (
          <li key={one} className="flex min-w-0 flex-col items-start gap-2 rounded-md border border-border p-3">
            <h3 className="text-label font-semibold">{t(READY_WORDS[one].name)}</h3>
            <p className="flex-1 text-label-sm text-secondary">{t(READY_WORDS[one].about)}</p>
            <SecondaryButton onClick={() => onStart(one)} aria-label={t('web.settings.ruleSets.ready.useOf', { name: t(READY_WORDS[one].name) })} data-rule-set-ready={one}>{t('web.settings.ruleSets.ready.use')}</SecondaryButton>
          </li>
        ))}
      </ul>
    </section>
  )
}

function DeleteDialog({ orgId, set, places, messageRules, onDone, onReadAgain, onClose }: { orgId: string; set: RuleSet; places: readonly string[]; /** Rules for messages that hold with this set alone. */ messageRules: readonly string[]; onDone(): void; onReadAgain(): void; onClose(): void }) {
  const { t } = useTranslation()
  const isUsed = places.length > 0
  return (
    <ConfirmDialog
      name="rule-set-delete"
      danger
      title={<span className="wrap-anywhere">{t('web.settings.ruleSets.delete.title', { name: apart(set.name) })}</span>}
      description={
        <>
          <p>{t(isUsed ? 'web.settings.ruleSets.delete.used' : 'web.settings.ruleSets.delete.unused')}</p>
          {isUsed && <ul className="list-disc ps-5" data-rule-set-used="">{places.map((place) => <li key={place} className="wrap-anywhere">{place}</li>)}</ul>}
          {messageRules.length > 0 && (
            <>
              <p>{t('web.settings.ruleSets.delete.messageRules', { count: messageRules.length })}</p>
              <ul className="list-disc ps-5" data-rule-set-messages={messageRules.length}>{messageRules.map((name) => <li key={name} className="wrap-anywhere"><bdi>{name}</bdi></li>)}</ul>
            </>
          )}
        </>
      }
      confirmLabel={t('web.settings.ruleSets.delete.confirm')}
      busyLabel={t('web.settings.ruleSets.delete.busy')}
      describe={ruleSetProblem}
      onClose={onClose}
      onConfirm={async () => {
        try {
          await platform.call('ruleSets.delete', { params: { orgId, setId: set.id }, query: { expectedVersion: set.version, evenInUse: 'true' } })
        } catch (error) {
          const problem = ruleSetProblem(error)
          if (problem.isConflict || problem.gone) onReadAgain()
          // Somebody else deleted it: that is what was asked for
          if (!problem.gone) throw error
        }
        onDone()
      }}
    />
  )
}
