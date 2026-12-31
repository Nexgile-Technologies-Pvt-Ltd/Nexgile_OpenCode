/**
 * BringSetupPage — Settings → Bring your setup (CLI-9): what a person set up in other tools, looked at and taken over.
 *
 * The page opens with a look at this repository and at the home folder. Nothing is written, run or sent until the person presses the button, and then only what
 * is ticked: hooks, sources and commands that run something arrive switched off, keys of sources are asked for, and a rule without limits becomes "ask". In a
 * cloud workspace there is no home folder of theirs: `HomeFolderCard` brings it, without its keys.
 */
import * as React from 'react'
import { useAtomValue } from 'jotai'
import { useTranslation } from 'react-i18next'
import { RefreshCw, Search } from 'lucide-react'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { SetupItem, SetupKeys, SetupSwitchedOff, SetupWaitingSource } from '@nexgile/shared/setup-import/types'
import { ACTION_LABEL_KEYS } from '@/actions/labels'
import { actions, formatHotkeyDisplay, useOptionalActionRegistry, type ActionId } from '@/actions'
import { activeSessionIdAtom, sessionMetaMapAtom } from '@/atoms/sessions'
import { canTake, groupItems } from '@/components/bring-setup/groups'
import { HomeFolderCard } from '@/components/bring-setup/HomeFolderCard'
import { KeysDialog, ReadDialog, readEntryOf } from '@/components/bring-setup/SetupDialogs'
import { SetupTable } from '@/components/bring-setup/SetupTable'
import { useBringSetup, type TakeOutcome } from '@/components/bring-setup/use-bring-setup'
import { problemText, titleOf, type NoteWords } from '@/components/bring-setup/words'
import { SettingsCard, SettingsPage, SettingsSection } from '@/components/settings'
import { Button } from '@/components/ui/button'
import { ErrorNote } from '@/components/ui/error-note'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { useAppShellContext } from '@/context/AppShellContext'
import { useRightsCheck, useRoleAllows } from '@/host'
import { routes } from '@/lib/navigate'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import { isMac, isWindows } from '@/lib/platform'

export const meta: DetailsPageMeta = { navigator: 'settings', slug: 'bring-setup' }

const W = 'settings.bringSetup'
/** From here on somebody looks for a name rather than reading the list */
const SEARCH_FROM = 12

