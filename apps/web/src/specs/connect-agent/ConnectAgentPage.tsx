/**
 * Connect a coding agent, `/o/:orgSlug/specs/connect-agent` (HND-04 step 4): how to connect Claude Code, Cursor, VS
 * Code with Copilot, Codex and six other agents to the Specs MCP endpoint, with the snippet for this cloud's address
 * (`connectSnippets`, the guide's one source), **Copy**, where the snippet goes, the steps with the test prompt, the
 * sign-in note, and "Use an API token instead" (the token form, which reads `NEXGILE_TOKEN`, or Cursor's
 * `NEXGILE_MCP_AUTH`, from the environment and links to the API tokens page). Under the snippet: "Verified with …"
 * from the verification record, or "Not verified yet", and "Last connected" from the person's grants
 * (`GET /api/v1/me/oauth-grants`, read again on focus and every 30 s, so a client that just signed in shows within a
 * minute).
 *
 * CAG-2: under the setup, the `nexgile-work-item` skill as a zip (made in the browser from the files the Skills
 * Library is seeded with) and the selected agent's steps to install it (`skillInstall`).
 *
 * Linked from the Specs home and from each work item ("Work on this in your editor"). The organisation does not change
 * the snippets: a token or grant is the person's, and a token belongs to the organisation it was made in.
 */
import { useCallback, useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Copy, Download, ExternalLink, Library, ShieldCheck, Terminal } from 'lucide-react'
import type { OAuthGrantItem, PlatformClient } from '@nexgile/platform-client'
import { CONNECT_TOKEN_ENV, hasTokenForm, skillInstall, WORK_ITEM_SKILL_FOLDER, WORK_ITEM_SKILL_ZIP, type CodingClient, type ConnectSnippet } from '@nexgile/platform-client/connect-snippets'
import { formatRelative } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { saveBlobAs } from '../../settings/audit-export'
import { isHandledBySession } from '../../shell/errors'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useNow } from '../../shell/use-now'
import { ShellLink } from '../components/parts'
import { SPECS_FIELD, SpecsScreen, SpecsSectionHeading } from '../components/SpecsScreen'
import { copyText } from '../components/copy-text'
import { SPECS_SECTION } from '../components/specs-styles'
import { SpecsSearchBar } from '../search/SearchBox'
import { DEFAULT_CLIENT, formOf, isCodingClient, lastConnectedGrant, mcpUrlOf, skillReferenceCount, skillStepValues, snippetsFor, stepValues, verifiedLine, workItemSkillZip } from './connect-agent-model'

/** Where the person makes a personal API token (WEB-15's account tab). */
export const API_TOKENS_PAGE = '/account/api-tokens'
/** Where the person sees and revokes the apps they signed in to (HND-06). */
export const CONNECTED_APPS_PAGE = '/account/connected-apps'

const REFRESH_MS = 30_000

/** Where the snippet goes, by its placement's scope (keys named in full for the i18n lints). */
const WHERE_KEYS = { project: 'specs.connectAgent.where.project', user: 'specs.connectAgent.where.user', command: 'specs.connectAgent.where.command' } as const
/** The snippet's label, by its format. */
const FORMAT_KEYS = { json: 'specs.connectAgent.format.json', toml: 'specs.connectAgent.format.toml', shell: 'specs.connectAgent.format.shell' } as const

export interface ConnectAgentViewProps {
  orgSlug: string
  search?: ReactNode
  mcpUrl: string
  /** `YYYY-MM-DD`: which verification rows are recent enough. */
  today: string
  now: number
  client: CodingClient
  wantsToken: boolean
  /** null while loading or when they could not be read. */
  grants: readonly OAuthGrantItem[] | null | undefined
  copied: 'yes' | 'no' | null
  /** CAG-2: whether the skill's download started (null before the first press). */
  skillDownload?: 'yes' | 'no' | null
  onClient(client: CodingClient): void
  onToken(wantsToken: boolean): void
  onCopy(text: string): void
  onDownloadSkill?(): void
}

