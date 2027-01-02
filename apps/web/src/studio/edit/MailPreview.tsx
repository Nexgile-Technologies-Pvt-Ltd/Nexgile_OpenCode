/** How somebody will read the email of a question or of an approval (FLW-9): the words of the package with made-up values, in each language. */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PackageModel } from '@nexgile/agent-spec/files'
import { sampleMail, type MailLanguage } from '@nexgile/agent-spec/mails'
import { partOfPath, type PartName, type StepPath } from '@nexgile/agent-spec/schema'
import { serverNow } from '../../server-clock'
import { FOCUS } from '../changes/parts'
import { formatLanguageName, formatList } from '../../format'

/** Whether this is the field "mail" or "outside" of an approval, or of the step at `own`. A person can call a field of an input the same. */
export const isAboutMail = (part: PartName, path: StepPath, own: StepPath): boolean =>
  (path.at(-1) === 'mail' || path.at(-1) === 'outside') && (part === 'actions' ? path.length === 2 && path[0] === 'approval' : part === 'workflows' && own.length > 0 && path.length === own.length + 1 && own.every((name, index) => path[index] === name))

export interface MailPreviewProps {
  model: PackageModel
  file: string
  /** Of the field "mail". */
  path: StepPath
}

export function MailPreview({ model, file, path }: MailPreviewProps) {
  const { t } = useTranslation()
  const [wanted, setWanted] = useState<MailLanguage | null>(null)
  /** The days in it stay the same while somebody writes. */
  const [at] = useState(() => ({ now: new Date(serverNow()), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }))
  const { part, id = '' } = partOfPath(file)!
  const place = path.join('.')
  // The path is a new list each time the page is drawn
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const mail = useMemo(() => sampleMail(model, part === 'actions' ? { action: id } : { workflow: id, step: path.slice(0, -1) }, wanted, at), [model, part, id, place, wanted, at])
  const kindsOf = (isNamed: boolean) => formatList(mail!.needs.filter((one) => one.isNamed === isNamed).map(({ kind }) => t(`studio.changes.word.inMail.${kind}`)))
  return (
    <section aria-label={t('studio.mail.label')} className="mt-1 flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-sunken p-3" data-mail-preview={mail?.language ?? ''}>
      <div className="flex min-h-7 min-w-0 flex-wrap items-center justify-between gap-2">
        <h4 className="text-label-sm font-medium">{t('studio.mail.label')}</h4>
        {mail && mail.languages.length > 1 && (
          <div role="group" aria-label={t('studio.mail.language')} className="flex gap-1">
            {mail.languages.map((one) => (
              <button key={one} type="button" aria-pressed={mail.language === one} onClick={() => setWanted(one)} className={`h-7 rounded-md px-2 text-label-sm font-medium hover:bg-fill-hover ${FOCUS} ${mail.language === one ? 'bg-accent-tint text-accent' : ''}`} data-mail-language={one}>{formatLanguageName(one)}</button>
            ))}
          </div>
        )}
      </div>
      {!mail && <p className="text-label-sm text-secondary">{t('studio.mail.unreadable')}</p>}
      {mail && (
        <>
          <article className="flex min-w-0 flex-col gap-2.5 rounded-md border border-border bg-raised p-3 text-label wrap-anywhere">
            <p className="text-label-sm text-secondary">{!mail.outside ? t('studio.mail.toArea') : mail.outside.more > 0 ? t('studio.mail.toMore', { address: mail.outside.to, count: mail.outside.more }) : t('studio.mail.to', { address: mail.outside.to })}</p>
            <div lang={mail.language} dir="ltr" className="flex min-w-0 flex-col gap-2.5" data-mail-drawing="">
              <p className="text-label-lg font-semibold" data-mail-subject="">{mail.subject}</p>
              {mail.outside && <p>{mail.outside.greeting}</p>}
              <p className="whitespace-pre-line" data-mail-text="">{mail.text}</p>
              {mail.facts.length > 0 && (
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1" data-mail-facts="">
                  {mail.facts.map(({ label, value }, index) => <div key={index} className="contents"><dt className="text-secondary">{label}</dt><dd className="min-w-0">{value}</dd></div>)}
                </dl>
              )}
              {mail.outside && (
                <>
                  <p><span className="inline-block rounded-lg bg-accent-solid px-3.5 py-1.5 font-medium text-on-accent">{mail.outside.open}</span></p>
                  {mail.outside.no !== null && <p><span className="text-accent underline" data-mail-no="">{mail.outside.no}</span></p>}
                  <p>{mail.outside.reply}</p>
                  <p className="text-label-sm text-secondary">{mail.outside.only}</p>
                  <p className="text-label-sm text-secondary whitespace-pre-line">{[model.manifest?.title, mail.outside.program].filter(Boolean).join('\n')}</p>
                </>
              )}
            </div>
          </article>
          <div className="flex min-w-0 flex-col gap-1 text-label-sm text-secondary">
            <p>{t('studio.mail.madeUp')}</p>
            {mail.needs.length === 0 && <p>{t('studio.mail.free')}</p>}
            {kindsOf(true) && <p data-mail-needs="">{t('studio.mail.needs', { kinds: kindsOf(true) })}</p>}
            {kindsOf(false) && <p className="text-destructive" data-mail-not-named="">{t('studio.mail.notNamed', { kinds: kindsOf(false), field: t('studio.form.label.allow') })}</p>}
            {mail.outside && <p>{t('studio.mail.replies')}</p>}
          </div>
        </>
      )}
    </section>
  )
}
