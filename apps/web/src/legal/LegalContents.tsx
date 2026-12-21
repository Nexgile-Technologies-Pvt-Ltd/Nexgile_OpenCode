import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

export interface LegalSection {
  id: string
  label: string
}

export function LegalContents({ sections, titleId }: { sections: LegalSection[]; titleId: string }) {
  const { t } = useTranslation()
  const listId = useId()
  const nav = useRef<HTMLElement>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(titleId)

  useEffect(() => {
    const main = nav.current?.closest('main')
    if (!main) return
    const headings = Array.from(main.querySelectorAll<HTMLElement>('[data-legal-document] h2[id]'))
    const update = () => {
      const top = main.getBoundingClientRect().top
      let current = titleId
      for (const heading of headings) {
        if (heading.getBoundingClientRect().top > top + 48) break
        current = heading.id
      }
      // The final sections can be too short to reach the top of the scroll area.
      if (main.scrollTop > 0 && main.scrollTop + main.clientHeight >= main.scrollHeight - 1) {
        const target = headings.find(h => h.id === window.location.hash.slice(1) && h.getBoundingClientRect().top >= top)
        current = target?.id ?? headings.at(-1)?.id ?? titleId
      }
      setActive(current)
    }
    update()
    main.addEventListener('scroll', update)
    window.addEventListener('hashchange', update)
    window.addEventListener('resize', update)
    return () => {
      main.removeEventListener('scroll', update)
      window.removeEventListener('hashchange', update)
      window.removeEventListener('resize', update)
    }
  }, [titleId])

  const label = t('web.legal.page.contents')
  return (
    <nav ref={nav} aria-label={label} className="legal-contents">
      <div className="legal-contents-label flex items-center gap-2 text-label font-semibold">
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
          <path d="M7 5h10M7 10h10M7 15h10M3 5h.4M3 10h.4M3 15h.4" />
        </svg>
        <span>{label}</span>
        <button type="button" aria-controls={listId} aria-expanded={open} onClick={() => setOpen(!open)}
          className="flex flex-1 items-center justify-between">
          {label}
          <svg aria-hidden="true" className={open ? 'rotate-180' : ''} width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="m3 6 5 5 5-5" />
          </svg>
        </button>
      </div>
      <ul id={listId} data-open={open}>
        {[{ id: titleId, label: t('web.legal.page.overview') }, ...sections].map(section => (
          <li key={section.id}>
            <a href={`#${section.id}`} aria-current={section.id === active ? 'location' : undefined} onClick={() => setOpen(false)}>
              {section.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
