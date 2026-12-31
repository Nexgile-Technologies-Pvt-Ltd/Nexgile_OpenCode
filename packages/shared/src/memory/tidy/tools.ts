/**
 * Tools of which a repository has one of each kind. Two notes that name different ones of the same kind contradict each other, and a note that names one
 * while `package.json` has another of its kind is out of date. A tool that a repository may well have beside another one does not belong here.
 */
export interface ToolKind {
  /** How it is written, and the packages that mean that it is there. */
  tools: Readonly<Record<string, readonly string[]>>
  /** Files that mean that a tool of it is there, where no package says it. */
  files?: Readonly<Record<string, readonly string[]>>
}

export const TOOL_KINDS: readonly ToolKind[] = [
  { tools: { Jest: ['jest', 'ts-jest', '@jest/core'], Vitest: ['vitest'], Mocha: ['mocha'], Ava: ['ava'], Jasmine: ['jasmine', 'jasmine-core'], Karma: ['karma'] } },
  { tools: { Playwright: ['@playwright/test', 'playwright'], Cypress: ['cypress'], Selenium: ['selenium-webdriver'], WebdriverIO: ['webdriverio', '@wdio/cli'], Puppeteer: ['puppeteer'] } },
  { tools: { Prettier: ['prettier'], Biome: ['@biomejs/biome'], dprint: ['dprint'] } },
  { tools: { Webpack: ['webpack'], Vite: ['vite'], Parcel: ['parcel'], Rollup: ['rollup'], Rspack: ['@rspack/core'], Turbopack: [] } },
  { tools: { Redux: ['redux', '@reduxjs/toolkit'], MobX: ['mobx'], Zustand: ['zustand'], Jotai: ['jotai'], Recoil: ['recoil'] } },
  { tools: { Prisma: ['prisma', '@prisma/client'], Drizzle: ['drizzle-orm'], TypeORM: ['typeorm'], Sequelize: ['sequelize'], Knex: ['knex'], MikroORM: ['@mikro-orm/core'] } },
  { tools: { Express: ['express'], Fastify: ['fastify'], Koa: ['koa'], Hono: ['hono'], NestJS: ['@nestjs/core'], hapi: ['@hapi/hapi'] } },
  { tools: { Moment: ['moment'], 'date-fns': ['date-fns'], 'Day.js': ['dayjs'], Luxon: ['luxon'] } },
  { tools: { Styled: ['styled-components'], Emotion: ['@emotion/react'], Tailwind: ['tailwindcss'] } },
  {
    tools: { npm: [], Yarn: [], pnpm: [], Bun: [] },
    files: { npm: ['package-lock.json', 'npm-shrinkwrap.json'], Yarn: ['yarn.lock'], pnpm: ['pnpm-lock.yaml'], Bun: ['bun.lock', 'bun.lockb'] },
  },
]

/** Words of which only one can hold in the same sentence. */
export const WORD_KINDS: readonly (readonly string[])[] = [
  // Tools that no package.json names, and that a repository may have side by side: only the same sentence about two of them counts
  ['black', 'ruff', 'yapf', 'autopep8'], ['pytest', 'unittest'], ['django', 'flask', 'fastapi'], ['pip', 'poetry', 'pipenv', 'uv'],
  ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'],
  ['montag', 'dienstag', 'mittwoch', 'donnerstag', 'freitag', 'samstag', 'sonntag'],
  ['tabs', 'spaces', 'tabulatoren', 'leerzeichen'],
  ['squash', 'rebase', 'merge-commit'],
  ['postgresql', 'postgres', 'mysql', 'mariadb', 'sqlite', 'oracle'],
  ['single', 'double', 'einfache', 'doppelte'],
  ['before', 'after'], ['vor', 'nach'], ['always', 'never'], ['immer', 'nie'], ['on', 'off'], ['allowed', 'forbidden'], ['required', 'optional'], ['enabled', 'disabled'],
  ['camelcase', 'snake_case', 'kebab-case', 'pascalcase'],
  ['english', 'german', 'french', 'spanish', 'italian'], ['englisch', 'deutsch', 'französisch', 'spanisch', 'italienisch'],
  ['daily', 'weekly', 'monthly', 'hourly'], ['täglich', 'wöchentlich', 'monatlich', 'stündlich'],
]
