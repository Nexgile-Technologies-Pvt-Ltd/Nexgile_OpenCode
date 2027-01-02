/** Connects a scanner (SCN-3), or changes one: where it is, its key, and in which direction states go. A key goes only to the platform; what stands here shows none. */
import { KEY_FIELD } from '@nexgile/ui/key-field'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FINDING_SOURCE_KINDS, FINDING_SOURCE_LIMITS as L, SNYK_ADDRESSES, type AddFindingSourceBody, type FindingSource, type FindingSourceKind } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SettingsSwitch } from '../../settings/components/SettingsSwitch'
import { useUnsentFields } from '../../studio/unsent'
import { Labelled, saidOf } from '../Labelled'
import { useStep } from '../use-step'
import { FIELD, FOCUS, Refused } from './parts'
import { type ScannerField, scannerProblem } from './problems'
import { hasKeyOfItsOwn, SCANNER_KEYS } from './scanner-words'
import type { SecurityClient } from './use-findings'

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

function Switch({ name, label, hint, checked, disabled, onChange }: { name: string; label: string; hint: string; checked: boolean; disabled: boolean; onChange(isOn: boolean): void }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4 text-label">
      <span className="min-w-0">{label}<span className="block text-label-sm text-secondary">{hint}</span></span>
      <SettingsSwitch checked={checked} disabled={disabled} onChange={({ target }) => onChange(target.checked)} data-scanner-switch={name} />
    </label>
  )
}

/** The key of a scanner. It is never kept in the browser, so it is typed again after a sign-in. */
function KeyField({ id, kind, isNew, value, busy, problem, onChange }: { id: string; kind: 'sonarqube' | 'snyk'; isNew: boolean; value: string; busy: boolean; problem: string | null; onChange(key: string): void }) {
  const { t } = useTranslation()
  return (
    <Labelled id={id} label={t(isNew ? 'web.security.scanners.add.key' : 'web.security.scanners.change.key')} hint={t(kind === 'snyk' ? 'web.security.scanners.add.keySnyk' : 'web.security.scanners.add.keySonarqube')} problem={problem}>
      <input {...saidOf(id, true, problem)} type="password" dir="ltr" {...KEY_FIELD} maxLength={L.key} value={value} readOnly={busy} onChange={({ target }) => onChange(target.value)} className={`${FIELD} h-9 w-full`} data-scanner-field="key" />
    </Labelled>
  )
}

