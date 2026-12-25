/**
 * SRC-11: of a file whose text alone is kept here, the way to the file itself, where its preview and its download would be: a
 * link to it in its document system (a new tab, no referrer, `https` only), which lets in who may read it there. Without an
 * address the words say where it is.
 */
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import type { KnowledgeOriginalPlace } from '@nexgile/platform-client'
import { originalHref } from './model'
import { systemOf } from './readers-model'

export interface FileAtSource {
  name: string
  atSource?: { url: string | null }
  attachedTo: { name: string } | null
  source: KnowledgeOriginalPlace['source']
}

/** What names one version of the file `name` says where that version is. */
export const fileAt = (name: string, place: KnowledgeOriginalPlace): FileAtSource => ({ name, atSource: place, attachedTo: place.email === null ? null : { name: place.email }, source: place.source })

export function OpenAtSource({ file, className }: { file: FileAtSource; className: string }) {
  const { t } = useTranslation()
  if (!file.atSource) return null
  const href = originalHref(file.atSource.url)
  // an attached file has no page of its own there: its email has
  const email = file.source === null ? file.attachedTo?.name : undefined
  const system = file.source ? (systemOf(file.source.kind) ?? file.source.name) : ''
  if (!href) return <span data-knowledge-at-source="">{t(email === undefined ? 'specs.knowledge.originals.file.away' : 'specs.knowledge.originals.file.awayEmail', { email: email ?? '' })}</span>
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer nofollow"
      referrerPolicy="no-referrer"
      className={className}
      aria-label={email === undefined ? t('specs.knowledge.originals.file.openOf', { name: file.name, system }) : t('specs.knowledge.originals.file.openEmailOf', { name: file.name, email })}
      data-knowledge-at-source=""
    >
      {email === undefined ? t('specs.knowledge.originals.file.open', { system }) : t('specs.knowledge.originals.file.openEmail')}
      <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
    </a>
  )
}
