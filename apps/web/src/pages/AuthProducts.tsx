/**
 * What the sign-in pages show beside their form: the three products, each with a small picture of the work it does,
 * then the desktop app and the runtime. The pictures are drawn from the page's own texts and colours, so they follow
 * the theme and stay sharp; they are examples, not controls, and a screen reader hears only the products' names and
 * descriptions. On a narrow page each product is one line under the form (`auth-card.css`).
 */
import type { ReactNode } from 'react'
import { Bot, Check, FileText, MessagesSquare, Monitor, Server, UsersRound, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'

function CoworkExample() {
  const { t } = useTranslation()
  const rows = [
    [t('web.entry.example.cowork.first'), t('web.entry.example.cowork.firstNotice'), t('web.entry.example.cowork.firstEnds')],
    [t('web.entry.example.cowork.second'), t('web.entry.example.cowork.secondNotice'), t('web.entry.example.cowork.secondEnds')],
  ]
  return (
    <>
      <p className="auth-asked">{t('web.entry.example.cowork.question')}</p>
      <p>{t('web.entry.example.cowork.answer')}</p>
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
      <div className="auth-spec-head">
        <strong>{t('web.entry.example.specs.title')}</strong>
        <span className="auth-chip"><Check size={14} />{t('web.entry.example.specs.approved')}</span>
      </div>
      <ol>
        {steps.map(([name, done], index) => (
          <li key={name} data-done={done || undefined}><span>{done ? <Check size={12} strokeWidth={3} /> : index + 1}</span>{name}</li>
        ))}
      </ol>
      <p className="auth-line"><b>{t('web.entry.example.specs.requirementNumber')}</b> {t('web.entry.example.specs.requirement')}</p>
    </>
  )
}

function StudioExample() {
  const { t } = useTranslation()
  return (
    <>
      <p>{t('web.entry.example.studio.source')} <mark>{t('web.entry.example.studio.rule')}</mark></p>
      <dl className="auth-line">
        <div><dt>{t('web.entry.example.studio.pays')}</dt><dd>{t('web.entry.example.studio.paysLimit')}</dd></div>
        <div><dt>{t('web.entry.example.studio.above')}</dt><dd>{t('web.entry.example.studio.asks')}</dd></div>
      </dl>
      <p className="auth-released"><UsersRound size={16} />{t('web.entry.example.studio.released')}</p>
    </>
  )
}

const PRODUCTS: { area: 'agents' | 'specs' | 'studio'; Icon: LucideIcon; description: string; short: string; example: ReactNode }[] = [
  { area: 'agents', Icon: MessagesSquare, description: 'web.entry.cowork', short: 'web.entry.coworkShort', example: <CoworkExample /> },
  { area: 'specs', Icon: FileText, description: 'web.entry.specs', short: 'web.entry.specsShort', example: <SpecsExample /> },
  { area: 'studio', Icon: Bot, description: 'web.entry.studio', short: 'web.entry.studioShort', example: <StudioExample /> },
]

const ALSO = [
  { id: 'runtime', Icon: Server, name: 'web.entry.runtime.name', description: 'web.entry.runtime.description' },
  { id: 'desktop', Icon: Monitor, name: 'web.entry.desktop.name', description: 'web.entry.desktop.description' },
] as const

export function AuthProducts() {
  const { t } = useTranslation()
  return (
    <aside className="auth-products" aria-label={t('web.shell.products.label')} data-auth-products="">
      <div>
        <p className="auth-slogan">{t('web.entry.headline')}</p>
        <ul className="auth-product-list">
          {PRODUCTS.map(({ area, Icon, description, short, example }) => (
            <li key={area} data-area={area}>
              <div className="auth-product">
                <span className="auth-icon"><Icon aria-hidden="true" size={20} strokeWidth={1.8} /></span>
                <strong>{t(`web.shell.products.${area}`)}</strong>
                <p className="auth-long">{t(description)}</p>
                <p className="auth-short">{t(short)}</p>
              </div>
              <div className="auth-example" aria-hidden="true">{example}</div>
            </li>
          ))}
        </ul>
        <ul className="auth-also">
          {ALSO.map(({ id, Icon, name, description }) => (
            <li key={id}>
              <Icon aria-hidden="true" size={19} strokeWidth={1.7} />
              <div><strong>{t(name)}</strong><p>{t(description)}</p></div>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  )
}