export default function BringSetupPage() {
  const { t } = useTranslation()
  const { activeWorkspaceId, activeSessionWorkingDirectory } = useAppShellContext()
  const sessionId = useAtomValue(activeSessionIdAtom)
  const session = useAtomValue(sessionMetaMapAtom).get(sessionId ?? '')
  const workspaceId = activeWorkspaceId ?? undefined
  const workingDirectory = activeSessionWorkingDirectory ?? session?.workingDirectory
  const setup = useBringSetup(workspaceId, workingDirectory, useShortcuts())
  const { look, chosen, outcome } = setup
  const [words, setWords] = React.useState('')
  const shownWords = React.useDeferredValue(words)
  const [keysFor, setKeysFor] = React.useState<{ items: SetupItem[] } | { source: SetupWaitingSource } | null>(null)
  const [reading, setReading] = React.useState<{ items: readonly SetupItem[] } | { entry: SetupSwitchedOff } | null>(null)
  const status = React.useRef<HTMLDivElement>(null)

  const isOwner = useRoleAllows(RPC_CHANNELS.setupImport.TAKE)
  const hasRight = useRightsCheck()
  const mayTake = React.useCallback((item: SetupItem) => isOwner && hasRight(RPC_CHANNELS.setupImport.TAKE, [workspaceId, workingDirectory, [{ id: item.id }]]), [isOwner, hasRight, workspaceId, workingDirectory])
  const taking = React.useMemo(() => chosen.filter(mayTake), [chosen, mayTake])
  const noteWords = React.useMemo<NoteWords>(() => ({
    action: id => (Object.hasOwn(actions, id) ? t(ACTION_LABEL_KEYS[id as ActionId]) : id),
    key: hotkey => formatHotkeyDisplay(hotkey),
  }), [t])
  const isCloud = look !== null && look.home !== 'here'
  const lead = !look ? `${W}.lead.looking` : look.home === 'here' ? `${W}.lead.repositoryAndHome` : look.home === 'sent' ? `${W}.lead.sent` : `${W}.lead.repository`

  const again = <Button size="sm" variant="ghost" disabled={setup.isLooking || setup.isTaking} onClick={() => void setup.lookAgain()}><RefreshCw aria-hidden className="size-4" />{t(`${W}.again`)}</Button>

  // What happened is read out, and seen by whoever scrolled down to the button
  React.useEffect(() => { if (outcome) status.current?.scrollIntoView({ block: 'nearest' }) }, [outcome])

  return (
    <SettingsPage
      title={t(`${W}.title`)}
      description={t(lead)}
      actions={<HeaderMenu route={routes.view.settings('bring-setup')} helpFeature="bring-your-setup" />}
    >
      {isCloud && isOwner && <HomeFolderCard repository={look.repository} home={setup.home} isBusy={setup.isLooking || setup.isTaking} onHome={setup.useHome} />}

      {setup.error && (
        <div className="space-y-2" data-testid="setup-error">
          {setup.error.isOlder ? <p role="alert" className="text-label">{t(`${W}.failed.older`)}</p> : <ErrorNote error={setup.error.text} title={t(look ? `${W}.failed.last` : `${W}.failed.title`)} />}
          <Button size="sm" variant="secondary" disabled={setup.isLooking} onClick={() => void setup.lookAgain()}>{t(`${W}.failed.again`)}</Button>
        </div>
      )}
      <div ref={status} role="status" aria-live="polite">{outcome && <Outcome outcome={outcome} />}</div>
      {setup.keysError && <p role="alert" className="text-label text-destructive [overflow-wrap:anywhere]">{t(`${W}.keys.failed`, { reason: setup.keysError })}</p>}

      {!look && !setup.error && <LoadingTable />}
      {look && (look.items.length === 0
        ? (
          <SettingsCard>
            <div className="space-y-1 px-4 py-8 text-center" data-testid="setup-empty">
              <p className="text-label font-semibold">{t(`${W}.empty.title`)}</p>
              <p className="text-label text-secondary">{t(look.home === 'none' ? `${W}.empty.repository` : `${W}.empty.text`)}</p>
              <div className="pt-2">{again}</div>
            </div>
          </SettingsCard>
        )
        : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {look.items.length >= SEARCH_FROM && (
                <div className="relative min-w-0 flex-[1_1_14rem]">
                  <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-tertiary" />
                  <Input type="search" className="pl-8" value={words} onChange={event => setWords(event.target.value)} aria-label={t(`${W}.searchLabel`)} placeholder={t(`${W}.searchPlaceholder`)} />
                </div>
              )}
              <div className="ml-auto">{again}</div>
            </div>
            <SettingsCard divided={false} className="@container">
              <SetupTable
                look={look} isShared={isCloud} words={shownWords} changed={setup.changed} typedKeys={setup.typed} mayTake={mayTake} isBusy={setup.isTaking} noteWords={noteWords}
                onTick={setup.tick} onRead={items => setReading({ items })} onEnterKeys={items => setKeysFor({ items: items.filter(item => canTake(item) && item.secrets?.length) })}
              />
            </SettingsCard>
            {isOwner
              ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <Button disabled={!taking.length || setup.isTaking || setup.isLooking} onClick={() => void setup.take(taking)} data-testid="setup-take">{t(setup.isTaking ? `${W}.taking` : `${W}.take`)}</Button>
                  <p className="min-w-0 flex-[1_1_14rem] text-label text-secondary">{t(taking.length || !groupItems(look.items).groups.length ? `${W}.takeHint` : `${W}.nothingTicked`)}</p>
                </div>
              )
              : <p className="text-label text-secondary">{t(`${W}.ownerOnly`)}</p>}
          </div>
        ))}

      {look && isOwner && <Waiting sources={look.waiting} switchedOff={look.switchedOff} onKeys={source => setKeysFor({ source })} onRead={entry => setReading({ entry })} />}

      {look?.home === 'here' && <p className="text-label text-secondary">{t(`${W}.cloudHint`)}</p>}

      {keysFor && 'items' in keysFor && (
        <KeysDialog
          isKept sources={keysFor.items.map(item => ({ id: item.id, name: item.name, secrets: item.secrets ?? [], typed: setup.typed.get(item.id) }))}
          onSave={keys => { setup.setTyped(before => new Map([...before, ...keys].filter(([, values]) => values.length))); setup.tick(keysFor.items.filter(item => keys.get(item.id)?.length), true) }}
          onClose={() => setKeysFor(null)}
        />
      )}
      {keysFor && 'source' in keysFor && (
        <KeysDialog
          isKept={false} sources={[keysFor.source]}
          onSave={async keys => {
            const waiting = await window.electronAPI.setSetupKeys(workspaceId!, workingDirectory, keysFor.source.id, keys.get(keysFor.source.id) ?? [])
            setup.setLook(before => before && { ...before, waiting })
          }}
          onClose={() => setKeysFor(null)}
        />
      )}
      {reading && 'items' in reading && (
        <ReadDialog
          title={t(reading.items.some(item => item.isOff) ? `${W}.read.title` : `${W}.read.ruleTitle`)}
          description={t(reading.items[0]?.kind === 'hook' ? `${W}.read.hook` : reading.items.some(item => item.isOff && item.kind !== 'source') ? `${W}.read.command` : `${W}.read.rule`)}
          entries={reading.items.map(item => readEntryOf(t, item))} onClose={() => setReading(null)}
        />
      )}
      {reading && 'entry' in reading && (
        <ReadDialog
          title={t(`${W}.read.title`)} description={t(`${W}.waiting.offText`)}
          entries={[{ id: reading.entry.id, name: reading.entry.kind === 'command' ? `/${reading.entry.name}` : reading.entry.name, about: reading.entry.path, text: reading.entry.text }]}
          onLetRun={async () => {
            const switchedOff = await window.electronAPI.letSetupRun(workspaceId!, workingDirectory, reading.entry.id, reading.entry.print)
            setup.setLook(before => before && { ...before, switchedOff })
          }}
          onClose={() => setReading(null)}
        />
      )}
    </SettingsPage>
  )
}