export function AddScanner({ client, orgId, onClose, onAdded }: { client: SecurityClient; orgId: string; onClose(): void; onAdded(source: FindingSource): void }) {
  const { t } = useTranslation()
  const id = useId()
  // The key is the one thing that is not kept in the browser: after a new sign-in it is typed again
  const { fields, type, forget } = useUnsentFields('security.scanner', { kind: 'github', where: 'server', address: '', organisation: '', region: SNYK_ADDRESSES[0] as string, snyk: '', result: '', takesNew: 'yes', writesBack: 'no' })
  const kind: FindingSourceKind = FINDING_SOURCE_KINDS.find((one) => one === fields.kind) ?? 'github'
  const isCloud = fields.where === 'cloud'
  const [key, setKey] = useState('')
  const [takesNew, writesBack] = [fields.takesNew === 'yes', fields.writesBack === 'yes']
  const [isPressed, setPressed] = useState(false)
  const { busy, error, run, clear } = useStep()
  const said = error === null ? null : scannerProblem(error, kind)
  const text = (one: string) => one.trim()
  const missing: Partial<Record<ScannerField, string>> = {
    ...(kind === 'sonarqube' && !isCloud && !text(fields.address).startsWith('https://') && { address: t('web.security.scanners.add.addressWrong') }),
    ...(kind === 'sonarqube' && isCloud && text(fields.organisation) === '' && { account: t('web.security.scanners.add.organisationMissing') }),
    ...(kind === 'snyk' && !UUID.test(text(fields.snyk)) && { account: t('web.security.scanners.add.snykWrong') }),
    ...(hasKeyOfItsOwn(kind) && text(key) === '' && { key: t('web.security.scanners.add.keyMissing') }),
    ...(kind === 'pipeline' && text(fields.result) === '' && { result: t('web.security.scanners.add.resultMissing') }),
  }
  const problemAt = (field: ScannerField): string | null => (isPressed ? missing[field] : undefined) ?? (said?.field === field ? t(said.key, said.values) : null)
  const change = (what: () => void) => { what(); clear() }
  const add = () => {
    setPressed(true)
    if (Object.keys(missing).length > 0) return
    const body: AddFindingSourceBody = kind === 'sonarqube' ? { kind, key: text(key), takesNew, writesBack, ...(isCloud ? { account: text(fields.organisation) } : { address: text(fields.address) }) }
      : kind === 'snyk' ? { kind, key: text(key), takesNew, writesBack, account: text(fields.snyk), address: SNYK_ADDRESSES.find((one) => one === fields.region) ?? SNYK_ADDRESSES[0] }
        : kind === 'pipeline' ? { kind, result: text(fields.result), takesNew } : { kind, takesNew, writesBack }
    run(async () => {
      const source = await client.call('security.sources.add', { params: { orgId }, body })
      forget()
      onAdded(source)
    })
  }
  const field = (name: 'address' | 'organisation' | 'snyk' | 'result', at: ScannerField, label: string, hint: string, max: number, placeholder?: string) => {
    const [own, problem] = [`${id}-${name}`, problemAt(at)]
    return (
      <Labelled id={own} label={label} hint={hint} problem={problem}>
        <input {...saidOf(own, true, problem)} type="text" dir="ltr" autoCapitalize="off" autoComplete="off" spellCheck={false} maxLength={max} placeholder={placeholder} value={fields[name]} readOnly={busy} onChange={({ target }) => change(() => type(name, target.value))} className={`${FIELD} h-9 w-full`} data-scanner-field={at} />
      </Labelled>
    )
  }
  return (
    <SettingsDialog
      name="add-scanner" wide="lg" scrollBody busy={busy} title={t('web.security.scanners.add.title')} description={<p>{t('web.security.scanners.add.about')}</p>} onClose={onClose} onSubmit={add}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy} data-save="">{t(busy ? 'web.security.scanners.add.busy' : 'web.security.scanners.add.save')}</PrimaryButton></>}
    >
      <fieldset className="flex min-w-0 flex-col gap-1.5">
        <legend className="mb-1 text-label-sm font-medium">{t('web.security.scanners.add.which')}</legend>
        <div className="grid min-w-0 gap-1.5 sm:grid-cols-2">
          {FINDING_SOURCE_KINDS.map((one) => (
            <label key={one} className={`flex min-h-11 min-w-0 cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-label has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent ${kind === one ? 'border-accent bg-accent-tint' : 'border-border hover:bg-fill-hover'}`}>
              <input type="radio" name={`${id}-kind`} value={one} checked={kind === one} disabled={busy} onChange={() => { type('kind', one); setPressed(false); setKey(''); clear() }} className="mt-0.5 size-4 shrink-0 accent-accent outline-none" data-scanner-kind={one} />
              <span className="min-w-0"><span className="font-medium">{t(SCANNER_KEYS[one].name)}</span><span className="block text-label-sm text-secondary">{t(SCANNER_KEYS[one].about)}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
      {kind === 'sonarqube' && (
        <fieldset className="flex min-w-0 flex-col gap-3">
          <legend className="mb-1.5 text-label-sm font-medium">{t('web.security.scanners.add.where')}</legend>
          <div className="flex min-w-0 flex-wrap gap-x-5 gap-y-1">
            {[false, true].map((cloud) => (
              <label key={String(cloud)} className="flex min-h-8 cursor-pointer items-center gap-2 text-label">
                <input type="radio" name={`${id}-where`} checked={isCloud === cloud} disabled={busy} onChange={() => change(() => type('where', cloud ? 'cloud' : 'server'))} className={`size-4 shrink-0 accent-accent ${FOCUS}`} data-scanner-cloud={String(cloud)} />{t(cloud ? 'web.security.scanners.add.cloud' : 'web.security.scanners.add.ownServer')}
              </label>
            ))}
          </div>
          {isCloud ? field('organisation', 'account', t('web.security.scanners.add.organisation'), t('web.security.scanners.add.organisationHint'), L.account) : field('address', 'address', t('web.security.scanners.add.address'), t('web.security.scanners.add.addressHint'), L.address, 'https://sonar.example.com')}
        </fieldset>
      )}
      {kind === 'snyk' && (
        <>
          <Labelled id={`${id}-region`} label={t('web.security.scanners.add.region')} hint={t('web.security.scanners.add.regionHint')} problem={problemAt('address')}>
            <select {...saidOf(`${id}-region`, true, problemAt('address'))} value={fields.region} disabled={busy} onChange={({ target }) => change(() => type('region', target.value))} className={`${FIELD} h-9 w-full`} data-scanner-field="region">
              {SNYK_ADDRESSES.map((one) => <option key={one} value={one}>{new URL(one).host}</option>)}
            </select>
          </Labelled>
          {field('snyk', 'account', t('web.security.scanners.add.snyk'), t('web.security.scanners.add.snykHint'), L.account)}
        </>
      )}
      {hasKeyOfItsOwn(kind) && <KeyField id={`${id}-key`} kind={kind} isNew value={key} busy={busy} problem={problemAt('key')} onChange={(next) => change(() => setKey(next))} />}
      {kind === 'pipeline' && field('result', 'result', t('web.security.scanners.add.result'), t('web.security.scanners.add.resultHint'), L.result, 'sarif')}
      <Switch name="new" label={t('web.security.scanners.takesNew')} hint={t('web.security.scanners.takesNewHint')} checked={takesNew} disabled={busy} onChange={(on) => type('takesNew', on ? 'yes' : 'no')} />
      {kind !== 'pipeline' && <Switch name="back" label={t('web.security.scanners.writesBack')} hint={t('web.security.scanners.writesBackHint')} checked={writesBack} disabled={busy} onChange={(on) => type('writesBack', on ? 'yes' : 'no')} />}
      {(said === null || said.field === null) && <Refused error={error} {...(said && { problem: said })} />}
    </SettingsDialog>
  )
}

export function ChangeScanner({ client, orgId, source, onClose, onChanged, onOld }: { client: SecurityClient; orgId: string; source: FindingSource; onClose(): void; onChanged(source: FindingSource): void; onOld(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { kind, version } = source
  const [key, setKey] = useState('')
  const [typed, setTyped] = useState<{ result?: string; takesNew?: boolean; writesBack?: boolean }>({})
  const [isPressed, setPressed] = useState(false)
  const { busy, error, run, clear } = useStep()
  const now = { result: source.result ?? '', takesNew: source.takesNew, writesBack: source.writesBack, ...typed }
  const said = error === null ? null : scannerProblem(error, kind)
  const resultProblem = isPressed && kind === 'pipeline' && now.result.trim() === '' ? t('web.security.scanners.add.resultMissing') : said?.field === 'result' ? t(said.key, said.values) : null
  const save = () => {
    setPressed(true)
    if (kind === 'pipeline' && now.result.trim() === '') return
    const body = {
      version, ...(key.trim() && { key: key.trim() }), ...(typed.takesNew !== undefined && { takesNew: typed.takesNew }), ...(typed.writesBack !== undefined && { writesBack: typed.writesBack }),
      ...(kind === 'pipeline' && typed.result !== undefined && { result: typed.result.trim() }),
    }
    run(async () => {
      try {
        onChanged(await client.call('security.sources.change', { params: { orgId, sourceId: source.id }, body }))
      } catch (error) {
        // what somebody else said meanwhile is read, and what was chosen here stays chosen
        if (scannerProblem(error, kind).isOld) onOld()
        throw error
      }
    })
  }
  return (
    <SettingsDialog
      name="change-scanner" wide busy={busy} title={t('web.security.scanners.change.title', { name: written(source.name) })} onClose={onClose} onSubmit={save}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy} data-save="">{t('web.security.say.save')}</PrimaryButton></>}
    >
      {hasKeyOfItsOwn(kind) && <KeyField id={`${id}-key`} kind={kind} isNew={false} value={key} busy={busy} problem={said?.field === 'key' ? t(said.key, said.values) : null} onChange={(next) => { setKey(next); clear() }} />}
      {kind === 'pipeline' && (
        <Labelled id={`${id}-result`} label={t('web.security.scanners.add.result')} hint={t('web.security.scanners.add.resultHint')} problem={resultProblem}>
          <input {...saidOf(`${id}-result`, true, resultProblem)} type="text" dir="ltr" autoCapitalize="off" autoComplete="off" spellCheck={false} maxLength={L.result} value={now.result} readOnly={busy} onChange={({ target }) => { setTyped({ ...typed, result: target.value }); clear() }} className={`${FIELD} h-9 w-full`} data-scanner-field="result" />
        </Labelled>
      )}
      <Switch name="new" label={t('web.security.scanners.takesNew')} hint={t('web.security.scanners.takesNewHint')} checked={now.takesNew} disabled={busy} onChange={(takesNew) => setTyped({ ...typed, takesNew })} />
      {source.mayWriteBack && <Switch name="back" label={t('web.security.scanners.writesBack')} hint={t('web.security.scanners.writesBackHint')} checked={now.writesBack} disabled={busy} onChange={(writesBack) => setTyped({ ...typed, writesBack })} />}
      {(said === null || said.field === null) && <Refused error={error} {...(said && { problem: said })} />}
    </SettingsDialog>
  )
}
