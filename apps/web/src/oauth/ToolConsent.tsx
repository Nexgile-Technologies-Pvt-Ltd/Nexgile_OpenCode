/**
 * DOR-3 (#2308): another AI tool asks to start and follow threads of Cowork, on `/oauth/consent`. One card: who asks, for which rights and in
 * which organisations they count, what it can never do, and all that is known of the tool, before the buttons.
 *
 * Where nothing of it is turned on for the person, there is nothing to allow: the page says so, and only sends the tool away.
 */
import { Fragment, type RefObject } from 'react'
import { Check, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { OAuthConsentRequest, OAuthScope } from '@nexgile/platform-client'
import { formatList, formatRelative } from '../format'
import { Notice, PageColumn, PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { apart, nameProps } from '../shell/display'
import { useEverySpaceWording } from '../shell/space-wording'
import { OAUTH_SCOPE_KEYS, orderedScopes, readOnlyScopes, scopeGroups } from './consent'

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
  /** Names of organisations; empty: nowhere. */
  coworkIn: readonly string[]
  email: string | null | undefined
  busy: boolean
  heading: RefObject<HTMLHeadingElement>
  onDecide: (allow: boolean, scopes?: OAuthScope[]) => void
}

export function ToolConsent({ request, coworkIn, email, busy, heading, onDecide }: Props) {
  const { t, i18n } = useTranslation()
  const every = useEverySpaceWording()
  const scopes = orderedScopes(request.scopes)
  const groups = scopeGroups(scopes)
  const readOnly = readOnlyScopes(scopes.map((s) => s.scope))
  const isNowhere = coworkIn.length === 0
  const places = formatList(coworkIn.map((name) => apart(name)), { locale: i18n.language })
  const client = apart(nameProps(request.client.name).children)
  return (
    <PageColumn>
      <div className="flex flex-col gap-4 rounded-lg border border-border bg-background p-5 text-label-sm" data-oauth-consent="" data-oauth-tool-consent={isNowhere ? 'nowhere' : 'asks'}>
        <div className="flex flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.oauth.tool.title')}</h1>
          <p className="wrap-anywhere text-foreground/75" data-oauth-client-name="">
            {isNowhere ? t('web.oauth.tool.nowhere', { client }) : groups.length === 1 ? t('web.oauth.tool.asksIn', { client, places }) : t('web.oauth.tool.asks', { client })}
          </p>
        </div>
        {!isNowhere && (
          <div className="flex flex-col gap-3" data-oauth-scopes="">
            {groups.map(({ area, scopes: rights }) => (
              <section key={area} aria-label={groups.length === 1 ? t('web.oauth.consent.scopesHeading') : undefined} aria-labelledby={groups.length === 1 ? undefined : `oauth-tool-${area}`} className="flex flex-col gap-2">
                {groups.length > 1 && (
                  <h2 id={`oauth-tool-${area}`} className="wrap-anywhere font-medium" data-oauth-area={area}>
                    {area === 'cowork' ? t('web.oauth.tool.inCowork', { places }) : t('web.oauth.tool.inSpecs')}
                  </h2>
                )}
                <ul className="flex flex-col gap-2">
                  {rights.map((s) => (
                    <li key={s.scope} className="flex items-start gap-2" data-oauth-scope={s.scope}>
                      <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
                      <span>
                        {t(OAUTH_SCOPE_KEYS[s.scope], every)}
                        {s.granted && <span className="text-foreground/65"> {t('web.oauth.consent.alreadyAllowed')}</span>}
                      </span>
                    </li>
                  ))}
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
        <div className="flex flex-wrap gap-2" data-oauth-actions="">
          {!isNowhere && (
            <PrimaryButton onClick={() => onDecide(true)} disabled={busy} data-oauth-allow="">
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
