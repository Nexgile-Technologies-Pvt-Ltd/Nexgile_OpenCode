/** To whom and to where a text can go that an agent sends to a model (BLD-1), in the words of the reader. Beside `words.ts`, because the page of the rules needs no other text about models. */
import { type DataPlace, type MakerOfRules, nameOfMaker } from '@nexgile/agent-spec/model-makers'
import type { Texts } from '../i18n/index.ts'

const listIn = (language: Texts['language'], words: readonly string[]): string => new Intl.ListFormat(language === 'en' ? 'en-GB' : 'de-DE', { type: 'conjunction' }).format(words)
export const makersIn = ({ language }: Pick<Texts, 'language'>, makers: readonly MakerOfRules[]): string => listIn(language, makers.map(nameOfMaker))
export const placesIn = ({ t, language }: Pick<Texts, 't' | 'language'>, places: readonly DataPlace[]): string => listIn(language, places.map((place) => t(`models.goesTo.${place}`)))
