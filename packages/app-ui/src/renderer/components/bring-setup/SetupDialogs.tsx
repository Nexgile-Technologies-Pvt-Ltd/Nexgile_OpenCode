/** The two dialogs of **Bring your setup** (CLI-9): the keys of sources, and what would run, word for word */
import { KEY_FIELD } from '@nexgile/ui/key-field'
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { SetupItem, SetupSecret } from '@nexgile/shared/setup-import/types'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { shownName } from './groups'
import { errorText, type TypedKey } from './use-bring-setup'
import { toolName, whenText, type Translate } from './words'
import { useSameOpening } from '@/hooks/useTypedOn'
import { SavingFields } from '@/components/ui/saving-fields'

const W = 'settings.bringSetup'

export interface KeysOfSource { id: string; name: string; secrets: ReadonlyArray<SetupSecret & { isSet?: boolean }>; typed?: readonly TypedKey[] }

/**
 * `isKept`: the sources are not here yet, so the keys wait in this page until they are taken over. Closed or refused, the dialog keeps nothing but what was
 * saved; while it is open, a refusal leaves every key in its field.
 */
export function KeysDialog({ sources, isKept, onSave, onClose }: { sources: readonly KeysOfSource[]; isKept: boolean; onSave: (keys: ReadonlyMap<string, TypedKey[]>) => Promise<void> | void; onClose: () => void }) {
  const { t } = useTranslation()
  const [values, setValues] = React.useState<ReadonlyMap<string, string>>(() => new Map(sources.flatMap(source => (source.typed ?? []).map(key => [fieldId(source.id, key), key.value] as const))))
  const [error, setError] = React.useState<string | null>(null)
  const [isSaving, setSaving] = React.useState(false)
  const base = React.useId()
  const sameOpening = useSameOpening()
  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    if (isSaving) return
    const isThisOne = sameOpening()
    setSaving(true)
    setError(null)
    try {
      await onSave(new Map(sources.map(source => [source.id, source.secrets.flatMap(({ place, name }) => {
        const value = values.get(fieldId(source.id, { place, name }))?.trim()
        return value ? [{ place, name, value }] : []
      })])))
      if (isThisOne()) onClose()
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      setSaving(false)
    }
  }
  return (
    <Dialog open onOpenChange={isOpen => { if (!isOpen) onClose() }}>
      <DialogContent scrollBody className="sm:max-w-lg">
        <form onSubmit={event => void save(event)} className="contents">
          <DialogHeader>
            <DialogTitle>{sources.length === 1 ? t(`${W}.keys.title`, { name: sources[0]!.name }) : t(`${W}.keys.titleAll`)}</DialogTitle>
            <DialogDescription>{t(`${W}.keys.text`)}{isKept ? ` ${t(`${W}.keys.later`)}` : ''}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <SavingFields saving={isSaving} className="space-y-5">
            {sources.map(source => (
              <fieldset key={source.id} className="min-w-0 space-y-3">
                {sources.length > 1 && <legend className="text-label font-semibold [overflow-wrap:anywhere]">{source.name}</legend>}
                {source.secrets.map(secret => {
                  const id = fieldId(source.id, secret)
                  return (
                    <div key={id} className="space-y-1">
                      <label htmlFor={`${base}${id}`} className="block text-label [overflow-wrap:anywhere]">{secret.name}</label>
                      <Input
                        id={`${base}${id}`} type="password" {...KEY_FIELD} value={values.get(id) ?? ''} aria-describedby={`${base}${id}-about`}
                        onChange={event => { const { value } = event.target; setValues(before => new Map(before).set(id, value)) }}
                      />
                      <p id={`${base}${id}-about`} className="text-label-sm text-secondary">{t(`${W}.keys.${secret.place}`)}{secret.isSet ? `. ${t(`${W}.keys.isSet`)}` : ''}</p>
                    </div>
                  )
                })}
              </fieldset>
            ))}
            </SavingFields>
            {error && <p role="alert" className="text-label text-destructive [overflow-wrap:anywhere]">{t(`${W}.keys.failed`, { reason: error })}</p>}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={isSaving}>{t(isKept ? `${W}.keys.note` : `${W}.keys.save`)}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
const fieldId = (source: string, key: { place: string; name: string }): string => `${source}|${key.place}|${key.name}`

export interface ReadEntry { id: string; name: string; about: string; text: string }
export const readEntryOf = (t: Translate, item: SetupItem): ReadEntry => ({ id: item.id, name: item.kind === 'hook' ? whenText(t, item) : shownName(item), about: `${toolName(item.tool)} · ${item.from}`, text: item.text ?? '' })

/** Word for word. `onLetRun`: a person has read it and lets it run from now on. */
export function ReadDialog({ title, description, entries, onLetRun, onClose }: { title: string; description: string; entries: readonly ReadEntry[]; onLetRun?: () => Promise<void>; onClose: () => void }) {
  const { t } = useTranslation()
  const [error, setError] = React.useState<string | null>(null)
  const [isBusy, setBusy] = React.useState(false)
  const letRun = async () => {
    setBusy(true)
    setError(null)
    try { await onLetRun!(); onClose() } catch (failure) { setError(errorText(failure)) } finally { setBusy(false) }
  }
  return (
    <Dialog open onOpenChange={isOpen => { if (!isOpen) onClose() }}>
      <DialogContent scrollBody className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {entries.map(entry => (
            <section key={entry.id} aria-label={entry.name} className="min-w-0 space-y-1">
              <p className="text-label font-medium [overflow-wrap:anywhere]"><bdi>{entry.name}</bdi></p>
              <p className="text-label-sm text-secondary [overflow-wrap:anywhere]">{entry.about}</p>
              {/* Never read as Markdown or HTML: what stands there is what would run */}
              <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-sunken px-3 py-2 font-mono text-mono-ui [overflow-wrap:anywhere]" tabIndex={0} dir="ltr">{entry.text}</pre>
            </section>
          ))}
          {error && <p role="alert" className="text-label text-destructive [overflow-wrap:anywhere]">{t(`${W}.waiting.letRunFailed`, { reason: error })}</p>}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose}>{t(`${W}.read.close`)}</Button>
          {onLetRun && <Button type="button" disabled={isBusy} onClick={() => void letRun()}>{t(`${W}.waiting.letRun`)}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
