/** Which server: one of the list, by what it is for, or any address. */
import { useId, useState, type FormEvent } from 'react'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { type Servers, type WellKnown } from '../words.ts'

export interface ChooseProps {
  servers: Servers
  address: string
  onWrite(address: string): void
  onLook(address: string): void
  isAsking: boolean
  error: string | null
}

const CHIP = 'inline-flex min-h-8 items-center rounded-full border px-3 text-label font-medium pointer-coarse:min-h-11 aria-pressed:border-transparent aria-pressed:bg-accent-tint aria-pressed:text-accent hover:bg-fill-hover'
const ALL = 'all'

export function Choose({ servers: { servers, others, hosts }, address, onWrite, onLook, isAsking, error }: ChooseProps) {
  const { t } = useTexts()
  const id = useId()
  const [group, setGroup] = useState<string | null>(null)
  const groups = [...new Set(servers.map((one) => one.group))]
  const shown = group === null ? [] : servers.filter((one) => group === ALL || one.group === group)
  const chip = (name: string, words: string, more = '') => (
    <button key={name} type="button" aria-pressed={group === name} onClick={() => setGroup(group === name ? null : name)} className={`${CHIP} ${more}`}>
      {words}
    </button>
  )
  return (
    <section aria-labelledby={`${id}-known`} className="min-w-0 rounded-lg border bg-paper p-4">
      {servers.length > 0 && (
        <>
          <h2 id={`${id}-known`} className="mb-2 text-label-lg font-semibold">
            {t('mcp.known')}
          </h2>
          <div role="group" aria-labelledby={`${id}-known`} className="flex flex-wrap items-center gap-2">
            {groups.map((one) => chip(one, t(`mcp.group.${one}`)))}
            {chip(ALL, t('mcp.known.all', { count: servers.length }), 'border-transparent text-accent')}
          </div>
          {shown.length > 0 && (
            <>
              <ul aria-label={t('mcp.known')} className="mt-3 grid gap-2 sm:grid-cols-2">
                {shown.map((one) => (
                  <li key={one.id} className="flex min-w-0">
                    <OneServer server={one} isChosen={one.address === address} onChoose={() => onLook(one.address)} />
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-label text-secondary">{t('mcp.known.untried')}</p>
            </>
          )}
        </>
      )}
      <Address {...{ id, address, onWrite, onLook, isAsking, error }} isFirst={servers.length === 0} hint={others ? null : hosts.length > 0 ? t('mcp.address.hosts', { hosts: hosts.join(', ') }) : t('mcp.address.listOnly')} />
    </section>
  )
}

function OneServer({ server: { name, about, signIn }, isChosen, onChoose }: { server: WellKnown; isChosen: boolean; onChoose(): void }) {
  const { t, language } = useTexts()
  return (
    <button type="button" aria-pressed={isChosen} onClick={onChoose} className="min-w-0 flex-1 rounded-lg border px-3 py-2 text-start hover:bg-fill-hover aria-pressed:bg-accent-tint">
      <span className="block font-medium break-words">{name}</span>
      <span className="block text-label text-secondary">{about[language]}</span>
      <span className="block text-label text-secondary">{signIn.map((way) => t(`mcp.way.${way}`)).join(` ${t('mcp.or')} `)}</span>
    </button>
  )
}

function Address({ id, address, onWrite, onLook, isAsking, error, isFirst, hint }: Omit<ChooseProps, 'servers'> & { id: string; isFirst: boolean; hint: string | null }) {
  const { t } = useTexts()
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    onLook(address)
  }
  return (
    <form onSubmit={submit} noValidate className={isFirst ? '' : 'mt-4'} data-field="address">
      <label htmlFor={`${id}-address`} id={isFirst ? `${id}-known` : undefined} className="mb-2 block text-label-lg font-semibold">
        {t(isFirst ? 'mcp.address' : 'mcp.address.or')}
      </label>
      {hint && (
        <p id={`${id}-hint`} className="mb-1 text-label break-words text-secondary">
          {hint}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <input
          id={`${id}-address`} type="url" inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} dir="ltr" maxLength={2000}
          aria-invalid={error !== null} aria-describedby={[hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined}
          value={address} onChange={(event) => onWrite(event.target.value)} className={`${FIELD} flex-1 basis-60`}
        />
        <Button type="submit" look="main" disabled={isAsking}>
          {t('mcp.look')}
        </Button>
      </div>
      {error && (
        <p id={`${id}-error`} className="mt-1 text-label font-medium break-words text-destructive">
          {error}
        </p>
      )}
    </form>
  )
}
