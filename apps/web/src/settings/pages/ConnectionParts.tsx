/**
 * The pieces of the Connections page (SRC-2, #896) that take everything they show as props: a connection's card, the
 * rights an administrator gives (one sentence each) with the guide to send, the form's fields, the warning before a
 * credential that could write is stored, and the question what happens to the copies. `ConnectionDialogs.tsx` and
 * `ConnectionsPage.tsx` hold the state and make the calls.
 */
import { useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Cable, Check, CircleAlert, CircleHelp, Copy, Download, ExternalLink, TriangleAlert } from 'lucide-react'
import { KNOWLEDGE_COMPANY_RIGHTS, isChatKind, isMeetingKind, isTrackerKind, KNOWLEDGE_CONNECTION_KINDS, KNOWLEDGE_CONNECTION_LIMITS, KNOWLEDGE_CONNECTION_PLACE_RIGHTS, KNOWLEDGE_CONNECTION_RIGHTS, KNOWLEDGE_KINDS_WITHOUT_READERS, KNOWLEDGE_READER_PLACE_RIGHTS, KNOWLEDGE_READER_RIGHTS, writesNeedlessly, SYSTEM_CALLBACK_PATH, TEAMS_WEBHOOK_PATH, type ConnectionToolKind, type KnowledgeConnection, type KnowledgeConnectionKind, type KnowledgeConnectionTool, type KnowledgeRelay, type MeetingConnectionKind, type PublishTarget } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { CONNECTION_GUIDES, guidePath } from '../../guides/guides'
import { SecondaryButton } from '../../pages/page-parts'
import { relayProblemKey } from '../../shell/relay-state'
import { ShellLink } from '../../specs/components/parts'
import { isBusy, signInKey } from '../../system-sign-in/SystemSignInParts'
import type { SignInSaid } from '../../system-sign-in/use-system-sign-in'
import { Choice, TextArea, useLine, type FormFieldsProps as FieldsOf } from '../components/form-fields'
import { SettingsCard } from '../components/SettingsCard'
import { ToldValue, ToldValues } from '../components/ToldValues'
import { saveBlobAs } from '../audit-export'
import { formatDate, formatShortDateTime } from '../format'
import { ADDRESS_WORDS, COMPANY_RIGHT_KEYS, CREDENTIAL_KEYS, endsHint, endsSoon, FAMILY_KEYS, familyOf, hasAddress, hasPlaces, isApp, isAppId, isLinearApp, KIND_KEYS, PLACE_RIGHT_KEYS, placeName, problemKey, READER_PLACE_RIGHT_KEYS, READER_RIGHT_KEYS, readersClosedKey, readersGroupsKey, readersNotesOf, PROOFS_OF, isNotStarted, isOldRelay, isThroughRelay, isUnpaired, refusedKey, RELAY_SYSTEM_KEYS, RIGHT_KEYS, shortPlaceName, signsInWith, STATE_KEYS, tokenHint, TRACKER_NEXT_KEYS, type ConnectionField, type ConnectionForm, type Excess, type Proof } from './connection-model'
import { relayedSpaceProblem } from './publish-model'
import { SERVER_KIND_KEYS } from './relay-git-model'
import { connectedAs, isAwayRelay, trackersOf } from './relayed-systems'
import { firstExpiryDay } from './secret-rules'
import { slackManifest } from './slack-manifest'

export const SMALL_BUTTON = 'min-h-9 whitespace-nowrap !px-3 !text-label-sm max-[28rem]:flex-1'

// ── a connection ─────────────────────────────────────────────────────────────

export type CardAction = 'check' | 'signIn' | 'signOut' | 'lookAfter' | 'edit' | 'tools' | 'states' | 'days' | 'owner' | 'credential' | 'code' | 'pause' | 'resume' | 'remove'

export interface ConnectionCardProps {
  connection: KnowledgeConnection
  locale: string
  now: number
  /** The action that runs now: its button says so, and the card's others wait. */
  running: CardAction | null
  /** Where each person signs in: what there is to say about the reader's own sign-in, which waits for a window of its own. */
  signing?: SignInSaid | null
  /** False while the kill switch is off, for a relay its own too: nothing that calls the document system works. */
  enabled: boolean
  /** REG-3: what the system's own words for a document's state mean can be said; false while that is switched off, and for a tracker. */
  states: boolean
  /** TRC-4: the columns with a file's days can be named; false while that is switched off, and for what has no columns. */
  days: boolean
  /** TRC-5: the same of the column that names who keeps a file. */
  owner: boolean
  /** SRC-9: the person who looks at the page, who can say that they look after it; null while that is switched off. */
  me: string | null
  /** RPO-9: the address of the page where a relay's Git servers are connected. */
  gitPage: string
  /** All connections: a Jira that a relay reaches says through which, and the relay as what it is connected. */
  all: readonly KnowledgeConnection[]
  /** The places to publish to: a relay says as which of them its spaces were added. */
  places?: readonly PublishTarget[]
  onAction(action: CardAction): void
}

export const STATE_TONE: Readonly<Record<KnowledgeConnection['state'], string>> = {
  ok: 'bg-success-tint text-success',
  failing: 'bg-destructive-tint text-destructive',
  expired: 'bg-destructive-tint text-destructive',
  paused: 'bg-fill-selected text-secondary',
}

