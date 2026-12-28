/** The files with the late texts (`late.ts`), one for each beginning. Each name stands here in full, because the build looks for it. */
import type { LateTexts } from './late.ts'
import type { Language, Locale } from './index.ts'

export const LATE_FILES: Readonly<Record<Language, Readonly<Record<LateTexts, () => Promise<{ default: Locale }>>>>> = {
  en: {
    bases: () => import('./locales/en.json?bases&late'),
    box: () => import('./locales/en.json?box&late'),
    budgets: () => import('./locales/en.json?budgets&late'),
    changes: () => import('./locales/en.json?changes&late'),
    channels: () => import('./locales/en.json?channels&late'),
    connect: () => import('./locales/en.json?connect&late'),
    connections: () => import('./locales/en.json?connections&late'),
    keeps: () => import('./locales/en.json?keeps&late'),
    keys: () => import('./locales/en.json?keys&late'),
    mcp: () => import('./locales/en.json?mcp&late'),
    models: () => import('./locales/en.json?models&late'),
    paper: () => import('./locales/en.json?paper&late'),
    programs: () => import('./locales/en.json?programs&late'),
    quality: () => import('./locales/en.json?quality&late'),
    setting: () => import('./locales/en.json?setting&late'),
    traces: () => import('./locales/en.json?traces&late'),
  },
  de: {
    bases: () => import('./locales/de.json?bases&late'),
    box: () => import('./locales/de.json?box&late'),
    budgets: () => import('./locales/de.json?budgets&late'),
    changes: () => import('./locales/de.json?changes&late'),
    channels: () => import('./locales/de.json?channels&late'),
    connect: () => import('./locales/de.json?connect&late'),
    connections: () => import('./locales/de.json?connections&late'),
    keeps: () => import('./locales/de.json?keeps&late'),
    keys: () => import('./locales/de.json?keys&late'),
    mcp: () => import('./locales/de.json?mcp&late'),
    models: () => import('./locales/de.json?models&late'),
    paper: () => import('./locales/de.json?paper&late'),
    programs: () => import('./locales/de.json?programs&late'),
    quality: () => import('./locales/de.json?quality&late'),
    setting: () => import('./locales/de.json?setting&late'),
    traces: () => import('./locales/de.json?traces&late'),
  },
}
