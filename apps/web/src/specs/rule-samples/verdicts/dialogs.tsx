/** EAS-6: getting the rules of a sample as a table for experts without an account, and bringing back the one that they filled in. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RULE_SAMPLE_FILE_LIMITS, SPEC_LANGUAGES, type PlatformClient, type RuleSample, type SpecLanguageName, type VerdictFile } from '@nexgile/platform-client'
import { formatBytes, formatLanguageName, formatNumber } from '../../../format'
import { bytesOf } from '../../../host/files/file-gone'
import { PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { saveBlobAs } from '../../../settings/audit-export'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { ShellLink, SpecsProblemNotice } from '../../components/parts'
import { SPECS_FIELD, SPECS_LINK } from '../../components/specs-styles'
import { fileNameOf } from '../../demands/model'
import { useSendOf } from '../../hooks/use-send'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { describedBy, Field } from '../../parity/parts'
import { samplePath } from '../../paths'
import { sampleProblem } from '../model'
import { tooLarge, verdictProblem } from './model'

const L = RULE_SAMPLE_FILE_LIMITS
const EXCEL_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
/** What a person can choose: the ones that cannot be read are told why. */
const ACCEPT = '.xlsx,.csv,.xls,.ods,.xlsm'

interface Params {
  orgId: string
  projectId: string
  sampleId: string
}