/** The desktop app's own actions with the keys they have now: what the other tools' shortcuts are compared with. The web app cannot change its shortcuts. */
function useShortcuts(): SetupKeys | undefined {
  const registry = useOptionalActionRegistry()
  if (!registry?.keybindings.editable) return undefined
  return { platform: isMac ? 'darwin' : isWindows ? 'win32' : 'linux', actions: Object.fromEntries((Object.keys(actions) as ActionId[]).map(id => [id, registry.getHotkey(id)])) }
}

function Outcome({ outcome }: { outcome: TakeOutcome }) {
  const { t } = useTranslation()
  return (
    <SettingsCard>
      <div className="space-y-1.5 px-4 py-3 text-label" data-testid="setup-outcome">
        <p className="font-semibold">{outcome.taken ? t(`${W}.result.done`, { count: outcome.taken }) : t(`${W}.result.nothing`)}{outcome.isOff ? <span className="font-normal"> {t(`${W}.result.off`)}</span> : null}</p>
        {outcome.isRepository && <p>{t(`${W}.result.repository`)}</p>}
        {outcome.problems.length > 0 && (
          <>
            <p>{t(`${W}.result.problems`, { count: outcome.problems.length })}</p>
            <ul className="list-disc space-y-0.5 pl-5">
              {outcome.problems.slice(0, 20).map(problem => <li key={problem.id} className="[overflow-wrap:anywhere]"><bdi className="font-medium">{outcome.items.has(problem.id) ? titleOf(t, outcome.items.get(problem.id)!) : problem.id}</bdi>: {problemText(t, problem)}</li>)}
            </ul>
          </>
        )}
      </div>
    </SettingsCard>
  )
}

/** What was taken over and still needs a person: keys of sources, and commands that nobody has read */
function Waiting({ sources, switchedOff, onKeys, onRead }: { sources: readonly SetupWaitingSource[]; switchedOff: readonly SetupSwitchedOff[]; onKeys: (source: SetupWaitingSource) => void; onRead: (entry: SetupSwitchedOff) => void }) {
  const { t } = useTranslation()
  const missing = sources.filter(source => source.secrets.some(secret => !secret.isSet))
  if (!missing.length && !switchedOff.length) return null
  return (
    <SettingsSection title={t(`${W}.waiting.title`)}>
      <SettingsCard>
        {missing.map(source => {
          const count = source.secrets.filter(secret => !secret.isSet).length
          return (
            <WaitingRow key={source.id} title={source.name} text={`${t(`${W}.waiting.missing`, { count })}. ${t(`${W}.waiting.sourceText`)}`}>
              <Button size="sm" variant="secondary" aria-label={`${t(`${W}.look.enterKeys`, { count })}: ${source.name}`} onClick={() => onKeys(source)}>{t(`${W}.look.enterKeys`, { count })}</Button>
            </WaitingRow>
          )
        })}
        {switchedOff.map(entry => {
          const name = entry.kind === 'command' ? `/${entry.name}` : entry.name
          return (
            <WaitingRow key={entry.id} title={t(`${W}.waiting.off`, { name })} text={t(`${W}.waiting.offText`)}>
              <Button size="sm" variant="secondary" aria-label={`${t(`${W}.look.read`)}: ${name}`} onClick={() => onRead(entry)}>{t(`${W}.look.read`)}</Button>
            </WaitingRow>
          )
        })}
      </SettingsCard>
    </SettingsSection>
  )
}

function WaitingRow({ title, text, children }: React.PropsWithChildren<{ title: string; text: string }>) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3" data-testid="setup-waiting">
      <div className="min-w-0 flex-[1_1_14rem]">
        <p className="text-label font-medium [overflow-wrap:anywhere]">{title}</p>
        <p className="text-label-sm text-secondary">{text}</p>
      </div>
      {children}
    </div>
  )
}

function LoadingTable() {
  return (
    <SettingsCard>
      {[0, 1, 2, 3].map(row => <div key={row} className="flex items-center gap-4 px-4 py-4" aria-hidden><Skeleton className="h-6 w-10 rounded-full" /><Skeleton className="h-4 w-1/3" /><Skeleton className="h-4 w-1/4" /></div>)}
    </SettingsCard>
  )
}
