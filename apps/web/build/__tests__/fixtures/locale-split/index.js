// The shell: names its keys as strings, in a template and in a concatenation, and loads a page and the app lazily
// (kept on globalThis: an app build drops what nothing uses)
import { list } from './list.js'
import { strings } from './registry.js'

globalThis.fixture = {
  title: strings['web.title'],
  names: list.map(({ name }) => name),
  chats: count => ({ key: 'web.chats', count }),
  settingsTitle: page => `web.titles.settings.${page}`,
  model: id => 'model.' + id,
  page: () => import('./page.js').then(module => module.pageTitle),
  specs: () => import('./specs.js').then(module => module.area),
  specsStrings: () => import('virtual:nexgile-locale-en-specs').then(module => module.default),
  studio: () => import('./studio.js').then(module => module.area),
  studioStrings: () => import('virtual:nexgile-locale-en-studio').then(module => module.default),
  security: () => import('./security.js').then(module => module.area),
  securityStrings: () => import('virtual:nexgile-locale-en-cowork').then(module => module.default),
  map: () => import('./map.js').then(module => module.area),
  mapStrings: () => import('virtual:nexgile-locale-en-map').then(module => module.default),
  settings: () => import('./settings.js').then(module => module.area),
  settingsStrings: () => import('virtual:nexgile-locale-en-settings').then(module => module.default),
  app: () => import('./app.js').then(module => module.only),
  appStrings: () => import('virtual:nexgile-locale-en-app').then(module => module.default),
}
