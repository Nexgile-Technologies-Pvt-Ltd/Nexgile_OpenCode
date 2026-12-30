/** How the server is signed in to: what the Runtime has found out about it, and what somebody has to type. A secret goes to the Runtime and never comes back. */
import { useId, type FormEvent, type ReactNode } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { SHARED_CHOICE } from '../../secrets/shared.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button, ButtonLink } from '../../ui/Button.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { type Given, isOAuth, type Looked, problemWords, type Service, type Servers, usesOwnClient, type Way, WAYS } from '../words.ts'

export interface SignInCardProps {
  area: AreaOfMe
  servers: Servers
  /** Null: the way cannot be changed now, only seen. */
  all: Given | null
  way: Way
  /** Of the saved connection. */
  header: string | null
  service: Service | null
  /** The last answer, when it was given to what stands in the card. */
  looked: Looked | null
  /** The connection that is saved, on which a person can connect their account. */
  saved: string | null
  isAsking: boolean
  /** The server can be asked in this way, and has not been. */
  needsLook: boolean
  errors: Readonly<Record<string, string>>
  onGive(change: Partial<Given>): void
  onLook(): void
  /** Beside the heading. */
  actions?: ReactNode
  children?: ReactNode
}

export function SignInCard({ area, servers, all, way, header, service, looked, saved, isAsking, needsLook, errors, onGive, onLook, actions, children }: SignInCardProps) {
  const { t } = useTexts()
  const id = useId()
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    onLook()
  }
  return (
    <section aria-labelledby={`${id}-title`} className="min-w-0 rounded-lg border bg-paper p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 id={`${id}-title`} className="text-label-lg font-semibold">
          {t('mcp.signIn')}
        </h2>
        {actions}
      </div>
      <form onSubmit={submit} noValidate className="space-y-3">
        {all ? <Ways all={all} service={service} onChoose={(one) => onGive({ way: one })} /> : <p className="font-medium">{t(`mcp.way.${way}`)}{header !== null && ` “${visible(header)}”`}</p>}
        <p className="text-label text-secondary">{t(`mcp.way.${way}.more`)}</p>
        {isOAuth(way) && <Found way={way} service={service} looked={looked} isOwnClient={all?.isOwnClient ?? false} isSaved={saved !== null && all === null} />}
        {all && <Fields area={area} servers={servers} all={all} service={service} errors={errors} onGive={onGive} />}
        {looked?.problem && <Problem area={area.id} way={way} saved={saved} problem={looked.problem} />}
        {all && needsLook && (
          <Button type="submit" look="main" disabled={isAsking}>
            {t('mcp.signIn.look')}
          </Button>
        )}
      </form>
      {children && <div className="mt-4">{children}</div>}
    </section>
  )
}

/** What the service does not offer is not there. */
function Ways({ all: { way }, service, onChoose }: { all: Given; service: Service | null; onChoose(way: Way): void }) {
  const { t } = useTexts()
  const ways = WAYS.filter((one) => one === way || !isOAuth(one) || service === null || service[one] !== null)
  return <Segments label={t('mcp.signIn')} field="signIn" options={ways.map((one) => ({ id: one, name: t(one === 'none' ? 'mcp.way.nothing' : `mcp.way.${one}`) }))} chosen={way} onChoose={onChoose} />
}

/** Who signs in, how the service knows this program, and that it has worked. */
function Found({ way, service, looked, isOwnClient, isSaved }: { way: 'program' | 'person'; service: Service | null; looked: Looked | null; isOwnClient: boolean; isSaved: boolean }) {
  const { t } = useTexts()
  if (service === null) return looked?.noService ? <Notice kind="bad" title={t('mcp.service.none')}><p lang="en" className="break-words">{visible(looked.noService)}</p></Notice> : null
  // a saved connection has its client, whoever made it there: a person, or this Runtime by itself
  const by = isOwnClient ? 'by_hand' : service[way]
  const known = isSaved && by !== null && by !== 'document' ? 'made' : by
  const [host, minutes] = [visible(service.host), looked?.tokenHoldsS == null ? null : Math.round(looked.tokenHoldsS / 60)]
  return (
    <ul className="space-y-2 text-label">
      <Line isDone>{t('mcp.service.is', { host })}</Line>
      {known !== null && <Line isDone={known === 'document' || known === 'made'}>{t(`mcp.client.is.${known}`, { host })}</Line>}
      {minutes !== null && <Line isDone>{minutes > MONTH_MINUTES ? t('mcp.token.long') : t('mcp.token', { count: Math.max(1, minutes) })}</Line>}
    </ul>
  )
}
const MONTH_MINUTES = 31 * 24 * 60

const Line = ({ isDone = false, children }: { isDone?: boolean; children: ReactNode }) => (
  <li className="flex min-w-0 items-start gap-2">
    <Icon name={isDone ? 'check' : 'dot'} className={`mt-0.5 ${isDone ? 'text-accent' : 'text-secondary'}`} />
    <span className="min-w-0 break-words">{children}</span>
  </li>
)

