/** WHL-6: on the home while the project has code or documents and nothing says what the product does (`lacksWholeProduct`): one press to the page that starts it. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { BookOpenCheck } from 'lucide-react'
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { ShellLink } from '../components/parts'
import { SpecsIcon } from '../components/SpecsIcon'
import { SPECS_CONTROL, SPECS_PANEL } from '../components/specs-styles'
import { recoveryPath } from '../paths'
import { START_SAYS, START_TITLE } from '../recovery/start-words'
import type { HomePlace } from './home-model'

/** `isSecond`: another block above it holds the way to begin with. */
export function WholeProductBlock({ place, isSecond = false }: { place: HomePlace; isSecond?: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} flex min-w-0 flex-wrap items-center justify-between gap-3 p-4 sm:p-5`} data-whole-product-block="">
      <div className="flex min-w-0 flex-1 basis-72 items-start gap-3">
        <SpecsIcon><BookOpenCheck className="size-4" /></SpecsIcon>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={id} className="text-label-lg font-semibold wrap-anywhere">{t('specs.wholeProduct.home')}</h2>
          <p className="max-w-3xl text-label-sm wrap-anywhere text-muted-foreground">{t(START_SAYS)}</p>
        </div>
      </div>
      <ShellLink href={recoveryPath(place.orgSlug, place.projectKey)} className={`${isSecond ? SECONDARY_BUTTON_CLASS : PRIMARY_BUTTON_CLASS} ${SPECS_CONTROL}`} data-whole-product="">{t(START_TITLE)}</ShellLink>
    </section>
  )
}