/** The page without its data hooks (unit tests render it with `react-dom/server`). */
export function ConnectAgentView({ orgSlug, search, mcpUrl, today, now, client, wantsToken, grants, copied, skillDownload = null, onClient, onToken, onCopy, onDownloadSkill }: ConnectAgentViewProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const all = useMemo(() => snippetsFor(mcpUrl, today), [mcpUrl, today])
  const auth = formOf(client, wantsToken)
  const snippet = (auth === 'token' ? all.token : all.oauth).find((s) => s.client === client)!
  const required = all.oauth.filter((s) => s.required)
  const others = all.oauth.filter((s) => !s.required)
  const tokenPossible = hasTokenForm(client)
  const verified = verifiedLine(snippet, i18n.language || undefined)
  const grant = grants ? lastConnectedGrant(grants, client) : null
  const values = stepValues(snippet)
  const install = skillInstall(client)
  const skillValues = skillStepValues(install)
  const option = (s: ConnectSnippet) => (
    <option key={s.client} value={s.client}>
      {s.displayName}
    </option>
  )
  return (
    <SpecsScreen orgSlug={orgSlug} title={t('specs.connectAgent.title')} description={t('specs.connectAgent.intro')} search={search} data-connect-agent-page="">
      <div className={SPECS_SECTION}>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-label-sm">
          <span className="font-medium">{t('specs.connectAgent.serverAddress')}</span>
          <code className="rounded-md bg-sunken px-2 py-1 font-mono [overflow-wrap:anywhere]" data-connect-agent-url="">{mcpUrl}</code>
        </p>
        <div className="flex flex-col gap-3 border-t border-border pt-3 sm:flex-row sm:items-end sm:gap-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-client`} className="text-label-sm font-medium">{t('specs.connectAgent.clientLabel')}</label>
            <select
              id={`${id}-client`}
              value={client}
              onChange={(event) => isCodingClient(event.target.value) && onClient(event.target.value)}
              className={`${SPECS_FIELD} sm:min-w-56`}
              data-connect-agent-client=""
            >
              <optgroup label={t('specs.connectAgent.groupRequired')}>{required.map(option)}</optgroup>
              <optgroup label={t('specs.connectAgent.groupOther')}>{others.map(option)}</optgroup>
            </select>
          </div>
          <label className="flex min-h-11 items-center gap-2.5 rounded-lg border border-border px-3 text-label-sm">
            <input
              type="checkbox"
              role="switch"
              checked={auth === 'token'}
              disabled={!tokenPossible}
              aria-describedby={tokenPossible ? undefined : `${id}-no-token`}
              onChange={(event) => onToken(event.target.checked)}
              className="size-4 shrink-0 accent-accent-solid"
              data-connect-agent-token-switch=""
            />
            {t('specs.connectAgent.useToken')}
          </label>
        </div>
        {!tokenPossible && (
          <p id={`${id}-no-token`} className="text-label-sm text-muted-foreground" data-connect-agent-no-token="">
            {t('specs.connectAgent.noTokenForm', { client: snippet.displayName })}
          </p>
        )}
      </div>

      <section aria-labelledby={`${id}-setup`} className={`${SPECS_SECTION} wrap-anywhere`} data-connect-agent-setup={`${client}:${auth}`}>
        <SpecsSectionHeading id={`${id}-setup`} icon={Terminal}>
          {t('specs.connectAgent.setupHeading', { client: snippet.displayName })}
        </SpecsSectionHeading>
        <p className="text-label-sm text-foreground/80" data-connect-agent-signin="">
          {auth === 'token' ? t('specs.connectAgent.tokenNote', { env: snippet.tokenEnv ?? CONNECT_TOKEN_ENV }) : t('specs.connectAgent.oauthNote')}
          {auth === 'token' && (
            <>
              {' '}
              <ShellLink href={API_TOKENS_PAGE} className="font-medium text-accent" data-connect-agent-tokens-link="">{t('specs.connectAgent.tokensLink')}</ShellLink>
            </>
          )}
        </p>
        <p className="text-label-sm" data-connect-agent-where={snippet.placement.scope}>
          {t(WHERE_KEYS[snippet.placement.scope], { path: snippet.placement.path ?? '' })}
        </p>
        <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-sunken p-3 sm:p-4">
          <div className="flex items-center justify-between gap-2">
            <span id={`${id}-snippet-label`} className="text-label-sm font-medium">{t(FORMAT_KEYS[snippet.format])}</span>
            <SecondaryButton className="min-h-9 gap-2" onClick={() => onCopy(snippet.text)} aria-describedby={`${id}-copied`} data-connect-agent-copy="">
              <Copy aria-hidden="true" className="size-4" />
              {t('specs.connectAgent.copy')}
            </SecondaryButton>
          </div>
          <pre
            aria-labelledby={`${id}-snippet-label`}
            tabIndex={0}
            className="min-w-0 overflow-x-auto whitespace-pre rounded-lg border border-border bg-background p-3 font-mono text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            data-connect-agent-snippet=""
          >
            <code>{snippet.text}</code>
          </pre>
          <p id={`${id}-copied`} role="status" aria-live="polite" data-press-result="" className="text-label-sm text-muted-foreground empty:sr-only" data-connect-agent-copied={copied ?? ''}>
            {copied === 'yes' ? t('specs.connectAgent.copied') : copied === 'no' ? t('specs.connectAgent.copyFailed') : ''}
          </p>
        </div>
        <ol className="flex list-decimal flex-col gap-2 ps-5 text-label-sm leading-relaxed marker:font-semibold marker:text-accent" data-connect-agent-steps="">
          {snippet.steps.map((key) => (
            <li key={key}>{t(key, values)}</li>
          ))}
        </ol>
        <p className="text-label-sm text-foreground/70" data-connect-agent-verified={snippet.verified ? 'yes' : 'no'}>
          {t(verified.key, verified.values)}
          {snippet.proposed && <> {t('specs.connectAgent.proposed')}</>}{' '}
          <a href={snippet.docsUrl} target="_blank" rel="noreferrer noopener" className="inline-flex max-w-full items-center gap-1.5 rounded-md font-medium text-accent hover:bg-accent-tint">
            {t('specs.connectAgent.docsLink', { client: snippet.displayName })}
            <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
          </a>
        </p>
        <p className="text-label-sm" data-answer-waits={auth !== 'token' && grants === undefined ? '' : undefined} data-connect-agent-last={auth === 'token' ? 'token' : grant ? 'yes' : grants ? 'never' : 'unknown'}>
          {auth === 'token' ? (
            // The grants are browser sign-ins: a client that uses a token has none, and "has not connected yet" would be wrong.
            <>
              {t('specs.connectAgent.tokenLastUsed')}{' '}
              <ShellLink href={API_TOKENS_PAGE} className="font-medium text-accent">{t('specs.connectAgent.apiTokensLink')}</ShellLink>
            </>
          ) : grant ? (
            <>
              {t('specs.connectAgent.lastConnected', { app: grant.client.name, when: formatRelative(grant.lastUsedAt ?? grant.createdAt, now, { locale: i18n.language || undefined }) })}{' '}
              <ShellLink href={CONNECTED_APPS_PAGE} className="font-medium text-accent">{t('specs.connectAgent.connectedAppsLink')}</ShellLink>
            </>
          ) : grants ? (
            t('specs.connectAgent.neverConnected', { client: snippet.displayName })
          ) : null}
        </p>
      </section>

      <section aria-labelledby={`${id}-skill`} className={`${SPECS_SECTION} wrap-anywhere`} data-connect-agent-skill={client}>
        <SpecsSectionHeading id={`${id}-skill`} icon={Library}>
          {t('specs.connectAgent.skill.heading')}
        </SpecsSectionHeading>
        <div className="grid min-w-0 gap-4 lg:grid-cols-2 lg:gap-6">
          <div className="flex min-w-0 flex-col gap-3 text-label-sm leading-relaxed">
            <p className="text-label-sm text-foreground/80">{t('specs.connectAgent.skill.intro', { folder: WORK_ITEM_SKILL_FOLDER })}</p>
            <p className="text-label-sm text-foreground/80">{t('specs.connectAgent.skill.library')}</p>
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-sunken p-3">
              <SecondaryButton className="min-h-9 gap-2 text-label-sm" onClick={() => onDownloadSkill?.()} aria-describedby={`${id}-skill-contents ${id}-skill-status`} data-connect-agent-skill-download="">
                <Download aria-hidden="true" className="size-4 shrink-0" />
                {t('specs.connectAgent.skill.download')}
              </SecondaryButton>
              <span id={`${id}-skill-contents`} className="text-label-sm text-foreground/70">{t('specs.connectAgent.skill.contents', { folder: WORK_ITEM_SKILL_FOLDER, count: skillReferenceCount() })}</span>
            </div>
            <p id={`${id}-skill-status`} role="status" aria-live="polite" className="text-label-sm text-muted-foreground empty:sr-only" data-connect-agent-skill-status={skillDownload ?? ''}>
              {skillDownload === 'yes' ? t('specs.connectAgent.skill.downloaded', { file: WORK_ITEM_SKILL_ZIP }) : skillDownload === 'no' ? t('specs.connectAgent.skill.downloadFailed') : ''}
            </p>
          </div>
          <div className="flex min-w-0 flex-col gap-3 border-t border-border pt-4 lg:border-s lg:border-t-0 lg:ps-6 lg:pt-0">
            <h3 className="text-label font-semibold">{t('specs.connectAgent.skill.installHeading', { client: install.displayName })}</h3>
            <ol className="flex list-decimal flex-col gap-2 ps-5 text-label-sm leading-relaxed marker:font-semibold marker:text-accent" data-connect-agent-skill-steps="">
              {install.steps.map((key) => (
                <li key={key}>{t(key, skillValues)}</li>
              ))}
            </ol>
            <a href={install.docsUrl} target="_blank" rel="noreferrer noopener" className="inline-flex w-fit max-w-full items-center gap-1.5 rounded-md text-label-sm font-medium text-accent hover:bg-accent-tint" data-connect-agent-skill-docs="">
              {t('specs.connectAgent.skill.docsLink', { client: install.displayName })}
              <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
            </a>
          </div>
        </div>
      </section>

      <section aria-labelledby={`${id}-cannot`} className={SPECS_SECTION}>
        <SpecsSectionHeading id={`${id}-cannot`} icon={ShieldCheck}>{t('specs.connectAgent.limitsHeading')}</SpecsSectionHeading>
        <p className="text-label-sm leading-relaxed text-muted-foreground">{t('specs.connectAgent.limits')}</p>
      </section>
    </SpecsScreen>
  )
}

