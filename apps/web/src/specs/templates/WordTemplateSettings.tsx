/**
 * The organisation's Word template (SGN-3) at the end of the Templates tab: the look of every Word file made from its
 * documents. Everyone who opens the tab sees which one it is; the organisation's owners and admins upload one (`.docx` or
 * `.dotx`, sent as it is and cleaned by the server), replace it, or take it away, which asks again first. After an
 * upload the section says what was found in it, and which styles the built-in ones stand in for.
 */
import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { DOCX_CONTENT_TYPE, DOTX_CONTENT_TYPE, memberAllows, type MemberStanding, type PlatformClient, withoutBidiControls, WORD_TEMPLATE_LIMITS, type WordTemplate, type WordTemplateRefusal } from '@nexgile/platform-client'
import { formatDate, formatList } from '../../format'
import { DangerButton, Notice, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { codeOf, reasonOf } from '../../shell/errors'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { bytesOf } from '../../host/files/file-gone'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PROJECT_SETTINGS_SECTION } from '../components/ProjectSettingsParts'
import { DOCUMENT_FILES_FLAG } from '../doc-files/model'
import { specsProblem, unlessGone, type SpecsProblem } from '../specs-errors'

const REFUSAL_KEYS: Record<WordTemplateRefusal, string> = {
  not_word: 'specs.docFiles.template.refused.notWord',
  macros: 'specs.docFiles.template.refused.macros',
  too_large: 'specs.docFiles.template.refused.tooLarge',
  unreadable: 'specs.docFiles.template.refused.unreadable',
}

export function templateProblem(error: unknown): SpecsProblem {
  if (codeOf(error) === 'payload_too_large') return { key: REFUSAL_KEYS.too_large }
  if (codeOf(error) === 'word_template_refused') {
    const reason = reasonOf(error)
    return { key: reason && Object.hasOwn(REFUSAL_KEYS, reason) ? REFUSAL_KEYS[reason as WordTemplateRefusal] : REFUSAL_KEYS.unreadable }
  }
  return specsProblem(error)
}

/** What can be said about a file before it is sent. */
export function refusedFile(file: Pick<File, 'name' | 'size'>): SpecsProblem | null {
  if (!/\.do[ct]x$/i.test(file.name)) return { key: REFUSAL_KEYS.not_word }
  return file.size > WORD_TEMPLATE_LIMITS.bytes ? { key: REFUSAL_KEYS.too_large } : null
}

type Loaded = { status: 'loading' } | { status: 'ready'; value: WordTemplate | null } | { status: 'error'; problem: SpecsProblem }

/** What the template has, and which built-in styles stand in. */
export function WordTemplateFacts({ template }: { template: WordTemplate }) {
  const { t } = useTranslation()
  const { found } = template
  return (
    <div className="flex flex-col gap-1 text-label-sm" data-word-template={template.name}>
      <p className="font-medium" {...nameProps(template.name, 120)} />
      <p className="text-foreground/70">
        {template.updatedByName ? t('specs.docFiles.template.uploadedBy', { name: template.updatedByName, date: formatDate(template.updatedAt) }) : t('specs.docFiles.template.uploaded', { date: formatDate(template.updatedAt) })}
      </p>
      <ul className="list-disc ps-5">
        <li data-word-template-header={found.header}>{t(found.header ? 'specs.docFiles.template.header' : 'specs.docFiles.template.noHeader')}</li>
        <li data-word-template-footer={found.footer}>{t(found.footer ? 'specs.docFiles.template.footer' : 'specs.docFiles.template.noFooter')}</li>
        <li data-word-template-missing={found.missingStyles.length}>
          {found.missingStyles.length === 0 ? t('specs.docFiles.template.allStyles') : t('specs.docFiles.template.missingStyles', { styles: formatList(found.missingStyles) })}
        </li>
      </ul>
    </div>
  )
}

