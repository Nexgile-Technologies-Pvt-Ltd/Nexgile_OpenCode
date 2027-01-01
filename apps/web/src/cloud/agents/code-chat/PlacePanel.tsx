/** WIS-2: a place that an answer names, opened beside the chat: the lines around it as they were at the commit of the index, and the way to the same line at the Git host. */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUpRight, ChevronRight, X } from 'lucide-react'
import type { CoworkCodePlace } from '@nexgile/platform-client'
import { apart, nameProps } from '../../../shell/display'
import { hostNameKey } from '../../../shell/git-host-name'
import { placeWords } from './code-chat'

export function PlacePanel({ place, name, isCovering, onClose }: { place: CoworkCodePlace; /** Of its repository, as the answer calls it. */ name: string; /** It lies over the chat, because both do not fit beside each other. */ isCovering: boolean; onClose(): void }) {
  const { t } = useTranslation()
  const { path, line, to = line, commit, branch, url, from, text, provider } = place
  const close = useRef<HTMLButtonElement>(null)
  const here = useRef<HTMLDivElement>(null)
  // The focus goes into what was opened. Whoever closes it is taken back to the place in the answer
  useEffect(() => {
    close.current?.focus()
    here.current?.scrollIntoView({ block: 'center', inline: 'nearest' })
  }, [place])
  const title = `${name}/${path}`
  const short = commit.slice(0, 7)
  return (
    <section className="code-place" role={isCovering ? 'dialog' : 'complementary'} aria-modal={isCovering || undefined} aria-label={t('cloud.cowork.code.placeAt', { name: apart(`${name}/${placeWords(place)}`) })} data-code-place-panel={place.at}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        onClose()
      }}>
      <header>
        <h3 {...nameProps(title, 200)} title={title} />
        <span className="text-label-sm text-secondary" title={commit}>{branch ? t('cloud.cowork.code.branchAt', { branch: apart(branch), commit: short }) : short}</span>
        <button ref={close} type="button" className="direct-action" aria-label={t('common.close')} onClick={onClose}><X aria-hidden="true" /></button>
      </header>
      <div className="code-place-text" dir="ltr" tabIndex={0} role="group" aria-label={t('cloud.cowork.code.lines', { from: String(from), to: String(from + text.split('\n').length - 1) })}>
        <div>
          {text.split('\n').map((one, i) => {
            const n = from + i
            const isMeant = n >= line && n <= to
            return (
              <div key={n} ref={n === line ? here : undefined} data-line={n} data-meant={isMeant ? '' : undefined}>
                <span className="code-place-number">{n}</span>
                <span className="code-place-sign">{isMeant && <><ChevronRight aria-hidden="true" /><span className="sr-only">{t('cloud.cowork.code.thisLine')}</span></>}</span>
                <code>{one || ' '}</code>
              </div>
            )
          })}
        </div>
      </div>
      <footer>
        {url && <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-accent hover:underline pointer-coarse:min-h-11">
          {t('cloud.cowork.code.openAt', { host: t(hostNameKey(provider)) })}<ArrowUpRight aria-hidden="true" className="size-4" />
        </a>}
      </footer>
    </section>
  )
}
