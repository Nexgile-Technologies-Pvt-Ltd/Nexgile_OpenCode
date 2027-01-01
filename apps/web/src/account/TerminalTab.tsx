/**
 * `/account/terminal` (CLI-1, docs/terminal/README.md): how to get `nexgile`, the agent of the desktop app in a terminal, and how to sign it in
 * here. Shown while `cloud.terminal_program` is on in one of the person's spaces; `nexgile cloud` (CLI-2, docs/terminal/cloud.md) is named while
 * threads can be started from outside in one of them.
 */
import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { SquareTerminal } from 'lucide-react'
import { getNexgileDownloadUrl, TERMINAL_SYSTEMS, terminalInstallCommand, type TerminalSystem } from '@nexgile/shared/nexgile-services'
import { SecondaryButton } from '../pages/page-parts'
import { SettingsCard } from '../settings/components/SettingsCard'
import { guidePath } from '../guides/guides'
import { useFlagInAny } from '../shell/flags'
import { useKnownSession } from '../shell/session'
import { copyText } from '../specs/components/copy-text'

const SYSTEM_NAMES: Readonly<Record<TerminalSystem, string>> = { linux: 'Linux', macos: 'macOS', windows: 'Windows' }

/** The system that somebody most likely wants: the one that they sit at. */
export function systemOf(userAgent: string): TerminalSystem {
  return /windows/i.test(userAgent) ? 'windows' : /macintosh|mac os x|iphone|ipad/i.test(userAgent) ? 'macos' : 'linux'
}

/** Where the program signs in: this very address, which is all that it has to know. */
export const signInCommand = (origin: string): string => `nexgile login cloud ${origin}`
export const CLOUD_COMMAND = 'nexgile cloud run --here --watch "Repair the test that fails"'

function Command({ line, name }: { line: string; name: string }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState<boolean | null>(null)
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2" data-terminal-command={name}>
      <pre dir="ltr" tabIndex={0} aria-label={t('web.account.terminal.command')} role="group" className="min-w-0 flex-1 basis-64 overflow-x-auto rounded-lg bg-[#14191b] px-4 py-2.5 font-mono text-label-sm text-[#e6eceb] outline-none [font-variant-ligatures:none] focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background">{line}</pre>
      <SecondaryButton onClick={() => void copyText(line).then(() => setCopied(true), () => setCopied(false))} aria-label={t('web.account.terminal.copyOf', { command: line })}>{t('web.account.terminal.copy')}</SecondaryButton>
      <span role="status" className="text-label-sm text-secondary">{copied === null ? '' : t(copied ? 'web.account.terminal.copied' : 'web.account.terminal.copyFailed')}</span>
    </div>
  )
}

export default function TerminalTab() {
  const { t } = useTranslation()
  const id = useId()
  const [system, setSystem] = useState<TerminalSystem>(() => systemOf(navigator.userAgent))
  const spaces = useKnownSession().session?.memberships.filter((m) => !m.suspended).map((m) => m.orgId) ?? []
  const hasThreads = useFlagInAny('cloud.start_outside', spaces) === 'on'
  const tabs = useRef(new Map<TerminalSystem, HTMLButtonElement | null>())
  const onKey = (event: KeyboardEvent, index: number) => {
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: TERMINAL_SYSTEMS.length - 1 }[event.key]
    if (next === undefined) return
    event.preventDefault()
    const to = TERMINAL_SYSTEMS.at(next % TERMINAL_SYSTEMS.length)!
    setSystem(to)
    tabs.current.get(to)?.focus()
  }
  const link = (href: string) => <a href={href} className="text-accent underline underline-offset-2" {...(href.startsWith('http') || href.startsWith('/guides/') ? { target: '_blank', rel: 'noopener noreferrer' } : {})} />
  return (
    <SettingsCard id={`${id}-title`} icon={SquareTerminal} title={t('web.account.terminal.title')} subtitle={t('web.account.terminal.text')}>
      <section aria-labelledby={`${id}-get`} className="flex min-w-0 flex-col gap-3">
        <h3 id={`${id}-get`} className="text-label font-semibold">{t('web.account.terminal.get')}</h3>
        <div role="tablist" aria-label={t('web.account.terminal.systems')} className="flex w-fit max-w-full flex-wrap gap-1 rounded-lg bg-sunken p-1">
          {TERMINAL_SYSTEMS.map((one, index) => (
            <button
              key={one}
              ref={(el) => { tabs.current.set(one, el) }}
              type="button"
              role="tab"
              id={`${id}-tab-${one}`}
              aria-selected={system === one}
              aria-controls={`${id}-install`}
              tabIndex={system === one ? 0 : -1}
              onClick={() => setSystem(one)}
              onKeyDown={(event) => onKey(event, index)}
              data-terminal-system={one}
              className={`rounded-md px-3 py-1.5 text-label-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${system === one ? 'bg-raised text-accent shadow-lift-1' : 'text-secondary hover:text-foreground'}`}
            >
              {SYSTEM_NAMES[one]}
            </button>
          ))}
        </div>
        <div role="tabpanel" id={`${id}-install`} aria-labelledby={`${id}-tab-${system}`}>
          <Command key={system} line={terminalInstallCommand(system)} name="install" />
        </div>
        <p className="text-label-sm text-secondary"><Trans i18nKey="web.account.terminal.files" components={[link(getNexgileDownloadUrl())]} /></p>
      </section>
      <section aria-labelledby={`${id}-sign-in`} className="flex min-w-0 flex-col gap-3">
        <h3 id={`${id}-sign-in`} className="text-label font-semibold">{t('web.account.terminal.signIn')}</h3>
        <Command line={signInCommand(window.location.origin)} name="sign-in" />
        <p className="text-label-sm text-secondary"><Trans i18nKey="web.account.terminal.signInText" components={[link('/oauth/device'), link('/account/connected-apps')]} /></p>
      </section>
      <section aria-labelledby={`${id}-begin`} className="flex min-w-0 flex-col gap-3">
        <h3 id={`${id}-begin`} className="text-label font-semibold">{t('web.account.terminal.begin')}</h3>
        <Command line="nexgile" name="begin" />
        <p className="text-label-sm text-secondary">{t('web.account.terminal.beginText')}</p>
      </section>
      {hasThreads && (
        <section aria-labelledby={`${id}-cloud`} className="flex min-w-0 flex-col gap-3">
          <h3 id={`${id}-cloud`} className="text-label font-semibold">{t('web.account.terminal.cloud')}</h3>
          <Command line={CLOUD_COMMAND} name="cloud" />
          <p className="text-label-sm text-secondary"><Trans i18nKey="web.account.terminal.cloudText" components={[link(guidePath('terminal-cloud'))]} /></p>
        </section>
      )}
    </SettingsCard>
  )
}
