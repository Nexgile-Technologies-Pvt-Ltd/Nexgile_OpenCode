/**
 * A single preview beside the sign-in form. All three panels share a grid cell so the
 * tallest example sets the height and switching products never moves the controls.
 */
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Bot, Check, Files, FileText, MessagesSquare, Monitor, Server, ShieldCheck, UsersRound, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'

function ExampleHeader({ Icon, title, children }: { Icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <div className="auth-example-head">
      <span><Icon size={18} /></span>
      <strong>{title}</strong>
      <span className="auth-chip">{children}</span>
    </div>
  )
}

function CoworkExample() {
  const { t } = useTranslation()
  const rows = [
    [t('web.entry.example.cowork.first'), t('web.entry.example.cowork.firstNotice'), t('web.entry.example.cowork.firstEnds')],
    [t('web.entry.example.cowork.second'), t('web.entry.example.cowork.secondNotice'), t('web.entry.example.cowork.secondEnds')],
  ]
  return (
    <>
      <ExampleHeader Icon={Files} title={t('web.entry.example.cowork.title')}>
        {t('web.entry.example.cowork.files')}
      </ExampleHeader>
      <div className="auth-demo-body">
        <p className="auth-asked">{t('web.entry.example.cowork.question')}</p>
        <p className="auth-reply"><img src="/favicon.svg" width="20" height="20" alt="" />{t('web.entry.example.cowork.answer')}</p>
        <table>
          <thead>
            <tr>
              <th>{t('web.entry.example.cowork.supplier')}</th>
              <th>{t('web.entry.example.cowork.notice')}</th>
              <th>{t('web.entry.example.cowork.ends')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row => <tr key={row[0]}>{row.map(cell => <td key={cell}>{cell}</td>)}</tr>)}
          </tbody>
        </table>
      </div>
    </>
  )
}

function SpecsExample() {
  const { t } = useTranslation()
  const steps = [
    [t('web.entry.example.specs.requirements'), true],
    [t('web.entry.example.specs.design'), true],
    [t('web.entry.example.specs.tasks'), false],
    [t('web.entry.example.specs.build'), false],
  ] as const
  return (
    <>
      <ExampleHeader Icon={FileText} title={t('web.entry.example.specs.title')}>
        <Check size={15} />{t('web.entry.example.specs.approved')}
      </ExampleHeader>
      <div className="auth-demo-body">
        <ol>
          {steps.map(([name, done], index) => (
            <li key={name} data-done={done || undefined}>
              <span>{done ? <Check size={16} strokeWidth={2.5} /> : index + 1}</span>
              {name}
            </li>
          ))}
        </ol>
        <p className="auth-line"><b>{t('web.entry.example.specs.requirementNumber')}</b>{t('web.entry.example.specs.requirement')}</p>
      </div>
    </>
  )
}

function StudioExample() {
  const { t } = useTranslation()
  return (
    <>
      <ExampleHeader Icon={Bot} title={t('web.entry.example.studio.title')}>
        <ShieldCheck size={15} />{t('web.entry.example.studio.released')}
      </ExampleHeader>
      <div className="auth-demo-body">
        <div className="auth-rule">
          <span><FileText size={15} />{t('web.entry.example.studio.source')}</span>
          <strong>{t('web.entry.example.studio.rule')}</strong>
        </div>
        <dl className="auth-branches">
          <div>
            <dt>{t('web.entry.example.studio.smallRequest')}</dt>
            <dd><Check size={17} />{t('web.entry.example.studio.issued')}</dd>
          </div>
          <div>
            <dt>{t('web.entry.example.studio.largeRequest')}</dt>
            <dd><UsersRound size={17} />{t('web.entry.example.studio.review')}</dd>
          </div>
        </dl>
      </div>
    </>
  )
}

const PRODUCTS = [
  { area: 'agents', Icon: MessagesSquare, title: 'web.entry.coworkTitle', description: 'web.entry.cowork', example: <CoworkExample /> },
  { area: 'specs', Icon: FileText, title: 'web.entry.specsTitle', description: 'web.entry.specs', example: <SpecsExample /> },
  { area: 'studio', Icon: Bot, title: 'web.entry.studioTitle', description: 'web.entry.studio', example: <StudioExample /> },
] as const

const ALSO = [
  { id: 'runtime', Icon: Server, name: 'web.entry.runtime.name', description: 'web.entry.runtime.description' },
  { id: 'desktop', Icon: Monitor, name: 'web.entry.desktop.name', description: 'web.entry.desktop.description' },
] as const

export function AuthProducts() {
  const { t } = useTranslation()
  const id = useId()
  const [selected, setSelected] = useState(0)
  const tabs = useRef<HTMLDivElement>(null)

  function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number
    switch (event.key) {
      case 'ArrowLeft': next = (index + PRODUCTS.length - 1) % PRODUCTS.length; break
      case 'ArrowRight': next = (index + 1) % PRODUCTS.length; break
      case 'Home': next = 0; break
      case 'End': next = PRODUCTS.length - 1; break
      default: return
    }
    event.preventDefault()
    setSelected(next)
    tabs.current?.querySelectorAll('button')[next]?.focus()
  }
  return (
    <aside className="auth-products" aria-label={t('web.shell.products.label')} data-auth-products="">
      <div>
        <div className="auth-preview">
          <div ref={tabs} role="tablist" aria-label={t('web.shell.products.label')} className="auth-product-list">
            {PRODUCTS.map(({ area, Icon }, index) => (
              <button key={area} data-area={area} className="auth-product" type="button" role="tab"
                id={`${id}-tab-${area}`} aria-controls={`${id}-panel-${area}`}
                aria-selected={selected === index} tabIndex={selected === index ? 0 : -1}
                onClick={() => setSelected(index)} onKeyDown={event => moveTab(event, index)}>
                <Icon aria-hidden="true" size={19} strokeWidth={1.8} />
                <strong>{t(`web.shell.products.${area}`)}</strong>
              </button>
            ))}
          </div>
          <div className="auth-panels">
            {PRODUCTS.map(({ area, title, description, example }, index) => (
              <div key={area} data-area={area} role="tabpanel" id={`${id}-panel-${area}`}
                aria-labelledby={`${id}-tab-${area}`} aria-hidden={selected !== index} tabIndex={selected === index ? 0 : -1}>
                <h2 className="auth-slogan">{t(title)}</h2>
                <p className="auth-long">{t(description)}</p>
                <div className="auth-example" aria-hidden="true">{example}</div>
              </div>
            ))}
          </div>
        </div>
        <ul className="auth-also">
          {ALSO.map(({ id, Icon, name, description }) => (
            <li key={id}>
              <span><Icon aria-hidden="true" size={18} strokeWidth={1.8} /></span>
              <div><strong>{t(name)}</strong><p>{t(description)}</p></div>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  )
}
