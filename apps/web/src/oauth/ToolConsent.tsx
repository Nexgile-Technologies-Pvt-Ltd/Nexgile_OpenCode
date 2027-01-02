/**
 * Another AI tool asks to start and follow threads of Cowork (DOR-3, #2308), or to see the company map and ask the company's systems with it (USE-8, #2472), on `/oauth/consent`. One card: who
 * asks, for which rights and in which organisations they count, what it can never do, and all that is known of the tool, before the buttons. Each right in the company map has a tick of its
 * own, so that a tool can know what the company's words mean and never get a number.
 *
 * Where nothing of it is turned on for the person, there is nothing to allow: the page says so, and only sends the tool away.
 */
import { Fragment, useId, useState, type ReactNode, type RefObject } from 'react'
import { Check, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { OAuthConsentRequest, OAuthScope } from '@nexgile/platform-client'
import { formatList, formatRelative } from '../format'
import { Notice, PageColumn, PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { apart, nameProps } from '../shell/display'
import { useEverySpaceWording } from '../shell/space-wording'
import { chosenWithout, OAUTH_SCOPE_KEYS, orderedScopes, readOnlyScopes, scopeGroups, type ScopeArea } from './consent'
import { useDrawnEachMinute } from '../shell/use-now'

/** What a person has to know of an app before they allow it. */
export function AboutApp({ request: { client, redirectHost, loopbackOnly, device }, email }: { request: Pick<OAuthConsentRequest, 'client' | 'redirectHost' | 'loopbackOnly' | 'device'>; email: string | null | undefined }) {
  const { t } = useTranslation()
  if (device) return <AboutDevice device={device} email={email} />
  return (
    <>
      <p className="font-medium" data-oauth-client-verified={client.verified ? 'true' : 'false'}>
        {t(client.verified ? 'web.oauth.consent.verified' : 'web.oauth.consent.unverified')}
      </p>
      {client.host && <p data-oauth-client-host="">{t('web.oauth.consent.clientHost', { host: client.host })}</p>}
      <p data-oauth-redirect-host="">{t('web.oauth.consent.redirectHost', { host: redirectHost })}</p>
      {loopbackOnly && <Notice tone="info">{t('web.oauth.consent.loopbackWarning')}</Notice>}
      {email && <p className="text-foreground/70" data-oauth-email="">{t('web.oauth.consent.signedInAs', { email })}</p>}
    </>
  )
}

/**
 * A sign-in with a code (CLI-1): whoever began it may sit elsewhere, and may have talked the person into it. So the page shows what is known of them,
 * and says what an answer gives away. What the program calls itself is its own word.
 */
function AboutDevice({ device: { userCode, askedFrom, isHere, askedAt, program }, email }: { device: NonNullable<OAuthConsentRequest['device']>; email: string | null | undefined }) {
  useDrawnEachMinute()
  const { t, i18n } = useTranslation()
  const rows = [
    { id: 'code', label: t('web.oauth.device.code'), value: <strong className="font-mono text-label tracking-widest" dir="ltr">{userCode}</strong> },
    ...(program ? [{ id: 'program', label: t('web.oauth.device.program'), value: apart(nameProps(program).children) }] : []),
    { id: 'when', label: t('web.oauth.device.when'), value: formatRelative(askedAt, undefined, { locale: i18n.language }) },
    {
      id: 'from', label: t('web.oauth.device.from'),
      value: askedFrom === null ? t('web.oauth.device.fromUnknown') : isHere === null ? askedFrom : t(isHere ? 'web.oauth.device.fromHere' : 'web.oauth.device.fromElsewhere', { address: askedFrom }),
    },
  ]
  return (
    <>
      <p>{t('web.oauth.device.compare')}</p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1" data-oauth-device-from={isHere === null ? 'unknown' : isHere ? 'here' : 'elsewhere'}>
        {rows.map(({ id, label, value }) => (
          <Fragment key={id}>
            <dt className="text-foreground/70">{label}</dt>
            <dd className="wrap-anywhere" data-oauth-device-fact={id}>{value}</dd>
          </Fragment>
        ))}
      </dl>
      <Notice tone="info">{t('web.oauth.device.onlyYours')}</Notice>
      {email && <p className="text-foreground/70" data-oauth-email="">{t('web.oauth.consent.signedInAs', { email })}</p>}
    </>
  )
}

interface Props {
  request: OAuthConsentRequest
  email: string | null | undefined
  busy: boolean
  heading: RefObject<HTMLHeadingElement>
  /** Why the last press did nothing. */
  notice?: ReactNode
  onDecide: (allow: boolean, scopes?: OAuthScope[]) => void
}

export function ToolConsent({ request, email, busy, heading, notice, onDecide }: Props) {
  const { t, i18n } = useTranslation()
  const every = useEverySpaceWording()
  const id = useId()
  const [left, setLeft] = useState<ReadonlySet<OAuthScope>>(new Set())
  const scopes = orderedScopes(request.scopes)
  const groups = scopeGroups(scopes)
  const asked = scopes.map((s) => s.scope)
  const chosen = chosenWithout(left, asked)
  const readOnly = readOnlyScopes(chosen)
  /** Names of organisations; none: it is turned on nowhere. Specs are everywhere. */
  const placesOf: Readonly<Record<ScopeArea, readonly string[] | null>> = { map: request.mapIn ?? [], cowork: request.coworkIn ?? [], specs: null }
  const isNowhere = groups.every(({ area }) => placesOf[area]?.length === 0)
  const inWords = (area: ScopeArea) => formatList((placesOf[area] ?? []).map((name) => apart(name)), { locale: i18n.language })
  const client = apart(nameProps(request.client.name).children)
  const headings: Readonly<Record<ScopeArea, () => string>> = {
    map: () => t('web.oauth.tool.inMap', { places: inWords('map') }),
    cowork: () => t('web.oauth.tool.inCowork', { places: inWords('cowork') }),
    specs: () => t('web.oauth.tool.inSpecs'),
  }
  const turn = (scope: OAuthScope, isOn: boolean) => setLeft((before) => { const now = new Set(before); if (isOn) now.delete(scope); else now.add(scope); return now })
  return (
    <PageColumn>
      <div className="flex flex-col gap-4 rounded-lg border border-border bg-background p-5 text-label-sm" data-oauth-consent="" data-oauth-tool-consent={isNowhere ? 'nowhere' : 'asks'}>
        <div className="flex flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.oauth.tool.title')}</h1>
          <p className="wrap-anywhere text-foreground/75" data-oauth-client-name="">
            {isNowhere
              ? t(request.mapIn ? 'web.oauth.tool.nowhereAny' : 'web.oauth.tool.nowhere', { client })
              : groups.length === 1 ? t('web.oauth.tool.asksIn', { client, places: inWords(groups[0]!.area) }) : t('web.oauth.tool.asks', { client })}
          </p>
        </div>
        {!isNowhere && (
          <div className="flex flex-col gap-3" data-oauth-scopes="">
            {groups.map(({ area, scopes: rights }) => (
              <section key={area} aria-label={groups.length === 1 ? t('web.oauth.consent.scopesHeading') : undefined} aria-labelledby={groups.length === 1 ? undefined : `oauth-tool-${area}`} className="flex flex-col gap-2">
                {groups.length > 1 && <h2 id={`oauth-tool-${area}`} className="wrap-anywhere font-medium" data-oauth-area={area}>{headings[area]()}</h2>}
                <ul className="flex flex-col gap-2">
                  {rights.map(({ scope, granted }) => {
                    const words = <>{t(OAUTH_SCOPE_KEYS[scope], every)}{granted && <span className="text-foreground/65"> {t('web.oauth.consent.alreadyAllowed')}</span>}</>
                    return (
                      <li key={scope} data-oauth-scope={scope}>
                        {area === 'map'
                          ? <Right id={`${id}-${scope}`} isOn={chosen.includes(scope)} disabled={busy || (scope !== 'company_map:read' && left.has('company_map:read'))} onTurn={(isOn) => turn(scope, isOn)}>{words}</Right>
                          : <span className="flex items-start gap-2"><Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" /><span>{words}</span></span>}
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))}
            <p className="flex items-start gap-2 text-foreground/75" data-oauth-never="">
              <X className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
              <span>{t('web.oauth.tool.never')}</span>
            </p>
          </div>
        )}
        <section aria-labelledby="oauth-consent-app" className="flex flex-col gap-1.5 border-t border-border pt-3">
          <h2 id="oauth-consent-app" className="sr-only">{t('web.oauth.consent.aboutApp')}</h2>
          <AboutApp request={request} email={email} />
        </section>
        {notice}
        <div className="flex flex-wrap gap-2" data-oauth-actions="">
          {!isNowhere && (
            <PrimaryButton onClick={() => onDecide(true, chosen.length === asked.length ? undefined : chosen)} disabled={busy || chosen.length === 0} data-oauth-allow="">
              {t('web.oauth.consent.allow')}
            </PrimaryButton>
          )}
          {!isNowhere && readOnly && (
            <SecondaryButton onClick={() => onDecide(true, readOnly)} disabled={busy} data-oauth-allow-read-only="">
              {t('web.oauth.consent.allowReadOnly')}
            </SecondaryButton>
          )}
          <SecondaryButton onClick={() => onDecide(false)} disabled={busy} data-oauth-cancel="">
            {t('web.oauth.tool.refuse')}
          </SecondaryButton>
        </div>
      </div>
    </PageColumn>
  )
}

/** A right that a person can leave out. */
function Right({ id, isOn, disabled, onTurn, children }: { id: string; isOn: boolean; disabled: boolean; onTurn: (isOn: boolean) => void; children: ReactNode }) {
  return (
    <label htmlFor={id} className="flex items-start gap-2 has-disabled:text-foreground/65 pointer-coarse:min-h-11 pointer-coarse:items-center">
      <input id={id} type="checkbox" checked={isOn} disabled={disabled} onChange={({ target }) => onTurn(target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" />
      <span>{children}</span>
    </label>
  )
}
