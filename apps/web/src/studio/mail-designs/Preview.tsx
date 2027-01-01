/**
 * How an email looks in this design: on a telephone, on a computer and on a dark screen. The same program draws it that writes the emails, with made-up values.
 * The email stands in a frame of its own, in which no script runs and no link leads anywhere, so nothing of it can reach the page around it.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { drawMail, hasDarkColours, type MailDesign, onScreen as asOnScreen, sampleToDesign, turnColours, wordsToDesign } from '@nexgile/agent-spec/mail-designs'
import { MAIL_LANGUAGES, type MailLanguage } from '@nexgile/agent-spec/schema'
import { formatLanguageName } from '../../format'
import { serverNow } from '../../server-clock'
import { Card } from '../content-rules/parts'
import { Segments } from '../judges/parts'
import { addressOfPicture } from './pictures'

export type Screen = 'telephone' | 'computer' | 'dark'
const SCREENS: ReadonlyArray<readonly [Screen, string]> = [['telephone', 'studio.mailDesigns.looks.telephone'], ['computer', 'studio.mailDesigns.looks.computer'], ['dark', 'studio.mailDesigns.looks.dark']]
/** How wide a mail program is there. */
const COMPUTER = 680

/** As wide as a computer, and drawn as small as the card needs it. */
function useScale(width: number | null): [at: React.RefObject<HTMLDivElement>, scale: number] {
  const at = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)
  useEffect(() => {
    if (width === null || !at.current) return setScale(1)
    const watch = new ResizeObserver(([entry]) => setScale(Math.min(1, entry!.contentRect.width / width)))
    watch.observe(at.current)
    return () => watch.disconnect()
  }, [width])
  return [at, scale]
}

export function Preview({ design, screen, onScreen }: { /** The last one that can be drawn. */ design: MailDesign; screen: Screen; onScreen(screen: Screen): void }) {
  const { t } = useTranslation()
  const [language, setLanguage] = useState<MailLanguage>('en')
  const [at] = useState(() => ({ now: new Date(serverNow()), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }))
  const isDark = screen === 'dark'
  const html = useMemo(() => drawMail(design, wordsToDesign(sampleToDesign(language, at), design.front ?? null), (_, picture) => addressOfPicture(picture)), [design, language, at])
  /** Without colours of its own for a dark screen, some mail programs turn the colours around. */
  const isTurned = isDark && !hasDarkColours(html)
  const shown = asOnScreen(html, isDark && !isTurned ? 'dark' : 'light')
  const [box, scale] = useScale(screen === 'computer' ? COMPUTER : null)
  const height = screen === 'computer' ? 30 : 34
  return (
    <Card title={t('studio.mailDesigns.looks.title')} name="looks" aside={<Segments name="screen" label={t('studio.mailDesigns.looks.where')} value={screen} options={SCREENS.map(([one, words]) => [one, t(words)] as const)} onChange={onScreen} />}>
      <div ref={box} className={`mx-auto w-full min-w-0 overflow-hidden outline-offset-2 outline-[var(--focus-ring)] has-[iframe[data-focus]]:outline-2 ${screen === 'computer' ? 'rounded-lg border border-border' : 'max-w-[23.5rem] rounded-[1.75rem] border-[10px] border-[#22272c]'}`} style={{ height: `${height}rem` }} data-mail-screen={screen} data-turned={isTurned || undefined}>
        <iframe
          key={`${isTurned}`} title={t('studio.mailDesigns.looks.frame')} srcDoc={shown} sandbox="allow-same-origin" referrerPolicy="no-referrer"
          onLoad={({ currentTarget }) => { if (isTurned && currentTarget.contentWindow) turnColours('light_grounds', currentTarget.contentWindow) }}
          className="block border-0 outline-none"
          style={{ backgroundColor: isDark ? '#111827' : '#ffffff', ...(screen === 'computer' ? { width: COMPUTER, height: `${height / scale}rem`, transform: `scale(${scale})`, transformOrigin: '0 0' } : { width: '100%', height: '100%' }) }}
        />
      </div>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 flex-1 basis-48 text-label-sm text-secondary" data-looks-note="">{t(isTurned ? 'studio.mailDesigns.looks.turned' : 'studio.mailDesigns.looks.madeUp')}</p>
        <Segments<MailLanguage> name="language" label={t('studio.mailDesigns.looks.language')} value={language} options={MAIL_LANGUAGES.map((one) => [one, formatLanguageName(one)] as const)} onChange={setLanguage} />
      </div>
    </Card>
  )
}