export function WordTemplateSettings({ org, client }: { org: MemberStanding & Pick<CurrentOrg, 'orgId'>; client: Pick<PlatformClient, 'call'> }) {
  const { t } = useTranslation()
  const id = useId()
  const on = useFlag(DOCUMENT_FILES_FLAG, org.orgId)
  const editable = memberAllows(org, 'specs.manage')
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' })
  const [busy, setBusy] = useState<'upload' | 'remove' | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [done, setDone] = useState<'saved' | 'removed' | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    setLoaded({ status: 'loading' })
    try {
      setLoaded({ status: 'ready', value: (await client.call('specs.wordTemplate.get', { params: { orgId: org.orgId } })).template })
    } catch (error) {
      setLoaded({ status: 'error', problem: specsProblem(error) })
    }
  }, [client, org.orgId])

  useEffect(() => {
    if (on) void load()
  }, [load, on])

  if (!on) return null
  const template = loaded.status === 'ready' ? loaded.value : null

  async function change(what: 'upload' | 'remove', run: () => Promise<WordTemplate | null>) {
    setBusy(what)
    setProblem(null)
    setDone(null)
    try {
      setLoaded({ status: 'ready', value: await run() })
      setConfirming(false)
      setDone(what === 'upload' ? 'saved' : 'removed')
    } catch (error) {
      setProblem(templateProblem(error))
    } finally {
      setBusy(null)
    }
  }

  function picked(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    // the same file can be picked again after it was changed
    event.target.value = ''
    if (!file || busy) return
    const refused = refusedFile(file)
    if (refused) {
      setDone(null)
      setProblem(refused)
      return
    }
    void change('upload', async () => {
      const contentType = /\.dotx$/i.test(file.name) ? DOTX_CONTENT_TYPE : DOCX_CONTENT_TYPE
      const bytes = await bytesOf(file)
      return (await client.call('specs.wordTemplate.put', { params: { orgId: org.orgId }, query: { name: withoutBidiControls(file.name).slice(0, WORD_TEMPLATE_LIMITS.nameChars).replace(/[\uD800-\uDBFF]$/, '') } }, { rawBody: { contentType, bytes } })).template
    })
  }

  return (
    <section aria-labelledby={`${id}-title`} className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-4`} data-word-template-settings={loaded.status}>
      <div className="flex flex-col gap-1">
        <h3 id={`${id}-title`} className="text-label font-semibold">{t('specs.docFiles.template.title')}</h3>
        <p className="text-label-sm text-foreground/70">{t('specs.docFiles.template.description')} {t('specs.docFiles.template.pdf')}</p>
      </div>
      {loaded.status === 'loading' && <SkeletonRows rows={1} />}
      {loaded.status === 'error' && <SpecsProblemNotice problem={loaded.problem} onRetry={() => void load()} />}
      {loaded.status === 'ready' && (template ? <WordTemplateFacts template={template} /> : <p className="text-label-sm" data-word-template="">{t('specs.docFiles.template.none')}</p>)}
      <div aria-live="polite" className="empty:-mt-4">
        {done && <Notice tone="info">{t(done === 'saved' ? 'specs.docFiles.template.saved' : 'specs.docFiles.template.removed')}</Notice>}
        <SpecsProblemNotice problem={problem} />
      </div>
      {loaded.status === 'ready' && !editable && <p className="text-label-sm text-foreground/70">{t('specs.docFiles.template.readOnly')}</p>}
      {loaded.status === 'ready' && editable && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <input ref={input} type="file" accept=".docx,.dotx" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={picked} data-word-template-file="" />
            <SecondaryButton onClick={() => input.current?.click()} disabled={busy !== null} aria-describedby={`${id}-hint`} data-word-template-upload="">
              {busy === 'upload' ? t('specs.docFiles.template.uploading') : t(template ? 'specs.docFiles.template.replace' : 'specs.docFiles.template.upload')}
            </SecondaryButton>
            {template && !confirming && (
              <SecondaryButton onClick={() => setConfirming(true)} disabled={busy !== null} data-word-template-remove="">{t('specs.docFiles.template.remove')}</SecondaryButton>
            )}
            {template && confirming && (
              <div role="group" aria-label={t('specs.docFiles.template.remove')} className="flex flex-wrap gap-2">
                <DangerButton
                  autoFocus
                  onClick={() =>
                    void change('remove', async () => {
                      await unlessGone(client.call('specs.wordTemplate.delete', { params: { orgId: org.orgId } }))
                      return null
                    })
                  }
                  disabled={busy !== null}
                  data-word-template-remove-confirm=""
                >
                  {busy === 'remove' ? t('specs.docFiles.template.removing') : t('specs.docFiles.template.removeConfirm')}
                </DangerButton>
                <SecondaryButton onClick={() => setConfirming(false)} disabled={busy !== null}>{t('specs.docFiles.cancel')}</SecondaryButton>
              </div>
            )}
          </div>
          <div id={`${id}-hint`} className="flex flex-col gap-1 text-label-sm text-foreground/70">
            <p>{t('specs.docFiles.template.hint', { mb: WORD_TEMPLATE_LIMITS.bytes / 1024 / 1024 })}</p>
            <p>{t('specs.docFiles.template.placeholders', { placeholders: '{{title}}, {{project}}, {{version}}, {{state}}, {{date}}, {{label}}' })}</p>
          </div>
        </>
      )}
    </section>
  )
}