export function SendDialog({ client, params, sample, onClose, onSent }: { client: Pick<PlatformClient, 'download'>; params: Params; sample: Pick<RuleSample, 'number' | 'size' | 'graded'>; onClose(): void; onSent(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const left = Math.max(0, sample.size - sample.graded)
  const canChoose = left > 0 && left < sample.size
  const [rules, setRules] = useState<'all' | 'open'>('all')
  const [code, setCode] = useState(false)
  const [language, setLanguage] = useState<SpecLanguageName | ''>('')
  const { busy, problem, send } = useSendOf(sampleProblem, () => {})
  const n = (count: number) => ({ count, number: formatNumber(count) })
  const save = () =>
    void send(async () => {
      const answer = await client.download('specs.ruleSamples.workbook', { params, query: { rules, code: code ? 'true' : 'false', ...(language === '' ? {} : { language }) } })
      saveBlobAs(await answer.blob(), fileNameOf(answer.headers.get('content-disposition'), `rules-${sample.number}.xlsx`))
      onSent()
    })
  return (
    <SettingsDialog
      name="verdicts-send"
      title={t('specs.verdictFiles.send.title')}
      description={t('specs.verdictFiles.send.text')}
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={save}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-verdicts-send="">{t(busy ? 'specs.verdictFiles.send.busy' : 'specs.verdictFiles.send.save')}</PrimaryButton>
        </>
      }
    >
      {canChoose && (
        <fieldset className="flex min-w-0 flex-col gap-1">
          <legend className="mb-1 text-label-sm font-medium">{t('specs.verdictFiles.send.which')}</legend>
          {(['all', 'open'] as const).map((which) => (
            <label key={which} className="flex min-h-9 min-w-0 items-center gap-2 text-label-sm pointer-coarse:min-h-11">
              <input type="radio" name={`${id}-which`} className="shrink-0" checked={rules === which} disabled={busy} onChange={() => setRules(which)} data-verdicts-which={which} />
              <span className="min-w-0 wrap-anywhere">{which === 'all' ? t('specs.verdictFiles.send.all', n(sample.size)) : t('specs.verdictFiles.send.open', n(left))}</span>
            </label>
          ))}
        </fieldset>
      )}
      <label className="flex min-w-0 items-start gap-2 text-label-sm">
        <input type="checkbox" className="mt-0.5 shrink-0" checked={code} disabled={busy} aria-describedby={`${id}-code`} onChange={(event) => setCode(event.target.checked)} data-verdicts-code="" />
        <span className="min-w-0 wrap-anywhere">
          {t('specs.verdictFiles.send.code')}
          <span id={`${id}-code`} className="block text-foreground/70">{t('specs.verdictFiles.send.codeHint')}</span>
        </span>
      </label>
      <Field id={`${id}-language`} label={t('specs.verdictFiles.send.language')} fault={null}>
        <select id={`${id}-language`} className={SPECS_FIELD} value={language} disabled={busy} onChange={(event) => setLanguage(event.target.value as typeof language)} data-verdicts-language="">
          <option value="">{t('specs.verdictFiles.send.asWritten')}</option>
          {SPEC_LANGUAGES.map((l) => <option key={l} value={l} lang={l}>{formatLanguageName(l, { locale: l })}</option>)}
        </select>
      </Field>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function BringDialog({ client, params, orgSlug, projectKey, onClose, onBrought }: { client: Pick<SpecsClient, 'call'>; params: Params; orgSlug: string; projectKey: string; onClose(): void; onBrought(file: VerdictFile): void }) {
  const { t } = useTranslation()
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [expert, setExpert] = useState('')
  const [isPressed, setPressed] = useState(false)
  const { busy, problem, send, clear } = useSendOf(verdictProblem, () => {})
  const fault = file === null ? (isPressed ? { key: 'specs.verdictFiles.bring.fileMissing' } : null) : file.size > L.fileBytes ? tooLarge() : problem?.at === 'file' ? problem : null
  const save = () => {
    setPressed(true)
    if (!file || file.size > L.fileBytes) return input.current?.focus()
    void send(async () => {
      const bytes = await bytesOf(file)
      // the page of a file hands over the id of that file too, which is nothing that this request knows
      const { orgId, projectId, sampleId } = params
      const view = await client.call(
        'specs.ruleSamples.bringFile',
        { params: { orgId, projectId, sampleId }, query: { name: file.name, ...(expert.trim() === '' ? {} : { expert }) } },
        { rawBody: { contentType: /\.csv$/i.test(file.name) ? 'text/csv' : /\.xlsx$/i.test(file.name) ? EXCEL_TYPE : 'application/octet-stream', bytes } },
      )
      onBrought(view.file)
    })
  }
  return (
    <SettingsDialog
      name="verdicts-bring"
      title={t('specs.verdictFiles.bring.title')}
      description={t('specs.verdictFiles.bring.text')}
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={save}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-verdicts-bring="">{t(busy ? 'specs.verdictFiles.bring.busy' : 'specs.verdictFiles.bring.save')}</PrimaryButton>
        </>
      }
    >
      <Field id={`${id}-file`} label={t('specs.verdictFiles.bring.file')} hint={t('specs.verdictFiles.bring.fileHint', { size: formatBytes(L.fileBytes) })} fault={fault && t(fault.key, 'values' in fault ? fault.values : undefined)}>
        <input
          ref={input}
          id={`${id}-file`}
          type="file"
          accept={ACCEPT}
          className={`${SPECS_FIELD} py-2 file:me-3`}
          disabled={busy}
          aria-invalid={fault ? true : undefined}
          aria-describedby={describedBy(`${id}-file`, true, fault !== null)}
          onChange={(event) => {
            clear()
            setFile(event.target.files?.[0] ?? null)
          }}
          data-verdicts-file=""
        />
      </Field>
      {problem?.other && <p className="text-label-sm"><ShellLink href={samplePath(orgSlug, projectKey, problem.other.systemId, problem.other.sampleId)} className={SPECS_LINK} data-verdicts-other="">{t('specs.verdictFiles.fault.toOther', { number: formatNumber(problem.other.number) })}</ShellLink></p>}
      <TextField id={`${id}-expert`} label={t('specs.verdictFiles.bring.expert')} hint={t('specs.verdictFiles.bring.expertHint')} value={expert} maxLength={L.expertChars} disabled={busy} autoComplete="off" onChange={(event) => setExpert(event.target.value)} data-verdicts-bring-expert="" />
      {problem && problem.at !== 'file' && <SpecsProblemNotice problem={problem} />}
    </SettingsDialog>
  )
}