function Fields({ area, servers, all, service, errors, onGive }: Pick<SignInCardProps, 'area' | 'servers' | 'service' | 'errors' | 'onGive'> & { all: Given }) {
  const { t } = useTexts()
  const { way } = all
  const errorOf = (field: string): string | null => errors[field] ?? null
  const plain = { type: 'text', autoCapitalize: 'none', autoComplete: 'off', spellCheck: false, maxLength: 2000 }
  const secret = { ...plain, type: 'password', autoComplete: 'new-password', maxLength: 200_000 }
  const isShared = all.named !== null
  const choice = <OpenPage page={SHARED_CHOICE} area={area} chosen={all.named} choose={(named) => onGive({ named })} />
  if (way === 'none') return null
  if (way === 'key') {
    return (
      <>
        {choice}
        {!isShared && (
          <Field field="signIn.secret" label={t('mcp.key')} hint={t('mcp.key.more')} error={errorOf('signIn.secret')}>
            {(shared) => <input {...shared} {...secret} value={all.key} onChange={(event) => onGive({ key: event.target.value })} />}
          </Field>
        )}
      </>
    )
  }
  if (way === 'header') {
    return (
      <>
        {choice}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field field="signIn.header" label={t('mcp.header')} error={errorOf('signIn.header')}>
            {(shared) => <input {...shared} {...plain} value={all.header} onChange={(event) => onGive({ header: event.target.value })} />}
          </Field>
          {!isShared && (
            <Field field="signIn.secret" label={t('mcp.header.value')} error={errorOf('signIn.secret')}>
              {(shared) => <input {...shared} {...secret} value={all.value} onChange={(event) => onGive({ value: event.target.value })} />}
            </Field>
          )}
        </div>
      </>
    )
  }
  if (service === null) return null
  const isOwn = usesOwnClient(all, service)
  return (
    <>
      {service[way] !== 'by_hand' && (
        <label className="flex min-h-8 items-center gap-2 text-label pointer-coarse:min-h-11">
          <input type="checkbox" className="size-4 shrink-0" checked={all.isOwnClient} onChange={(event) => onGive({ isOwnClient: event.target.checked })} />
          {t('mcp.client.own')}
        </label>
      )}
      {isOwn && (
        <div className="space-y-3 rounded-lg bg-fill-selected/40 p-3">
          <p className="text-label">{t('mcp.client.how', { host: visible(service.host) })}</p>
          {way === 'person' && <Address label={t('mcp.client.redirect')} address={servers.redirectUri} />}
          {choice}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field field="signIn.client.id" label={t('mcp.client.id')} error={errorOf('signIn.client.id')}>
              {(shared) => <input {...shared} {...plain} value={all.clientId} onChange={(event) => onGive({ clientId: event.target.value })} />}
            </Field>
            {!isShared && (
              <Field field="signIn.client.secret" label={t(way === 'person' ? 'mcp.client.secret.optional' : 'mcp.client.secret')} error={errorOf('signIn.client.secret')}>
                {(shared) => <input {...shared} {...secret} value={all.clientSecret} onChange={(event) => onGive({ clientSecret: event.target.value })} />}
              </Field>
            )}
          </div>
        </div>
      )}
    </>
  )
}

/** One that somebody types at a service. It can be marked with one press. */
const Address = ({ label, address }: { label: string; address: string }) => (
  <div>
    <p className="mb-1 text-label font-medium">{label}</p>
    <code className="block rounded-md border bg-paper px-3 py-2 font-mono text-mono-ui break-all select-all">{address}</code>
  </div>
)

/** Why the server could not be looked at, and what somebody can do. */
export function Problem({ area, way, saved, problem: { code, message } }: { area: string; way: Way; saved: string | null; problem: { code: string; message: string } }) {
  const texts = useTexts()
  const { address } = useConsole()
  const words = problemWords(texts, code, way)
  return (
    <div role="alert">
      <Notice kind={code === 'no_person_access' ? 'info' : 'bad'} title={words ?? texts.t('mcp.problem.other')}>
        {code === 'no_person_access' && saved !== null ? (
          // the page of the Runtime on which a person agrees, and the way back to here
          <ButtonLink look="main" className="mt-2" href={`${address.base}connect?${new URLSearchParams({ area, connection: saved, to: address.here() })}`}>
            {texts.t('documents.connect')}
          </ButtonLink>
        ) : (
          // what the Runtime says of a sign-in that is refused is about one that worked before. Of a new one it is just wrong
          (saved !== null || code !== 'sign_in_needed') && (
            <p lang="en" className="break-words">
              {visible(message)}
            </p>
          )
        )}
      </Notice>
    </div>
  )
}
