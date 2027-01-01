/** The sign-in ended while a question was on its way (USE-10): its words had left their line already, so they wait with the others of the page (`shell/kept-typing.ts`), under the name of that line. */
import i18n from 'i18next'
import { keepAlso } from '../../shell/kept-typing'

export const keepQuestion = (userId: string, page: string, text: string): void => keepAlso(userId, page, { dialog: '', label: i18n.t('companyMap.ask.title'), text })
