/** The form "Let the cloud use a folder" (CLI-7): which folders, reading or also writing, commands or not, and for how long. Nothing is open before its button is pressed. */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { FolderPlus, X } from 'lucide-react'
import { Spinner } from '@nexgile/ui'
import { type FolderOffer, type FolderShare, SHARE_HOURS, SHARE_HOURS_AT_FIRST, type ShareFoldersNo } from '@nexgile/shared/local-folders'
import { messageOf } from '@/components/chat-to-cloud/parts'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useRegisterModal } from '@/context/ModalContext'
import { useHomeFolder, withTilde } from '@/hooks/useHomeFolder'
import { holds, NO_WORDS } from '@nexgile/shared/local-folders/words'

const HOUR_WORDS: Record<number, string> = { 1: 'chat.localFolders.hours.one', 8: 'chat.localFolders.hours.eight', 24: 'chat.localFolders.hours.day', 168: 'chat.localFolders.hours.week' }

interface Picked { path: string; write: boolean }

/** What was picked when the sign-in turned out to be over: it is there again after signing in. */
let unsent: { orgId: string; folders: Picked[]; mayRun: boolean; asksBeforeWrite: boolean; hours: number } | null = null

export default function ShareFoldersDialog({ offers, share, onClose }: { offers: FolderOffer[]; share: FolderShare | null; onClose: () => void }) {
  const { t } = useTranslation()
  useRegisterModal(true, onClose)
  const home = useHomeFolder()
  const open = offers.filter(one => one.reach !== 'off')
  const [orgId, setOrgId] = React.useState(() => (open.find(one => one.id === (unsent?.orgId ?? share?.organisation.id)) ?? open[0])?.id ?? '')
  const [folders, setFolders] = React.useState<Picked[]>(() => unsent?.folders ?? share?.folders.map(({ path, write }) => ({ path, write })) ?? [])
  const [mayRun, setMayRun] = React.useState(unsent?.mayRun ?? share?.mayRun ?? false)
  const [asksBeforeWrite, setAsks] = React.useState(unsent?.asksBeforeWrite ?? share?.asksBeforeWrite ?? false)
  const [hours, setHours] = React.useState<number>(unsent?.hours ?? SHARE_HOURS_AT_FIRST)
  const [isBusy, setBusy] = React.useState(false)
  const [problem, setProblem] = React.useState<{ words: string; path?: string } | null>(null)
  const id = React.useId()
  const offer = open.find(one => one.id === orgId)
  const [mayWrite, mayCommand] = [holds(offer?.reach ?? 'off', 'write'), holds(offer?.reach ?? 'off', 'commands')]
  const no = (why: ShareFoldersNo, path?: string) => setProblem({ words: t(NO_WORDS[why]), ...(path !== undefined && { path }) })

  const add = async () => {
    setProblem(null)
    try {
      const path = await window.electronAPI.openFolderDialog()
      if (!path || folders.some(one => one.path === path)) return
      const looked = await window.electronAPI.lookAtLocalFolder(path)
      if ('why' in looked) return no(looked.why, path)
      setFolders(current => (current.some(one => one.path === path) ? current : [...current, { path, write: mayWrite }]))
    } catch (error) {
      setProblem({ words: messageOf(error) })
    }
  }
  const allow = async () => {
    if (!offer || folders.length === 0 || isBusy) return
    setBusy(true)
    setProblem(null)
    try {
      const result = await window.electronAPI.shareLocalFolders({
        organisation: { id: offer.id, name: offer.name }, folders: folders.map(({ path, write }) => ({ path, write: write && mayWrite })), mayRun: mayRun && mayCommand,
        asksBeforeWrite: asksBeforeWrite && mayWrite, hours,
      })
      unsent = !result.ok && result.why === 'signed_out' ? { orgId, folders, mayRun, asksBeforeWrite, hours } : null
      if (result.ok) return onClose()
      no(result.why, result.path)
    } catch (error) {
      setProblem({ words: messageOf(error) })
    }
    setBusy(false)
  }

  return (
    <Dialog open onOpenChange={next => { if (!next) onClose() }}>
      <DialogContent className="sm:max-w-[560px]" data-testid="share-folders">
        <DialogHeader>
          <DialogTitle>{t('chat.localFolders.offer')}</DialogTitle>
          <DialogDescription>{t('chat.localFolders.form.about')}</DialogDescription>
        </DialogHeader>
        <div className="flex min-w-0 flex-col gap-4 text-label">
          {open.length > 1 && (
            <div className="flex min-w-0 flex-col gap-1.5">
              <label id={`${id}-org`} className="font-medium">{t('chat.localFolders.for')}</label>
              <Select value={orgId} onValueChange={setOrgId} disabled={isBusy}>
                <SelectTrigger aria-labelledby={`${id}-org`} data-testid="share-folders-organisation"><SelectValue /></SelectTrigger>
                <SelectContent className="z-floating-menu">{open.map(one => <SelectItem key={one.id} value={one.id}>{one.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          <div className="flex min-w-0 flex-col gap-1.5" role="group" aria-labelledby={`${id}-folders`}>
            <span id={`${id}-folders`} className="font-medium">{t('chat.localFolders.form.folders')}</span>
            {folders.length === 0 && <p className="text-label-sm text-secondary">{t('chat.localFolders.form.none')}</p>}
            {folders.map(folder => {
              const shown = withTilde(folder.path, home)
              return (
                <div key={folder.path} className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg bg-raised p-2 shadow-elev-1" data-testid="share-folders-folder">
                  <span className="min-w-0 flex-1 basis-48 font-mono text-label-sm break-all">{shown}</span>
                  <Select
                    value={folder.write && mayWrite ? 'write' : 'read'} disabled={isBusy || !mayWrite}
                    onValueChange={value => setFolders(current => current.map(one => (one.path === folder.path ? { ...one, write: value === 'write' } : one)))}
                  >
                    <SelectTrigger className="w-auto" aria-label={t('chat.localFolders.form.mayOf', { folder: shown })}><SelectValue /></SelectTrigger>
                    <SelectContent className="z-floating-menu">
                      <SelectItem value="read">{t('chat.localFolders.readOnly')}</SelectItem>
                      <SelectItem value="write">{t('chat.localFolders.readWrite')}</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button type="button" variant="ghost" size="icon" disabled={isBusy} aria-label={t('chat.localFolders.form.remove', { folder: shown })} onClick={() => { setProblem(null); setFolders(current => current.filter(one => one !== folder)) }}>
                    <X aria-hidden className="size-4" />
                  </Button>
                </div>
              )
            })}
            <Button type="button" variant="secondary" className="self-start" disabled={isBusy} onClick={() => void add()} data-testid="share-folders-add"><FolderPlus aria-hidden className="size-4" />{t('chat.localFolders.form.add')}</Button>
            {offer && !mayWrite && <p className="text-label-sm text-secondary">{t('chat.localFolders.form.readOnlyRule', { organisation: offer.name })}</p>}
          </div>
          {mayWrite && folders.some(one => one.write) && (
            <Choice id={`${id}-asks`} label={t('chat.localFolders.form.asks')} hint={t('chat.localFolders.form.asksHint')} isOn={asksBeforeWrite} onChange={setAsks} isDisabled={isBusy} testId="share-folders-asks" />
          )}
          <Choice
            id={`${id}-run`} label={t('chat.localFolders.form.commands')} isOn={mayRun && mayCommand} onChange={setMayRun} isDisabled={isBusy || !mayCommand} testId="share-folders-commands"
            hint={mayCommand || !offer ? t('chat.localFolders.form.commandsHint') : t('chat.localFolders.form.commandsRule', { organisation: offer.name })}
          />
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <label id={`${id}-hours`} className="font-medium">{t('chat.localFolders.form.howLong')}</label>
            <Select value={String(hours)} onValueChange={value => setHours(Number(value))} disabled={isBusy}>
              <SelectTrigger className="w-auto" aria-labelledby={`${id}-hours`} data-testid="share-folders-hours"><SelectValue /></SelectTrigger>
              <SelectContent className="z-floating-menu">{SHARE_HOURS.map(one => <SelectItem key={one} value={String(one)}>{t(HOUR_WORDS[one]!)}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {problem && (
            <p role="alert" className="text-label-sm text-destructive break-words" data-testid="share-folders-problem">
              {problem.path !== undefined && <span className="font-mono break-all">{withTilde(problem.path, home)}: </span>}{problem.words}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" size="lg" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="button" size="lg" disabled={isBusy || folders.length === 0 || !offer} onClick={() => void allow()} data-testid="share-folders-allow">{isBusy && <Spinner className="text-caption" />}{t('chat.localFolders.form.allow')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Choice({ id, label, hint, isOn, onChange, isDisabled, testId }: { id: string; label: string; hint: string; isOn: boolean; onChange: (isOn: boolean) => void; isDisabled: boolean; testId: string }) {
  return (
    <div className="flex min-w-0 items-start justify-between gap-3">
      <div className="min-w-0">
        <label htmlFor={id} className="font-medium">{label}</label>
        <p id={`${id}-hint`} className="text-label-sm text-secondary">{hint}</p>
      </div>
      <Switch id={id} checked={isOn} onCheckedChange={onChange} disabled={isDisabled} aria-describedby={`${id}-hint`} data-testid={testId} />
    </div>
  )
}
