/** EVR-5: how date-fns writes a date in each language beside English. Each one is loaded with its language only (docs/translations.md). */
import type { Locale } from 'date-fns'
import type { TranslatedLanguage } from './app-languages'
import { keepDateLocale } from './date-locale'

const LOCALES: Record<TranslatedLanguage, () => Promise<Locale>> = {
  de: () => import('date-fns/locale/de').then((all) => all.de),
  fr: () => import('date-fns/locale/fr').then((all) => all.fr),
  es: () => import('date-fns/locale/es').then((all) => all.es),
  'pt-BR': () => import('date-fns/locale/pt-BR').then((all) => all.ptBR),
  it: () => import('date-fns/locale/it').then((all) => all.it),
  ja: () => import('date-fns/locale/ja').then((all) => all.ja),
  ko: () => import('date-fns/locale/ko').then((all) => all.ko),
  'zh-Hans': () => import('date-fns/locale/zh-CN').then((all) => all.zhCN),
}

export async function loadDateLocale(language: TranslatedLanguage): Promise<void> {
  keepDateLocale(language, await LOCALES[language]())
}