/** `?client=<id>` and `?token=1` keep the person's choice in the address, so a link can open one client's setup. */
function readChoice(): { client: CodingClient; wantsToken: boolean } {
  const params = typeof location === 'undefined' ? new URLSearchParams() : new URLSearchParams(location.search)
  const client = params.get('client')
  return { client: isCodingClient(client) ? client : DEFAULT_CLIENT, wantsToken: params.get('token') === '1' }
}

function writeChoice(client: CodingClient, wantsToken: boolean): void {
  if (typeof history === 'undefined') return
  const url = new URL(location.href)
  url.searchParams.set('client', client)
  if (wantsToken) url.searchParams.set('token', '1')
  else url.searchParams.delete('token')
  history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`)
}

export default function ConnectAgentPage({ client: api = platform }: { client?: Pick<PlatformClient, 'call'> }) {
  const org = useCurrentOrg()
  const [choice, setChoice] = useState(readChoice)
  const [resource, setResource] = useState<string | null>(null)
  /** `null`: they were not read. `undefined`: they are on the way. */
  const [grants, setGrants] = useState<readonly OAuthGrantItem[] | null>()
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null)
  const [skillDownload, setSkillDownload] = useState<'yes' | 'no' | null>(null)
  const [now, setNow] = useNow()

  useEffect(() => {
    let live = true
    api.call('oauth.resourceMetadataMcp', {}).then(
      (doc) => live && setResource(doc.resource),
      () => {},
    )
    return () => {
      live = false
    }
  }, [api])

  const loadGrants = useCallback(async () => {
    try {
      const list = await api.call('me.oauthGrants.list', {})
      setGrants(list.grants)
    } catch (error) {
      // the session's own refusals sign the tab in again; anything else leaves the line out
      if (!isHandledBySession(error)) setGrants(null)
    }
    setNow(serverNow())
  }, [api, setNow])

  useEffect(() => {
    void loadGrants()
    const timer = setInterval(() => void loadGrants(), REFRESH_MS)
    const onFocus = () => void loadGrants()
    window.addEventListener('focus', onFocus)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [loadGrants])

  const change = (next: { client: CodingClient; wantsToken: boolean }) => {
    setChoice(next)
    setCopied(null)
    writeChoice(next.client, next.wantsToken)
  }

  async function copy(text: string) {
    try {
      await copyText(text)
      setCopied('yes')
    } catch {
      setCopied('no')
    }
  }

  // CAG-2: the zip is made here from the same files the Skills Library is seeded with; nothing is fetched
  function downloadSkill() {
    try {
      const bytes = workItemSkillZip()
      saveBlobAs(new Blob([bytes as BlobPart], { type: 'application/zip' }), WORK_ITEM_SKILL_ZIP)
      setSkillDownload('yes')
    } catch {
      setSkillDownload('no')
    }
  }

  const mcpUrl = mcpUrlOf(resource, location.origin)
  return (
    <ConnectAgentView
      orgSlug={org.slug}
      search={<SpecsSearchBar embedded />}
      mcpUrl={mcpUrl}
      today={new Date(now).toISOString().slice(0, 10)}
      now={now}
      client={choice.client}
      wantsToken={choice.wantsToken}
      grants={grants}
      copied={copied}
      skillDownload={skillDownload}
      onClient={(client) => change({ client, wantsToken: choice.wantsToken })}
      onToken={(wantsToken) => change({ client: choice.client, wantsToken })}
      onCopy={(text) => void copy(text)}
      onDownloadSkill={downloadSkill}
    />
  )
}