export function ConnectionCard({ connection: c, locale, now, running, signing = null, enabled, states, days, owner, me, gitPage, all, places = [], onAction }: ConnectionCardProps) {
  const { t } = useTranslation()
  const id = `connection-${c.id}`
  const ends = c.credentialExpiresAt ? formatDate(c.credentialExpiresAt, locale) : null
  const checked = c.lastCheckedAt ? formatShortDateTime(c.lastCheckedAt, locale) : null
  const words = FAMILY_KEYS[familyOf(c.kind)]
  const notStarted = isNotStarted(c)
  const waits = isUnpaired(c) || notStarted
  const gitServers = c.relay?.gitServers ?? []
  const jiras = trackersOf(c, 'jira')
  const spaces = trackersOf(c, 'confluence')
  // a relay that has only these reads no documents, and says nothing about that
  const hasServers = gitServers.length + jiras.length + spaces.length > 0
  const button = (action: CardAction, label: string, busy: string, off = false, danger = false) => (
    <SecondaryButton
      className={`${SMALL_BUTTON} ${danger ? '!text-destructive hover:!bg-destructive-tint' : ''}`}
      disabled={running !== null || off}
      aria-label={t('web.settings.connections.actionOf', { action: label, name: c.name })}
      data-connection-action={action}
      onClick={() => onAction(action)}
    >
      {running === action ? busy : label}
    </SecondaryButton>
  )
  return (
    <div data-connection={c.id} data-connection-state={c.state}>
      <SettingsCard
        id={id}
        icon={Cable}
        title={<span className="[overflow-wrap:anywhere]">{c.name}</span>}
        subtitle={<KindAndAddress connection={c} />}
        toolbar={<span className={`inline-flex rounded-full px-2.5 py-1 text-caption font-medium ${STATE_TONE[waits ? 'paused' : c.state]}`}>{t(notStarted ? 'web.settings.connections.relay.notStarted' : waits ? 'web.settings.connections.relay.waits' : STATE_KEYS[c.state])}</span>}
        footer={
          <div className="flex flex-wrap gap-2">
            {c.state === 'paused'
              ? button('resume', t('web.settings.connections.resume'), t('web.settings.connections.resuming'), !enabled)
              : button('check', t('web.settings.connections.check'), t('web.settings.connections.checking'), !enabled)}
            {c.signIn && c.signIn.mine !== 'done' && button('signIn', t(signInKey(c.signIn.mine)), t(signInKey(c.signIn.mine)), !enabled || c.state === 'paused' || isBusy(signing))}
            {button('edit', t('web.settings.connections.edit'), t('web.settings.connections.edit'), !enabled)}
            {(c.tools ?? []).some(tool => tool.does !== 'writes') && button('tools', t('web.settings.connections.mcp.choose'), t('web.settings.connections.mcp.choose'), !enabled)}
            {states && button('states', t('web.settings.connections.states.open'), t('web.settings.connections.states.open'), !enabled)}
            {days && button('days', t('web.settings.connections.days.open'), t('web.settings.connections.days.open'), !enabled)}
            {owner && button('owner', t('web.settings.connections.owner.open'), t('web.settings.connections.owner.open'), !enabled)}
            {c.relay
              ? button('code', t(c.relay.pairedAt ? 'web.settings.connections.relay.pairAgain' : 'web.settings.connections.relay.pair'), t('web.settings.connections.relay.pair'), !enabled || c.state === 'paused')
              : !c.through && button('credential', t('web.settings.connections.replaceCredential'), t('web.settings.connections.replaceCredential'), !enabled)}
            {c.signIn?.mine === 'done' && button('signOut', t('web.systemSignIn.signOut'), t('web.systemSignIn.signOut'), isBusy(signing))}
            {me !== null && c.responsible?.userId !== me && button('lookAfter', t('web.settings.connections.lookAfter'), t('web.settings.connections.lookAfterBusy'))}
            {c.state !== 'paused' && button('pause', t('web.settings.connections.pause'), t('web.settings.connections.pausing'))}
            {button('remove', t('web.settings.connections.remove'), t('web.settings.connections.remove'), false, true)}
          </div>
        }
      >
        {c.state !== 'paused' && c.lastErrorCode && (
          <Finding tone={waits ? 'note' : 'error'} name="problem">
            {notStarted ? t('web.settings.connections.relay.notStartedHelp') : c.lastErrorCode === 'relay_away' && c.relay?.lastSeenAt ? t('web.settings.connections.relay.awaySince', { time: formatShortDateTime(c.relay.lastSeenAt, locale) }) : t(problemKey(c.lastErrorCode, c.kind, c.through !== undefined))}
          </Finding>
        )}
        {c.signIn && c.state !== 'paused' && c.signIn.mine !== 'done' && <Finding tone="note" name="sign-in">{t(c.signIn.mine === 'ended' ? 'web.settings.connections.mcp.signInEnded' : (c.tools ?? []).length === 0 ? 'web.settings.connections.mcp.signInFirst' : 'web.settings.connections.mcp.signInNeeded')}</Finding>}
        {c.relay && c.state !== 'paused' && <RelayFindings relay={c.relay} locale={locale} />}
        {c.state !== 'paused' && c.accessEndedAt && <EndedFinding kind={c.kind} since={c.accessEndedAt} closes={c.filesCloseAt ?? null} locale={locale} now={now} />}
        {c.missingRights.length > 0 && (
          <Finding tone={c.state === 'ok' ? 'warning' : 'error'} name="missing">
            {t('web.settings.connections.missing', { rights: c.missingRights.join(', ') })}
          </Finding>
        )}
        <ExcessFinding connection={c} />
        <ReadersFinding connection={c} />
        {endsSoon(c, now) && c.state !== 'expired' && !c.accessEndedAt && <Finding tone="warning" name="ends">{t('web.settings.connections.endsSoon', { date: ends })}</Finding>}
        {c.ownAccount && <Finding tone="note" name="own-account">{t('web.settings.connections.ownAccount')}</Finding>}
        {me !== null && !c.responsible && <Finding tone="note" name="nobody">{t('web.settings.connections.nobodyLooksAfter')}</Finding>}

        <dl className={`grid grid-cols-1 gap-x-6 gap-y-3 text-label-sm ${me === null ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
          <Fact label={t('web.settings.connections.credentialLabel')}>
            {ends ? t('web.settings.connections.credentialEnds', { kind: t(CREDENTIAL_KEYS[c.credential]), date: ends }) : t(CREDENTIAL_KEYS[c.credential])}
          </Fact>
          {c.relay ? <RelayFacts relay={c.relay} locale={locale} /> : <Fact label={t('web.settings.connections.lastCheck')}>{checked ?? t('web.settings.connections.never')}</Fact>}
          {c.through && <Fact label={t('web.settings.connections.jira.relay.through')}><span data-connection-through={c.through.connectionId}>{all.find(relay => relay.id === c.through?.connectionId)?.name ?? t('web.settings.connections.jira.relay.throughRemoved')}</span></Fact>}
          {c.kind === 'mcp'
            ? (
                <>
                  <Fact label={t('web.settings.connections.mcp.askedBy')}><span data-connection-projects={c.sourceCount}>{t(c.sourceCount === 0 ? 'web.settings.connections.mcp.projectsNone' : 'web.settings.connections.mcp.projects', { count: c.sourceCount, number: formatNumber(c.sourceCount, { locale }) })}</span></Fact>
                  {c.signIn && <Fact label={t('web.settings.connections.mcp.signedIn')}><span data-connection-people={c.signIn.people}>{t(c.signIn.people === 0 ? 'web.settings.connections.mcp.peopleNone' : c.signIn.mine === 'done' ? 'web.settings.connections.mcp.peopleWithYou' : 'web.settings.connections.mcp.people', { count: c.signIn.people, number: formatNumber(c.signIn.people, { locale }) })}</span></Fact>}
                </>
              )
            : <Fact label={t('web.settings.connections.copies')}><span data-connection-files={c.fileCount}>{t(words.copied, { count: c.fileCount, number: formatNumber(c.fileCount, { locale }) })}</span></Fact>}
          {me !== null && (
            <Fact label={t('web.settings.connections.lookedAfter')}>
              <span data-connection-responsible={c.responsible?.userId ?? ''}>
                {!c.responsible ? t('web.settings.connections.lookedAfterNobody') : c.responsible.userId === me ? t('web.settings.connections.lookedAfterYou') : c.responsible.name ?? t('web.settings.connections.lookedAfterNoName')}
              </span>
            </Fact>
          )}
        </dl>

        {owner && c.ownerColumn && (
          <p className="text-label-sm text-secondary wrap-anywhere" data-connection-owner="">{t('web.settings.connections.owner.now', { column: c.ownerColumn })}</p>
        )}

        {days && c.validityColumns && (
          <p className="text-label-sm text-secondary" data-connection-days={c.validityColumns.files}>
            {t(c.validityColumns.files > 0 ? 'web.settings.connections.days.files' : 'web.settings.connections.days.filesNone', { count: c.validityColumns.files, number: formatNumber(c.validityColumns.files, { locale }), columns: formatList([c.validityColumns.from, c.validityColumns.to].filter((name) => name !== null), { locale }) })}
          </p>
        )}

        {c.tools && <ServerTools tools={c.tools} isUnseen={c.signIn !== undefined && c.tools.length === 0} />}

        {c.kind !== 'mcp' && <div className="flex flex-col gap-2">
          {!(hasServers && c.places.length === 0) && <h3 id={`${id}-places`} className="text-label-sm font-semibold">{t(words.places)}</h3>}
          {c.places.length > 0 && <ul aria-labelledby={`${id}-places`} className="flex flex-col divide-y divide-border rounded-md border border-border">
            {c.places.map(place => (
              <li key={place.ref} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2 text-label-sm" data-place={place.ref} data-place-access={place.access}>
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium [overflow-wrap:anywhere]">{placeName(place)}</span>
                  {place.system ? (
                    <span className="text-caption text-secondary [overflow-wrap:anywhere]" data-place-system={place.system}>{t('web.settings.connections.relay.sourceIs', { system: t(RELAY_SYSTEM_KEYS[place.system]), ref: place.ref })}</span>
                  ) : place.name && place.name !== place.ref && <span className="text-caption text-secondary [overflow-wrap:anywhere]">{place.ref}</span>}
                </span>
                <PlaceAccess kind={c.kind} place={place} throughRelay={c.through !== undefined} />
              </li>
            ))}
          </ul>}
          {c.places.length === 0 && !hasServers && <p className="text-label-sm text-secondary">{t(waits ? 'web.settings.connections.relay.noSourcesYet' : c.through ? 'web.settings.connections.jira.relay.everyProject' : words.noPlaces)}</p>}
          {isTrackerKind(c.kind) && <p className="text-label-sm text-secondary" data-connection-next="">{t(TRACKER_NEXT_KEYS[c.kind])}</p>}
        </div>}
        {gitServers.length > 0 && <RelayGitServers servers={gitServers} isAway={isAwayRelay(c)} gitPage={gitPage} />}
        {jiras.length > 0 && <RelayJiras servers={jiras} isAway={isAwayRelay(c)} connectedAs={ref => connectedAs(all, c.id, ref)?.name ?? null} />}
        {spaces.length > 0 && <RelaySpaces servers={spaces} isAway={isAwayRelay(c)} addedAs={ref => connectedAs(places, c.id, ref)?.name ?? null} />}
      </SettingsCard>
    </div>
  )
}

/** What a tool of an MCP server says that it does. */
const TOOL_KEYS: Readonly<Record<ConnectionToolKind, string>> = {
  reads: 'web.settings.connections.mcp.reads',
  writes: 'web.settings.connections.mcp.writes',
  unsaid: 'web.settings.connections.mcp.unsaid',
}

/** The name of a tool for people; the one the server calls it by stands below it. */
export const toolTitle = (tool: Pick<KnowledgeConnectionTool, 'name' | 'title'>): string => tool.title ?? tool.name

/** A tool in words: its name, what it says of itself, and whether it reads. `id`: where the words are found by the switch beside them. */
export function ToolWords({ tool, id }: { tool: KnowledgeConnectionTool; id?: string }) {
  const { t } = useTranslation()
  return (
    <span className="flex min-w-0 flex-1 basis-56 flex-col">
      <span id={id} className="font-medium [overflow-wrap:anywhere]" dir="auto">{toolTitle(tool)}</span>
      {tool.description && <span id={id && `${id}-about`} className="line-clamp-2 text-caption text-secondary [overflow-wrap:anywhere]" dir="auto">{tool.description}</span>}
      <span id={id && `${id}-does`} className="text-caption text-secondary" data-tool-does={tool.does}>{t(TOOL_KEYS[tool.does])}</span>
    </span>
  )
}

/** What the agent may do in the system: the server's tools, each with whether it is on. `isUnseen`: nobody signed in there yet, and only then does the server say what it has. */
function ServerTools({ tools, isUnseen }: { tools: readonly KnowledgeConnectionTool[]; isUnseen: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex flex-col gap-2">
      <h3 id={id} className="text-label-sm font-semibold">{t('web.settings.connections.mcp.tools')}</h3>
      {tools.length === 0 ? <p className="text-label-sm text-secondary">{t(isUnseen ? 'web.settings.connections.mcp.toolsUnseen' : 'web.settings.connections.mcp.noTools')}</p> : (
        <ul aria-labelledby={id} className="flex max-h-96 flex-col divide-y divide-border overflow-y-auto rounded-md border border-border">
          {tools.map(tool => (
            <li key={tool.name} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2 text-label-sm" data-tool={tool.name} data-tool-on={tool.on}>
              <ToolWords tool={tool} />
              {tool.on ? (
                <span className="inline-flex items-center gap-1.5 text-secondary">
                  <Check aria-hidden="true" className="size-4 shrink-0 text-success" />
                  {t('web.settings.connections.mcp.on')}
                </span>
              ) : <span className="text-secondary">{t(tool.does === 'writes' ? 'web.settings.connections.mcp.staysOff' : 'web.settings.connections.mcp.off')}</span>}
            </li>
          ))}
        </ul>
      )}
      <p className="text-label-sm text-secondary" data-connection-next="">{t('web.settings.connections.mcp.next')}</p>
    </div>
  )
}

/** What the connection leads to, and where that is; Notion and Figma have one address for everybody. */
export function KindAndAddress({ connection: c }: { connection: Pick<KnowledgeConnection, 'kind' | 'address' | 'tenant' | 'account'> }) {
  const { t } = useTranslation()
  const address = c.address ?? c.tenant ?? c.account
  return <>{t(KIND_KEYS[c.kind])}{address && <><span aria-hidden="true"> · </span><span className="[overflow-wrap:anywhere]" data-connection-address="">{address}</span></>}</>
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-caption text-secondary">{label}</dt>
      <dd className="[overflow-wrap:anywhere]">{children}</dd>
    </div>
  )
}

function PlaceAccess({ kind, place, throughRelay }: { kind: KnowledgeConnectionKind; place: KnowledgeConnection['places'][number]; throughRelay: boolean }) {
  const { t } = useTranslation()
  if (place.access === 'none') {
    return (
      <span className="inline-flex min-w-0 items-center gap-1.5 text-destructive">
        <CircleAlert aria-hidden="true" className="size-4 shrink-0" />
        {place.problem ? t(problemKey(place.problem, kind, throughRelay)) : t(FAMILY_KEYS[familyOf(kind)].noAccess, { name: shortPlaceName(place) })}
      </span>
    )
  }
  if (place.access === 'unknown') {
    return (
      <span className="inline-flex items-center gap-1.5 text-secondary">
        <CircleHelp aria-hidden="true" className="size-4 shrink-0" />
        {t('web.settings.connections.notChecked')}
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-secondary">
      <Check aria-hidden="true" className="size-4 shrink-0 text-success" />
      {t('web.settings.connections.canRead')}
    </span>
  )
}

/** The servers that the relay's file names and that are connected as something of their own, each with how it is; `children` says where. */
function RelayServers({ mark, title, servers, isAway, children }: { mark: 'data-git-server' | 'data-relay-jira' | 'data-relay-space'; title: string; servers: ReadonlyArray<{ ref: string; name: string; about: string; problem: string | null; state: string }>; isAway: boolean; children: ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex flex-col gap-2">
      <h3 id={id} className="text-label-sm font-semibold">{title}</h3>
      <ul aria-labelledby={id} className="flex flex-col divide-y divide-border rounded-md border border-border">
        {servers.map(server => (
          <li key={server.ref} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2 text-label-sm" {...{ [mark]: server.ref }}>
            <span className="flex min-w-0 flex-col">
              <span className="font-medium [overflow-wrap:anywhere]">{server.name}</span>
              <span className="text-caption text-secondary [overflow-wrap:anywhere]">{server.about}</span>
            </span>
            {isAway ? <span className="text-secondary">{t('web.settings.connections.relay.notReached')}</span> : server.problem ? (
              <span className="inline-flex min-w-0 items-center gap-1.5 text-destructive">
                <CircleAlert aria-hidden="true" className="size-4 shrink-0" />
                {server.problem}
              </span>
            ) : (
              <span className="inline-flex min-w-0 items-center gap-1.5 text-secondary [overflow-wrap:anywhere]">
                <Check aria-hidden="true" className="size-4 shrink-0 text-success" />
                {server.state}
              </span>
            )}
          </li>
        ))}
      </ul>
      {children}
    </div>
  )
}

/** RPO-9: the Git servers that the relay's file names, which are connected on the Git page. */
function RelayGitServers({ servers, isAway, gitPage }: { servers: NonNullable<KnowledgeRelay['gitServers']>; isAway: boolean; gitPage: string }) {
  const { t } = useTranslation()
  return (
    <RelayServers
      mark="data-git-server"
      isAway={isAway}
      title={t('web.settings.connections.relay.gitServers')}
      servers={servers.map(({ ref, name, kind, address, problem }) => ({ ref, name, about: t('web.settings.connections.relay.sourceIs', { system: t(SERVER_KIND_KEYS[kind]), ref: address }), problem: problem && t(relayProblemKey(problem)), state: t('web.settings.connections.relay.gitReached') }))}
    >
      <p className="text-label-sm text-secondary">
        {t('web.settings.connections.relay.gitNext')}{' '}
        <ShellLink href={gitPage} className="font-medium text-accent underline underline-offset-2">{t('web.settings.connections.relay.gitLink')}</ShellLink>
      </p>
    </RelayServers>
  )
}

/** The Jiras that the relay's file names; each is connected here, and says as what. */
function RelayJiras({ servers, isAway, connectedAs: nameOf }: { servers: NonNullable<KnowledgeRelay['trackers']>; isAway: boolean; connectedAs(ref: string): string | null }) {
  const { t } = useTranslation()
  const names = servers.map(server => nameOf(server.ref))
  return (
    <RelayServers
      mark="data-relay-jira"
      isAway={isAway}
      title={t('web.settings.connections.jira.relay.servers')}
      servers={servers.map(({ ref, name, address, problem }, at) => {
        const known = names[at]
        return { ref, name, about: address, problem: problem && t(problemKey(problem, 'relay')), state: known ? t('web.settings.connections.jira.relay.connectedAs', { name: known }) : t('web.settings.connections.relay.gitReached') }
      })}
    >
      {names.includes(null) && <p className="text-label-sm text-secondary" data-relay-jira-next="">{t('web.settings.connections.jira.relay.next')}</p>}
    </RelayServers>
  )
}

/** The spaces that the relay's file names to publish approved specs to; each is added below the connections, and says as what. */
function RelaySpaces({ servers, isAway, addedAs }: { servers: ReturnType<typeof trackersOf>; isAway: boolean; addedAs(ref: string): string | null }) {
  const { t } = useTranslation()
  const names = servers.map(server => addedAs(server.ref))
  return (
    <RelayServers
      mark="data-relay-space"
      isAway={isAway}
      title={t('web.settings.publishing.relay.spaces')}
      servers={servers.map(({ ref, name, address, space, problem }, at) => ({
        ref,
        name,
        about: t('web.settings.publishing.relay.spaceIs', { address, space }),
        problem: problem && t(relayedSpaceProblem(problem)),
        state: names[at] ? t('web.settings.publishing.relay.usedAs', { name: names[at] }) : t('web.settings.connections.relay.gitReached'),
      }))}
    >
      {names.includes(null) && <p className="text-label-sm text-secondary" data-relay-space-next="">{t('web.settings.publishing.relay.next')}</p>}
    </RelayServers>
  )
}

/** SRC-10: when the relay was heard of last, its version, and what waits for it. */
function RelayFacts({ relay, locale }: { relay: KnowledgeRelay; locale: string }) {
  const { t } = useTranslation()
  return (
    <>
      <Fact label={t('web.settings.connections.relay.lastSeen')}>
        <span data-relay-seen="">{relay.lastSeenAt ? formatShortDateTime(relay.lastSeenAt, locale) : t('web.settings.connections.never')}</span>
      </Fact>
      {relay.version && (
        <Fact label={t('web.settings.connections.relay.version')}>
          <span data-relay-version={relay.version}>{relay.version}</span>
        </Fact>
      )}
      <Fact label={t('web.settings.connections.relay.waiting')}>
        <span data-relay-waiting={relay.waiting}>{t(relay.waiting === 0 ? 'web.settings.connections.relay.waitingNone' : 'web.settings.connections.relay.waitingCount', { count: relay.waiting, number: formatNumber(relay.waiting, { locale }) })}</span>
      </Fact>
    </>
  )
}

/** SRC-10: a request that the relay turned down by its own file, and that there is a newer version. */
function RelayFindings({ relay, locale }: { relay: KnowledgeRelay; locale: string }) {
  const { t } = useTranslation()
  const values = { version: relay.version, newest: relay.newest }
  return (
    <>
      {relay.refused && <Finding tone="warning" name="refused">{t(refusedKey(relay.refused.reason), { source: relay.refused.source, time: formatShortDateTime(relay.refused.at, locale) })}</Finding>}
      {isOldRelay(relay) && (
        <Finding tone={relay.endsAt ? 'warning' : 'note'} name="version">
          {relay.endsAt ? t('web.settings.connections.relay.oldUntil', { ...values, date: formatDate(relay.endsAt, locale) }) : t('web.settings.connections.relay.old', values)}
        </Finding>
      )}
    </>
  )
}

const FINDING_TONE = {
  error: 'border-destructive/40 bg-destructive/5 text-destructive',
  warning: 'border-info/40 bg-info-tint text-info',
  note: 'border-border bg-sunken text-foreground',
} as const

/** One thing the check found, in words; the tone is also said by the icon's place in front of them. */
export function Finding({ tone, name, children }: { tone: 'error' | 'warning' | 'note'; name: string; children: ReactNode }) {
  const Icon = tone === 'error' ? CircleAlert : tone === 'warning' ? TriangleAlert : CircleHelp
  return (
    <div
      className={`flex items-start gap-2 rounded-md border px-3 py-2 text-label-sm ${FINDING_TONE[tone]}`}
      data-connection-finding={name}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="flex min-w-0 flex-col gap-1 [overflow-wrap:anywhere]">{children}</div>
    </div>
  )
}

/** SRC-9: since when it is let in no more, and until when its files are read by whom the system named. */
function EndedFinding({ kind, since, closes, locale, now }: { kind: KnowledgeConnectionKind; since: string; closes: string | null; locale: string; now: number }) {
  const { t } = useTranslation()
  return (
    <Finding tone="error" name="ended">
      <p>{t(kind === 'mcp' ? 'web.settings.connections.mcp.endedSince' : 'web.settings.connections.ended.since', { date: formatDate(since, locale) })}</p>
      {closes && <p>{t(Date.parse(closes) > now ? 'web.settings.connections.ended.filesUntil' : 'web.settings.connections.ended.filesClosed', { date: formatDate(closes, locale) })}</p>}
    </Finding>
  )
}

// ── too much ─────────────────────────────────────────────────────────────────

/** The names of what is more than reading: permissions, and the sites, spaces or projects it could write to. */
function ExcessWords({ kind, excess }: { kind: KnowledgeConnectionKind; excess: Excess }) {
  const { t } = useTranslation()
  return (
    <>
      {excess.rights.length > 0 && <p>{t(kind === 'sharepoint' || kind === 'teams' || kind === 'teams_meetings' ? 'web.settings.connections.excess.appRights' : 'web.settings.connections.excess.tokenRights', { rights: excess.rights.join(', ') })}</p>}
      {excess.places.length > 0 && <p>{t(FAMILY_KEYS[familyOf(kind)].writes, { places: excess.places.join(', ') })}</p>}
    </>
  )
}

export const excessOf = (c: Pick<KnowledgeConnection, 'excessRights' | 'places'>): Excess => ({ rights: c.excessRights, places: c.places.filter(writesNeedlessly).map(placeName) })

function ExcessFinding({ connection }: { connection: KnowledgeConnection }) {
  const { t } = useTranslation()
  const excess = excessOf(connection)
  if (excess.rights.length + excess.places.length === 0) return null
  return (
    <Finding tone="warning" name="excess">
      <p className="font-medium">{t('web.settings.connections.excess.title')}</p>
      <ExcessWords kind={connection.kind} excess={excess} />
      <p>{t('web.settings.connections.excess.advice')}</p>
    </Finding>
  )
}

/** SRC-6.3: where we are not told who may open files, and that the role which tells it could write. The connection works all the same. */
function ReadersFinding({ connection: c }: { connection: KnowledgeConnection }) {
  const { t } = useTranslation()
  const notes = readersNotesOf(c)
  if (!notes || c.state === 'paused') return null
  const places = (names: string[]) => ({ places: names.join(', ') })
  const missing = notes.rights.length + notes.closed.length + notes.groups.length > 0
  return (
    <Finding tone="note" name="readers">
      {missing && <p className="font-medium">{t('web.settings.connections.readers.title')}</p>}
      {notes.rights.length > 0 && <p>{t('web.settings.connections.readers.missing', { rights: notes.rights.join(', ') })}</p>}
      {notes.closed.length > 0 && <p>{t(readersClosedKey(c.kind), places(notes.closed))}</p>}
      {notes.groups.length > 0 && <p>{t(readersGroupsKey(c.kind), places(notes.groups))}</p>}
      {missing && <p>{t('web.settings.connections.readers.effect')}</p>}
      {notes.writable.length > 0 && <p>{t('web.settings.connections.readers.writable', places(notes.writable))}</p>}
    </Finding>
  )
}

/** Before a credential that can do more than read is stored: what it can do, and that the person may go back. */
export function ExcessQuestion({ kind, excess }: { kind: KnowledgeConnectionKind; excess: Excess }) {
  const { t } = useTranslation()
  return (
    <div role="alert" className="flex flex-col gap-2 rounded-md border border-info/40 bg-info-tint px-3 py-3 text-label-sm text-info [overflow-wrap:anywhere]" data-excess-question="">
      <ExcessWords kind={kind} excess={excess} />
      <p>{t('web.settings.connections.excess.question')}</p>
    </div>
  )
}

// ── what the administrator gives ─────────────────────────────────────────────

function RightRows({ rights }: { rights: ReadonlyArray<readonly [string, string]> }) {
  const { t } = useTranslation()
  return (
    <dl className="flex flex-col gap-2">
      {rights.map(([right, key]) => (
        <div key={right} data-right={right}>
          <dt className="font-mono text-caption font-medium [overflow-wrap:anywhere]">{right}</dt>
          <dd className="text-secondary">{t(key)}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Each right a connection reads with, and why it is needed. */
function readingRights(kind: KnowledgeConnectionKind): Array<readonly [string, string]> {
  const placeRight = KNOWLEDGE_CONNECTION_PLACE_RIGHTS[kind]
  return [...KNOWLEDGE_CONNECTION_RIGHTS[kind].map(right => [right, RIGHT_KEYS[right]] as const), ...(placeRight ? [[placeRight, PLACE_RIGHT_KEYS[placeRight]] as const] : [])]
}

/** Each right it takes, besides these, to be told who may open a file there. */
function readerRights(kind: KnowledgeConnectionKind): Array<readonly [string, string]> {
  const placeRight = KNOWLEDGE_READER_PLACE_RIGHTS[kind]
  return [...KNOWLEDGE_READER_RIGHTS[kind].map(right => [right, READER_RIGHT_KEYS[right]] as const), ...(placeRight ? [[placeRight, READER_PLACE_RIGHT_KEYS[placeRight]] as const] : [])]
}

/** Each right that tells who the whole company is (SRC-7). */
const companyRights = (kind: KnowledgeConnectionKind) => KNOWLEDGE_COMPANY_RIGHTS[kind].map(right => [right, COMPANY_RIGHT_KEYS[right]] as const)

/** An MCP server has no rights with names that everybody knows: what the agent does there, and with whose rights. */
const MCP_ABOUT = ['web.settings.connections.mcp.about.asks', 'web.settings.connections.mcp.about.reads', 'web.settings.connections.mcp.about.account', 'web.settings.connections.mcp.about.next'] as const
/** What a relay passes requests to: what is written in the relay's file, which nobody enters here, and the part of its guide. */
const RELAYED_ABOUT = {
  jira: {
    section: 'a-jira-in-your-network',
    about: ['web.settings.connections.jira.relay.about.file', 'web.settings.connections.jira.relay.about.token', 'web.settings.connections.jira.relay.about.requests', 'web.settings.connections.jira.next'],
  },
  space: {
    section: 'publish-to-a-confluence-in-your-network',
    about: ['web.settings.publishing.relay.about.file', 'web.settings.publishing.relay.about.token', 'web.settings.publishing.relay.about.requests'],
  },
} as const
/** SRC-10: a relay is given no right here; what it is, where it runs, and what stays with it. */
const RELAY_ABOUT = ['web.settings.connections.relay.about.program', 'web.settings.connections.relay.about.outwards', 'web.settings.connections.relay.about.credential', 'web.settings.connections.relay.about.next'] as const

/**
 * Each right with why it is needed, and the guide to send. `origin`: the address the copied link starts with. `rights` and
 * `section`: other ones than for reading, and the heading of the guide that says how to give them (SRC-17). `throughRelay`: of a Jira, or a
 * space to publish to, that a relay reaches, whose guide is a part of the relay's.
 */
export function RightsExplained({ kind: system, origin, rights, section: part, throughRelay }: { kind: KnowledgeConnectionKind; origin: string; rights?: ReadonlyArray<readonly [string, string]>; section?: string; throughRelay?: keyof typeof RELAYED_ABOUT }) {
  const { t } = useTranslation()
  const id = useId()
  const [copied, setCopied] = useState<boolean | null>(null)
  const relayed = throughRelay ? RELAYED_ABOUT[throughRelay] : null
  const [kind, section] = relayed ? ['relay' as const, relayed.section] : [system, part]
  const path = `${guidePath(CONNECTION_GUIDES[kind])}${section ? `#${section}` : ''}`
  const about = relayed ? relayed.about : kind === 'relay' ? RELAY_ABOUT : kind === 'mcp' ? MCP_ABOUT : null
  const forReaders = rights ? [] : readerRights(kind)
  const forCompany = rights ? [] : companyRights(kind)
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3 rounded-md border border-border bg-sunken p-3 text-label-sm" data-connection-rights={system}>
      <h3 id={id} className="font-semibold">{t(relayed ? 'web.settings.connections.jira.relay.aboutTitle' : kind === 'relay' ? 'web.settings.connections.relay.aboutTitle' : kind === 'mcp' ? 'web.settings.connections.mcp.aboutTitle' : 'web.settings.connections.rightsTitle')}</h3>
      {about ? (
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-secondary" data-connection-about={system}>
          {about.map(key => <li key={key}>{t(key)}</li>)}
        </ul>
      ) : <RightRows rights={rights ?? readingRights(kind)} />}
      {forReaders.length > 0 && (
        <div className="flex flex-col gap-2" data-reader-rights="">
          <h4 className="font-semibold">{t('web.settings.connections.readers.rightsTitle')}</h4>
          <p className="text-secondary">{t('web.settings.connections.readers.rightsHelp')}</p>
          <RightRows rights={forReaders} />
        </div>
      )}
      {forCompany.length > 0 && (
        <div className="flex flex-col gap-2" data-company-rights="">
          <h4 className="font-semibold">{t('web.settings.connections.readers.companyTitle')}</h4>
          <p className="text-secondary">{t('web.settings.connections.readers.companyHelp')}</p>
          <RightRows rights={forCompany} />
        </div>
      )}
      {KNOWLEDGE_KINDS_WITHOUT_READERS.includes(system) && <p data-connection-readers="">{isMeetingKind(system) ? t('web.settings.connections.meetings.readers') : t('web.settings.connections.readersNotTold', { system: t(KIND_KEYS[system]) })}</p>}
      <p>{t(kind === 'relay' ? 'web.settings.connections.relay.guideHelp' : 'web.settings.connections.guideHelp')}</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <a href={path} target="_blank" rel="noopener" className="inline-flex min-h-6 items-center gap-1.5 font-medium text-accent underline underline-offset-4" data-connection-guide="">
          {t('web.settings.connections.guideOpen')}
          <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
        </a>
        <SecondaryButton
          className="gap-1.5 !px-3 !text-label-sm"
          onClick={() => {
            const written = navigator.clipboard?.writeText(`${origin}${path}`) ?? Promise.reject(new Error('no clipboard'))
            written.then(() => setCopied(true), () => setCopied(false))
          }}
        >
          <Copy aria-hidden="true" className="size-4 shrink-0" />
          {t('web.settings.connections.guideCopy')}
        </SecondaryButton>
        <span role="status">{copied === null ? '' : copied ? t('web.settings.connections.guideCopied') : t('web.settings.connections.guideNotCopied', { address: `${origin}${path}` })}</span>
      </div>
    </section>
  )
}

/** The text that the app in Slack is made from, to be sent to the person who makes it: it has the address of this Nexgile in it. */
export function SlackAppText({ origin }: { origin: string }) {
  const { t } = useTranslation()
  const id = useId()
  const [copied, setCopied] = useState<boolean | null>(null)
  const text = slackManifest(origin)
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col items-start gap-2 text-label-sm" data-slack-app="">
      <h3 id={id} className="font-semibold">{t('web.settings.connections.slack.manifest')}</h3>
      <p className="text-secondary">{t('web.settings.connections.slack.manifestHelp')}</p>
      {/* it scrolls, so the keyboard has to reach it */}
      <pre tabIndex={0} role="region" aria-labelledby={id} className="max-h-40 w-full overflow-auto rounded-md border border-border bg-sunken p-3 font-mono text-caption">{text}</pre>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <SecondaryButton
          className="gap-1.5 !px-3 !text-label-sm"
          onClick={() => {
            const written = navigator.clipboard?.writeText(text) ?? Promise.reject(new Error('no clipboard'))
            written.then(() => setCopied(true), () => setCopied(false))
          }}
        >
          <Copy aria-hidden="true" className="size-4 shrink-0" />
          {t('web.settings.connections.slack.manifestCopy')}
        </SecondaryButton>
        <span role="status">{copied === null ? '' : t(copied ? 'web.common.valueCopied' : 'web.common.valueNotCopied')}</span>
      </div>
    </section>
  )
}

/**
 * What a company's IT needs from here for Teams: the address that its bot sends to, and the app that it uploads. The app names the
 * bot by the application's ID (`clientId`), so there is none to download before that is known. `again`: Teams is connected already.
 */
export function TeamsAppParts({ origin, clientId, again = false }: { origin: string; clientId: string; again?: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const [told, setTold] = useState<{ file: string } | 'failed' | 'noId' | null>(null)
  const known = isAppId(clientId)
  async function download() {
    if (!known) return setTold('noId')
    try {
      const { TEAMS_APP_FILE: file, teamsApp } = await import('./teams-app')
      saveBlobAs(new Blob([teamsApp(origin, clientId) as BlobPart], { type: 'application/zip' }), file)
      setTold({ file })
    } catch {
      setTold('failed')
    }
  }
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col items-start gap-2 text-label-sm" data-teams-app="">
      <h3 id={id} className="font-semibold">{t('web.settings.connections.teams.app')}</h3>
      <p className="text-secondary">{t(again ? 'web.settings.connections.teams.appAgain' : 'web.settings.connections.teams.appHelp')}</p>
      <div className="w-full min-w-0">
        <ToldValues>
          <ToldValue name="endpoint" label={t('web.settings.connections.teams.endpoint')} value={`${origin}${TEAMS_WEBHOOK_PATH}`} copy />
        </ToldValues>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <SecondaryButton className="gap-1.5 !px-3 !text-label-sm" onClick={() => void download()} data-teams-download="">
          <Download aria-hidden="true" className="size-4 shrink-0" />
          {t('web.settings.connections.teams.download')}
        </SecondaryButton>
        <span role="status">
          {told === 'failed' && t('web.settings.connections.teams.downloadFailed')}
          {told === 'noId' && !known && t('web.settings.connections.teams.downloadNoId')}
          {typeof told === 'object' && told && t('web.settings.connections.teams.downloaded', told)}
        </span>
      </div>
    </section>
  )
}

/** Where the company's IT has Teams, Zoom or Google send people back to after they signed in there. */
export function MeetingsRedirect({ origin }: { origin: string }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col items-start gap-2 text-label-sm" data-meetings-redirect="">
      <h3 id={id} className="font-semibold">{t('web.settings.connections.meetings.app')}</h3>
      <p className="text-secondary">{t('web.settings.connections.meetings.appHelp')}</p>
      <div className="w-full min-w-0">
        <ToldValues>
          <ToldValue name="redirect" label={t('web.settings.connections.mcp.redirect')} value={`${origin}${SYSTEM_CALLBACK_PATH}`} copy />
        </ToldValues>
      </div>
    </section>
  )
}

// ── the form ─────────────────────────────────────────────────────────────────

/** The form's state, as `useCheckedForm` gives it. */
export type FormFieldsProps = FieldsOf<ConnectionForm, ConnectionField>

/** `relays`: whether a relay can be connected (SRC-10), `chats`: whether threads can be saved from a chat (SRC-13), `systems`: whether another system can be asked over MCP, `meetings`: whether meetings can arrive (KNW-6); false while that is switched off. */
/** `arrives`: whether a chat or a place of meetings is on, which each is by itself. `linear`: whether that is connected as a tracker (DOR-8). */
export function KindChoice({ kind, busy, relays, systems, linear, arrives, onPick }: { kind: KnowledgeConnectionKind; busy: boolean; relays: boolean; systems: boolean; linear: boolean; arrives(kind: KnowledgeConnectionKind): boolean; onPick(kind: KnowledgeConnectionKind): void }) {
  const { t } = useTranslation()
  return <Choice legend={t('web.settings.connections.form.kind')} name="kind" value={kind} busy={busy} onPick={onPick} options={KNOWLEDGE_CONNECTION_KINDS.filter(value => (value !== 'relay' || relays) && (value !== 'mcp' || systems) && (value !== 'linear' || linear) && (!(isChatKind(value) || isMeetingKind(value)) || arrives(value))).map(value => ({ value, label: t(KIND_KEYS[value]) }))} />
}

export function NameField(props: FormFieldsProps) {
  const { t } = useTranslation()
  const field = useLine(props)
  return field('name', t('web.settings.connections.form.name'), { hint: t(props.form.kind === 'mcp' ? 'web.settings.connections.mcp.nameHint' : isTrackerKind(props.form.kind) ? 'web.settings.connections.form.nameHintTickets' : 'web.settings.connections.form.nameHint'), maxLength: KNOWLEDGE_CONNECTION_LIMITS.nameChars })
}

/** Where the system is, and for SharePoint and Teams the app in it; nothing for Google Drive, Notion, Linear, Figma and Slack, which have one address, and for a relay, which knows its own; for the meetings of Teams the tenant. In Azure DevOps the app is one of the ways to sign in, so it stands with them (`CredentialFields`). */
export function AddressFields(props: FormFieldsProps) {
  const { t } = useTranslation()
  const field = useLine(props)
  if (isThroughRelay(props.form)) return null
  if (hasAddress(props.form.kind)) {
    const words = ADDRESS_WORDS[props.form.kind]
    return field('address', t('web.settings.connections.form.address'), {
      hint: t(words.hint),
      placeholder: words.example,
      type: 'url',
      maxLength: KNOWLEDGE_CONNECTION_LIMITS.addressChars,
    })
  }
  if (props.form.kind === 'teams_meetings') return <TenantField {...props} />
  return props.form.kind === 'sharepoint' || props.form.kind === 'teams' ? <AppFields {...props} /> : null
}

function TenantField(props: FormFieldsProps) {
  const { t } = useTranslation()
  const field = useLine(props)
  return field('tenant', t('web.settings.connections.form.tenant'), { hint: t('web.settings.connections.form.tenantHint'), mono: true })
}

/** The tenant of an app of Microsoft Entra ID, and its id there. */
function AppFields(props: FormFieldsProps) {
  return (
    <>
      <TenantField {...props} />
      <ClientIdField {...props} />
    </>
  )
}

/** What the client that people sign in with is called where it was made. */
export const MEETINGS_LABELS: Readonly<Record<MeetingConnectionKind, { clientId: string; secret: string }>> = {
  teams_meetings: { clientId: 'web.settings.connections.form.clientId', secret: 'web.settings.connections.form.secret' },
  zoom_meetings: { clientId: 'web.settings.connections.meetings.clientId', secret: 'web.settings.connections.meetings.clientSecret' },
  google_meet: { clientId: 'web.settings.connections.meetings.clientId', secret: 'web.settings.connections.meetings.clientSecret' },
}
/** The same with where IT finds it, for the form. */
const MEETINGS_HINTS: Readonly<Record<MeetingConnectionKind, { clientId: string; secret: string }>> = {
  teams_meetings: { clientId: 'web.settings.connections.form.clientIdHint', secret: 'web.settings.connections.form.secretHint' },
  zoom_meetings: { clientId: 'web.settings.connections.meetings.zoomIdHint', secret: 'web.settings.connections.meetings.zoomSecretHint' },
  google_meet: { clientId: 'web.settings.connections.meetings.googleIdHint', secret: 'web.settings.connections.meetings.googleSecretHint' },
}

/** The client that people sign in with where their meetings are: the company's IT made it. */
function MeetingsClient({ kind, ...props }: FormFieldsProps & { kind: MeetingConnectionKind }) {
  const { t } = useTranslation()
  const field = useLine(props)
  return (
    <>
      {field('clientId', t(MEETINGS_LABELS[kind].clientId), { mono: true, maxLength: 500, hint: t(MEETINGS_HINTS[kind].clientId) })}
      {field('secret', t(MEETINGS_LABELS[kind].secret), { type: 'password', mono: true, hint: t(MEETINGS_HINTS[kind].secret) })}
    </>
  )
}

/** An app of Linear, which the company made in its own workspace. */
function LinearAppFields(props: FormFieldsProps) {
  const { t } = useTranslation()
  const field = useLine(props)
  return (
    <>
      {field('clientId', t(LINEAR_APP_LABELS.clientId), { mono: true, maxLength: KNOWLEDGE_CONNECTION_LIMITS.clientIdChars, hint: t('web.settings.connections.linear.clientIdHint') })}
      {field('secret', t(LINEAR_APP_LABELS.secret), { type: 'password', mono: true, hint: t('web.settings.connections.linear.secretHint') })}
    </>
  )
}
/** What Linear calls them; the credential of a person is a key there. */
export const LINEAR_APP_LABELS = { clientId: 'web.settings.connections.meetings.clientId', secret: 'web.settings.connections.meetings.clientSecret', token: 'web.settings.connections.linear.key' } as const

/** The app's id. */
export function ClientIdField(props: FormFieldsProps) {
  const { t } = useTranslation()
  const field = useLine(props)
  return field('clientId', t('web.settings.connections.form.clientId'), { hint: t('web.settings.connections.form.clientIdHint'), mono: true })
}

/**
 * The file of a service account's key, chosen or pasted. It is read in this browser, and what is too large for one is not
 * read at all: the field then says that this is not such a file.
 */
function KeyFileField(props: FormFieldsProps) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const { busy, onChange, onLeave } = props
  async function take(file: File | undefined) {
    if (!file) return
    onChange({ keyFile: file.size > KNOWLEDGE_CONNECTION_LIMITS.keyFileChars ? file.name : await file.text().catch(() => file.name) })
    onLeave('keyFile')
  }
  return (
    <div className="flex flex-col items-start gap-2 [&>:first-child]:w-full">
      <TextArea {...props} field="keyFile" isSecret rows={5} label={t('web.settings.connections.google.key')} hint={t('web.settings.connections.google.keyHint')} />
      <SecondaryButton className={SMALL_BUTTON} disabled={busy} onClick={() => input.current?.click()} data-connection-key-choose="">
        {t('web.settings.connections.google.keyChoose')}
      </SecondaryButton>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          void take(event.target.files?.[0])
          // the same file can be chosen again after it was changed
          event.target.value = ''
        }}
        data-connection-key-file=""
      />
    </div>
  )
}

/** The ways to sign in: where a person's token is one of them, each with what speaks for it. */
const PROOF_KEYS: Readonly<Record<Proof, { label: string; long: string; hint: string }>> = {
  certificate: { label: 'web.settings.connections.credential.certificate', long: 'web.settings.git.azure.method.certificate', hint: 'web.settings.git.azure.method.certificateHint' },
  secret: { label: 'web.settings.connections.credential.secret', long: 'web.settings.git.azure.method.secret', hint: 'web.settings.git.azure.method.secretHint' },
  token: { label: 'web.settings.connections.credential.token', long: 'web.settings.git.azure.method.token', hint: 'web.settings.git.azure.method.tokenHint' },
  open: { label: 'web.settings.connections.credential.open', long: 'web.settings.connections.mcp.method.open', hint: 'web.settings.connections.mcp.method.openHint' },
  people: { label: 'web.settings.connections.credential.people', long: 'web.settings.connections.mcp.method.people', hint: 'web.settings.connections.mcp.method.peopleHint' },
}
/** The same for an MCP server, where the token is one account's. */
/** And for Linear, whose app only the company's own workspace has. */
const LINEAR_KEYS: Partial<typeof PROOF_KEYS> = {
  secret: { label: 'web.settings.connections.credential.secret', long: 'web.settings.connections.linear.method.app', hint: 'web.settings.connections.linear.method.appHint' },
  token: { label: 'web.settings.connections.credential.token', long: 'web.settings.connections.linear.method.key', hint: 'web.settings.connections.linear.method.keyHint' },
}
const MCP_TOKEN_KEYS = { label: 'web.settings.connections.credential.token', long: 'web.settings.connections.mcp.method.token', hint: 'web.settings.connections.mcp.method.tokenHint' } as const

/**
 * Where each person signs in, Nexgile makes itself known there by itself. Not every system lets it: then the company's IT registers
 * it with the address below, and what they get for that is entered here. The part is closed until it is needed.
 */
function RegisteredClient({ origin, ...props }: FormFieldsProps & { origin: string }) {
  const { t } = useTranslation()
  const field = useLine(props)
  const [isOpen, setOpen] = useState(false)
  const { form, problems } = props
  const isNeeded = [form.clientId, form.secret, problems.clientId, problems.secret].some(Boolean)
  return (
    <details open={isOpen || isNeeded} onToggle={event => setOpen(event.currentTarget.open)} className="rounded-md border border-border px-3 py-2 text-label-sm" data-connection-client="">
      <summary className="cursor-pointer font-medium">{t('web.settings.connections.mcp.client')}</summary>
      <div className="flex flex-col gap-4 pb-1 pt-3">
        <p className="text-secondary">{t('web.settings.connections.mcp.clientHelp')}</p>
        <ToldValues>
          <ToldValue name="redirect" label={t('web.settings.connections.mcp.redirect')} value={`${origin}${SYSTEM_CALLBACK_PATH}`} copy />
        </ToldValues>
        {field('clientId', t('web.settings.connections.mcp.clientId'), { mono: true, maxLength: 500, hint: t('web.settings.connections.mcp.clientIdHint') })}
        {field('secret', t('web.settings.connections.mcp.clientSecret'), { type: 'password', mono: true, hint: t('web.settings.connections.mcp.clientSecretHint') })}
      </div>
    </details>
  )
}

/**
 * The secret, the certificate with its key, the token, or the key file; what is typed is never shown again.
 * `tokenHint` and `endsHint`: other words under the two, where the credential is not the one that reads (JSY-2.2).
 * `toPublish`: it only writes (SRC-17). `keeps`: what a connection signs in with whose credential is replaced; an app stays
 * an app, and a token a token. `origin`: the address of this Nexgile, where people come back to after they signed in elsewhere.
 */
export function CredentialFields(props: FormFieldsProps & { tokenHint?: string; endsHint?: string; toPublish?: boolean; keeps?: KnowledgeConnection['credential']; origin?: string }) {
  const { t } = useTranslation()
  const field = useLine(props)
  const { form, busy, keeps, onChange } = props
  if (form.kind === 'relay' || isThroughRelay(form)) return null
  const way = signsInWith(form)
  const all = PROOFS_OF[form.kind] ?? []
  const isMcp = form.kind === 'mcp'
  const proofs = keeps === undefined || isMcp ? all : all.filter(proof => (proof === 'token') === (keeps === 'token'))
  const isLinear = form.kind === 'linear'
  const keysOf = (proof: Proof) => (isMcp && proof === 'token' ? MCP_TOKEN_KEYS : ((isLinear && LINEAR_KEYS[proof]) || PROOF_KEYS[proof]))
  const long = proofs.includes('token')
  return (
    <>
      {proofs.length > 1 && (
        <Choice
          legend={t(isMcp ? 'web.settings.connections.mcp.method.legend' : long ? 'web.settings.git.azure.method.legend' : 'web.settings.connections.form.proof')}
          name="proof"
          value={form.proof}
          busy={busy}
          onPick={proof => onChange({ proof, ...(isMcp ? { secret: '' } : {}) })}
          options={proofs.map(proof => (long ? { value: proof, label: t(keysOf(proof).long), hint: t(keysOf(proof).hint) } : { value: proof, label: t(keysOf(proof).label) }))}
        />
      )}
      {form.kind === 'azure_devops' && isApp(form) && (keeps === undefined ? <AppFields {...props} /> : <ClientIdField {...props} />)}
      {isMeetingKind(form.kind) && <MeetingsClient {...props} kind={form.kind} />}
      {isMcp && way === 'people' && <RegisteredClient {...props} origin={props.origin ?? ''} />}
      {way === 'key' && <KeyFileField {...props} />}
      {isLinearApp(form) && <LinearAppFields {...props} />}
      {way === 'token' && field('token', t(isLinear ? LINEAR_APP_LABELS.token : 'web.settings.connections.form.token'), { type: 'password', mono: true, hint: props.tokenHint ?? t(tokenHint(form.kind)) })}
      {form.kind === 'slack' && field('signingSecret', t('web.settings.connections.slack.signingSecret'), { type: 'password', mono: true, hint: t('web.settings.connections.slack.signingSecretHint') })}
      {isMcp && way === 'token' && field('header', t('web.settings.connections.mcp.header'), { mono: true, placeholder: 'Authorization', maxLength: 64, hint: t('web.settings.connections.mcp.headerHint') })}
      {way === 'secret' && !isLinear && field('secret', t('web.settings.connections.form.secret'), { type: 'password', mono: true, hint: t('web.settings.connections.form.secretHint') })}
      {/* it finds the people who read a page: an account that only publishes (SRC-17) needs none */}
      {form.kind === 'confluence_cloud' && !props.toPublish && field('organisationKey', t('web.settings.connections.form.organisationKey'), { type: 'password', mono: true, hint: t('web.settings.connections.form.organisationKeyHint') })}
      {way === 'certificate' && (
        <>
          <TextArea {...props} field="certificate" rows={4} label={t('web.settings.connections.form.certificate')} hint={t('web.settings.connections.form.certificateHint')} />
          <TextArea {...props} field="privateKey" isSecret rows={4} label={t('web.settings.connections.form.privateKey')} hint={t('web.settings.connections.form.privateKeyHint')} />
        </>
      )}
      {way !== 'certificate' && way !== 'open' && (way !== 'people' || isMeetingKind(form.kind)) && field('ends', t('web.settings.connections.form.ends'), { type: 'date', hint: props.endsHint ?? t(endsHint(form.kind)), min: firstExpiryDay(new Date()) })}
    </>
  )
}

export function PlacesField(props: FormFieldsProps) {
  const { t } = useTranslation()
  if (!hasPlaces(props.form.kind)) return null
  const words = FAMILY_KEYS[familyOf(props.form.kind)]
  return (
    <TextArea
      {...props}
      field="places"
      rows={3}
      label={t(words.places)}
      hint={t(isThroughRelay(props.form) ? 'web.settings.connections.jira.relay.projectsHint' : words.placesHint)}
    />
  )
}

// ── removing ─────────────────────────────────────────────────────────────────

/** What happens to the copies; nothing is picked beforehand. Without a copy there is nothing to ask. */
export function CopiesQuestion({ kind, files, value, busy, onPick }: { kind: KnowledgeConnectionKind; files: number; value: 'keep' | 'delete' | null; busy: boolean; onPick(value: 'keep' | 'delete'): void }) {
  const { t } = useTranslation()
  const words = FAMILY_KEYS[familyOf(kind)]
  const number = formatNumber(files)
  if (files === 0) return <p className="text-label-sm" data-copies-none="">{t(words.removeNone)}</p>
  return (
    <Choice
      legend={t(words.removeQuestion, { count: files, number })}
      name="copies"
      value={value}
      busy={busy}
      onPick={onPick}
      options={[
        { value: 'keep', label: t('web.settings.connections.removeKeep'), hint: t('web.settings.connections.removeKeepHint') },
        { value: 'delete', label: t(words.removeDelete, { count: files, number }), hint: t('web.settings.connections.removeDeleteHint') },
      ]}
    />
  )
}
