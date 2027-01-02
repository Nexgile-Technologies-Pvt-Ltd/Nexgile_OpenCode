/** The part of the company that an entry belongs to (CMP-4), and the way to say another one. It changes no meaning, so nobody has to approve it. */
import { useEffect, useId, useRef, useState } from 'react'
import { COMPANY_MAP_LIMITS } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { useMapText } from '../studio/ontology/map-text'
import { FIELD } from '../studio/ontology/parts'
import { TEXT_BUTTON } from '../studio/ontology/questions/form-parts'

/** `onSay`: null for whoever may only read. */
export function AreaFact({ area, areas, busy, onSay }: { area: string | null; areas: readonly string[]; busy: boolean; onSay: ((area: string | null) => void) | null }) {
  const t = useMapText()
  const id = useId()
  const [typed, setTyped] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const isOpen = typed !== null
  const wasOpen = useRef(false)
  useEffect(() => {
    if (isOpen) input.current?.focus()
    else if (wasOpen.current) opener.current?.focus()
    wasOpen.current = isOpen
  }, [isOpen])
  if (typed === null) {
    return (
      <span className="flex min-w-0 flex-wrap items-center gap-x-3" data-area={area ?? ''}>
        <span dir="auto" className={area === null ? 'text-secondary' : 'wrap-anywhere'}>{area ?? t('companyMap.noArea')}</span>
        {onSay && <button ref={opener} type="button" disabled={busy} onClick={() => setTyped(area ?? '')} aria-label={t('companyMap.write.areaChange')} className={TEXT_BUTTON} data-area-change="" data-print-hide="">{t('common.edit')}</button>}
      </span>
    )
  }
  const close = () => setTyped(null)
  return (
    <form
      className="flex min-w-0 flex-wrap items-center gap-2" data-area-form=""
      onSubmit={(event) => { event.preventDefault(); const next = typed.trim() || null; close(); if (next !== area) onSay?.(next) }}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); close() } }}
    >
      <input ref={input} type="text" dir="auto" aria-label={t('companyMap.area')} list={`${id}-areas`} maxLength={COMPANY_MAP_LIMITS.areaChars} value={typed} disabled={busy} onChange={({ target }) => setTyped(target.value)} className={`${FIELD} h-8 min-w-0 flex-1 basis-32`} />
      <datalist id={`${id}-areas`}>{areas.map((one) => <option key={one} value={one} />)}</datalist>
      <PrimaryButton type="submit" disabled={busy}>{t('common.save')}</PrimaryButton>
      <SecondaryButton onClick={close} disabled={busy}>{t('common.cancel')}</SecondaryButton>
    </form>
  )
}
