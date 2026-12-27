/**
 * The three products below the box: what each is for in four or five words, and on somebody's first day a small picture of
 * a piece of work in it. A card is a link to where one starts in it and takes the words of the box along.
 */
import { FileText, ShieldCheck, Check, UserRound } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ShellLink } from '../shell/ShellLink'
import { handOver } from './draft'
import { PRODUCTS, startPath } from './products'
import { isAboutCode, type HomeProduct } from './suggest-product'

/** Made-up work, for the eyes only: the card's name and its line say the same in words. */
function CoworkPicture() {
  const { t } = useTranslation()
  return (
    <>
      <p className="home-picture-ask">{t('web.home.picture.cowork.ask')}</p>
      <p className="home-picture-title">{t('web.home.picture.cowork.answer')}</p>
      <ul className="home-picture-rows">
        <li data-on=""><span>{t('web.home.picture.cowork.first')}</span><span>{t('web.home.picture.cowork.firstEnds')}</span></li>
        <li><span>{t('web.home.picture.cowork.second')}</span><span>{t('web.home.picture.cowork.secondEnds')}</span></li>
        <li><span>{t('web.home.picture.cowork.third')}</span><span>{t('web.home.picture.cowork.thirdEnds')}</span></li>
      </ul>
      <p className="home-picture-foot"><FileText className="size-4" />{t('web.home.picture.cowork.from')}</p>
    </>
  )
}

function SpecsPicture() {
  const { t } = useTranslation()
  return (
    <>
      <p className="home-picture-title">{t('web.home.picture.specs.title')}</p>
      <ol className="home-picture-steps">
        <li data-on="">{t('web.home.picture.specs.requirements')}</li>
        <li>{t('web.home.picture.specs.design')}</li>
        <li>{t('web.home.picture.specs.tasks')}</li>
        <li>{t('web.home.picture.specs.build')}</li>
      </ol>
      <ul className="home-picture-list">
        <li><b>{t('web.home.picture.specs.r1')}</b>{t('web.home.picture.specs.r1Text')}</li>
        <li><b>{t('web.home.picture.specs.r2')}</b>{t('web.home.picture.specs.r2Text')}</li>
      </ul>
      <div className="home-picture-question">
        <p>{t('web.home.picture.specs.question')}</p>
        <span data-on="">{t('web.home.picture.specs.yes')}</span>
        <span>{t('web.home.picture.specs.no')}</span>
      </div>
    </>
  )
}

function StudioPicture() {
  const { t } = useTranslation()
  const steps = [
    { Icon: FileText, name: t('web.home.picture.studio.reads'), does: t('web.home.picture.studio.readsText') },
    { Icon: Check, name: t('web.home.picture.studio.pays'), does: t('web.home.picture.studio.paysText') },
    { Icon: UserRound, name: t('web.home.picture.studio.asks'), does: t('web.home.picture.studio.asksText') },
  ]
  return (
    <>
      <p className="home-picture-quote"><mark>{t('web.home.picture.studio.rule')}</mark></p>
      <ul className="home-picture-flow">
        {steps.map(({ Icon, name, does }) => <li key={name}><span><Icon className="size-4" /></span><div><b>{name}</b><small>{does}</small></div></li>)}
      </ul>
      <p className="home-picture-foot"><ShieldCheck className="size-4" />{t('web.home.picture.studio.second')}</p>
    </>
  )
}

const PICTURES: Readonly<Record<HomeProduct, () => ReactNode>> = { agents: CoworkPicture, specs: SpecsPicture, studio: StudioPicture }

export function ProductCards({ orgSlug, products, fits, text, pictures, hasCode }: { orgSlug: string; hasCode: boolean; products: readonly HomeProduct[]; fits: HomeProduct | null; text: string; pictures: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-label={t('web.home.products.label')}>
      <ul className="home-products" data-pictures={pictures || undefined} data-home-products="">
        {products.map((product) => {
          const { Icon, name, does } = PRODUCTS[product]
          const Picture = PICTURES[product]
          return (
            <li key={product} className="home-product" data-area={product} data-fits={fits === product || undefined}>
              <p className="home-product-name" id={`${id}-${product}`}>
                <Icon aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
                {t(name)}
                {fits === product && <span className="home-fits">{t('web.home.products.fits')}</span>}
              </p>
              <h2>
                <ShellLink href={startPath(orgSlug, product)} onClick={() => handOver(product, orgSlug, { text, isWhereAsked: hasCode && isAboutCode(text) })} aria-describedby={`${id}-${product}`} className="home-cover" data-home-product={product}>{t(does)}</ShellLink>
              </h2>
              {pictures && <div className="home-picture" aria-hidden="true"><Picture /></div>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
