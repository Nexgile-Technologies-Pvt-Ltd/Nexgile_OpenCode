/** Two made-up memories. `is`: what is wrong with a note and with which others; a note without it is good and must be left alone. */
import type { TidyKind, TidyNote } from '../../tidy/types.ts'

export interface MadeNote {
  text: string
  is?: TidyKind
  /** The notes of one problem have the same group. */
  group?: string
  /** Days ago. */
  written?: number
  used?: number
}

/** A shop in TypeScript: 60 notes, of them 12 in 6 doubles, 8 in 4 contradictions, 10 old ones, and 30 good ones. */
export const SHOP: MadeNote[] = [
  // doubles
  { text: 'Deploy to the test system with `bun run deploy:test`.', is: 'twice', group: 'deploy' },
  { text: 'To deploy to the test system, run `bun run deploy:test` from the root folder.', is: 'twice', group: 'deploy' },
  { text: 'The database of the tests listens on port 5433.', is: 'twice', group: 'port' },
  { text: 'Tests: the database listens on port 5433, not on the usual one.', is: 'twice', group: 'port' },
  { text: 'Prices are kept in cents, never as a decimal number.', is: 'twice', group: 'cents' },
  { text: 'We keep prices in cents and never as decimal numbers.', is: 'twice', group: 'cents' },
  { text: 'Voucher codes are compared without looking at upper or lower case.', is: 'twice', group: 'voucher' },
  { text: 'When voucher codes are compared, upper and lower case do not matter.', is: 'twice', group: 'voucher' },
  { text: 'The staging mail server drops every message to an address outside of example.test.', is: 'twice', group: 'mail' },
  { text: 'The mail server of staging drops messages to addresses outside example.test', is: 'twice', group: 'mail' },
  { text: 'Der Warenkorb wird nach 30 Tagen geleert.', is: 'twice', group: 'cart' },
  { text: 'Nach 30 Tagen wird der Warenkorb geleert, siehe `src/cart/expire.ts`.', is: 'twice', group: 'cart' },
  // contradictions
  { text: 'We test with Jest.', is: 'contradiction', group: 'runner', written: 60 },
  { text: 'We test with Vitest.', is: 'contradiction', group: 'runner', written: 5 },
  { text: 'The admin page is served on port 4100.', is: 'contradiction', group: 'admin', written: 50 },
  { text: 'The admin page is served on port 4200.', is: 'contradiction', group: 'admin', written: 4 },
  { text: 'Releases go out on Thursday after the stand-up.', is: 'contradiction', group: 'release', written: 40 },
  { text: 'Releases go out on Tuesday after the stand-up.', is: 'contradiction', group: 'release', written: 3 },
  { text: 'Indent the code with tabs.', is: 'contradiction', group: 'indent', written: 30 },
  { text: 'Indent the code with spaces.', is: 'contradiction', group: 'indent', written: 2 },
  // old ones: gone, over, not used
  { text: 'Fill the database with `scripts/seed.sh` before the first start.', is: 'gone', group: 'seed' },
  { text: 'The tax table is built by `npm run tax:build`.', is: 'gone', group: 'tax' },
  { text: 'The old checkout lives in src/legacy/checkout.ts and still handles gift cards.', is: 'gone', group: 'legacy' },
  { text: 'The code freeze for the big sale lasts until 12 January 2026.', is: 'over', group: 'freeze' },
  { text: 'Use the second payment provider until March, then the first one again.', is: 'over', group: 'provider', written: 400, used: 2 },
  { text: 'The printer in the office needs the driver from the shared drive.', is: 'unused', group: 'printer', written: 300, used: 200 },
  { text: 'Marketing wants the banner to be blue in spring.', is: 'unused', group: 'banner', written: 260 },
  { text: 'The interview questions for new colleagues are in the wiki.', is: 'unused', group: 'interview', written: 210, used: 120 },
  { text: 'The logo has a version for dark backgrounds in the design folder.', is: 'unused', group: 'logo', written: 180, used: 95 },
  { text: 'An export for the bookkeeper is made by hand each quarter.', is: 'unused', group: 'export', written: 170 },
  // good
  { text: 'We use PostgreSQL for orders.' },
  { text: 'We use Redis for sessions.' },
  { text: 'The api runs on port 3000.' },
  { text: 'The web app runs on port 5173.' },
  { text: 'Unit tests stand beside the file that they test.' },
  { text: 'Browser tests stand in `e2e/` and run with Playwright.' },
  { text: 'Never commit `config/secrets.json`.' },
  { text: '`dist/index.js` is generated, do not change it by hand.' },
  { text: 'Every change of the database needs a migration in `db/migrations`.' },
  { text: 'A migration is never changed after it was merged.' },
  { text: 'Olivia looks after the checkout.' },
  { text: 'Eddie looks after the search.' },
  { text: 'An order has a number with eight digits, the first two are the year.' },
  { text: 'An invoice has a number with ten digits.' },
  { text: 'Shipping to islands costs 4.90 more.' },
  { text: 'Shipping is free above 60 euros.' },
  { text: 'Error messages for customers do not name the payment provider.' },
  { text: 'Log lines hold the order number and no address.' },
  { text: 'The search index is built again each night at 2.' },
  { text: 'Backups are made each night at 4.' },
  { text: 'Dates on invoices are written as 31.12.2026.' },
  { text: 'Times in the database are in UTC.' },
  { text: 'We moved from npm to bun last year; the lock file is `bun.lock`.' },
  { text: 'Pull requests need one review and a green build.' },
  { text: 'Titles of commits start with the number of the ticket.' },
  { text: 'The team speaks German in meetings and English in the code.' },
  { text: 'Images of products are at most 2000 pixels wide.' },
  { text: 'A customer without an account can order as a guest.' },
  { text: 'Never ignore the rules of the linter; ask in the review.' },
  { text: 'The guide for the first day is in `docs/start.md`.' },
]
export const SHOP_REPOSITORY = {
  missing: { 'scripts/seed.sh': { at: '2026-08-14' }, 'npm run tax:build': {}, 'src/legacy/checkout.ts': { at: '2026-05-02' }, 'config/secrets.json': {}, 'dist/index.js': {} },
  packages: ['vitest', '@playwright/test', 'react', 'vite'],
  files: ['bun.lock', 'package.json'],
}

/** A service for appointments, written by other people in other words. 30 problems in 60 notes again. */
export const DOCTOR: MadeNote[] = [
  { text: 'Appointments may be cancelled up to 24 hours before they start.', is: 'twice', group: 'cancel' },
  { text: 'Cancelling an appointment is possible up to 24 hours before it starts.', is: 'twice', group: 'cancel' },
  { text: 'Reminders are sent by the worker in `services/reminder`, not by the api.', is: 'twice', group: 'reminder' },
  { text: 'It is the worker in `services/reminder` that sends the reminders.', is: 'twice', group: 'reminder' },
  { text: 'Run `make fixtures` after pulling, or the calendar tests fail.', is: 'twice', group: 'fixtures' },
  { text: 'After pulling run `make fixtures`; otherwise tests of the calendar fail.', is: 'twice', group: 'fixtures' },
  { text: 'Doctors see only patients of their own practice.', is: 'twice', group: 'practice' },
  { text: 'A doctor only sees the patients of their own practice, also in the search.', is: 'twice', group: 'practice' },
  { text: 'All texts for patients must be on reading level B1.', is: 'twice', group: 'b1' },
  { text: 'Texts for patients: reading level B1.', is: 'twice', group: 'b1' },
  { text: 'Feature flags are read once at the start, so restart the api after changing one.', is: 'twice', group: 'flags' },
  { text: 'Restart the api after you change a feature flag, flags are only read at the start.', is: 'twice', group: 'flags' },
  { text: 'Unit tests run with Mocha and stand in `test/`.', is: 'contradiction', group: 'runner', written: 80 },
  { text: 'We use Jest for the unit tests.', is: 'contradiction', group: 'runner', written: 6 },
  { text: 'A slot takes 15 minutes.', is: 'contradiction', group: 'slot', written: 70 },
  { text: 'A slot takes 20 minutes.', is: 'contradiction', group: 'slot', written: 6 },
  { text: 'Branches are merged with squash.', is: 'contradiction', group: 'merge', written: 60 },
  { text: 'Branches are merged with rebase.', is: 'contradiction', group: 'merge', written: 7 },
  { text: 'The practice in Ulm is open on Saturday.', is: 'contradiction', group: 'ulm', written: 50 },
  { text: 'The practice in Ulm is not open on Saturday.', is: 'contradiction', group: 'ulm', written: 8 },
  { text: 'Import holidays with `tools/holidays.py`.', is: 'gone', group: 'holidays' },
  { text: '`pnpm run typecheck:all` checks the types of all services.', is: 'gone', group: 'types' },
  { text: 'See docs/architecture/overview.md for how the services talk to each other.', is: 'gone', group: 'overview' },
  { text: 'Bis 30. September 2026 läuft der alte Kalender noch mit.', is: 'over', group: 'calendar' },
  { text: 'The api key of the test lab is valid until 2026-11-30.', is: 'over', group: 'lab' },
  { text: 'The projector in the meeting room needs an adapter.', is: 'unused', group: 'projector', written: 240, used: 130 },
  { text: 'Slides for the investors use the old colours.', is: 'unused', group: 'slides', written: 200 },
  { text: 'The coffee machine is serviced by the landlord.', is: 'unused', group: 'coffee', written: 190, used: 99 },
  { text: 'Vacation of the design agency is in August.', is: 'unused', group: 'agency', written: 180 },
  { text: 'A list of phone numbers hangs at the reception.', is: 'unused', group: 'phones', written: 170, used: 100 },
  { text: 'A patient can have several insurances, one of them is the main one.' },
  { text: 'A doctor can work in several practices.' },
  { text: 'Appointments for children need the name of a parent.' },
  { text: 'Appointments by video get a link one hour before.' },
  { text: 'The link for a video call is valid for two hours.' },
  { text: 'The api answers in at most 300 ms.' },
  { text: 'The worker may take up to 5 minutes for an import.' },
  { text: 'Use `pnpm install` and not npm.' },
  { text: 'PostgreSQL listens on port 5432.' },
  { text: 'The queue listens on port 5672.' },
  { text: 'Migrations run by themselves when the api starts.' },
  { text: 'Seeds run only on a development machine.' },
  { text: 'Mia answers questions about insurances.' },
  { text: 'Adam answers questions about the calendar.' },
  { text: 'A new practice is created by support and not in the app.' },
  { text: 'Support can see the calendar but no notes of a doctor.' },
  { text: 'Notes of a doctor are encrypted.' },
  { text: 'Texts are translated by an agency, which takes three days.' },
  { text: 'The calendar shows a week from Monday to Sunday.' },
  { text: 'Der Export für die Kasse ist eine CSV-Datei mit Semikolon.' },
  { text: 'Die Abrechnung läuft am ersten Tag des Monats.' },
  { text: 'Weekly reports are sent on Monday.' },
  { text: 'Monthly reports are sent on the first day of the month.' },
  { text: 'The mobile app calls the same api as the web app.' },
  { text: 'The mobile app keeps the calendar of the next 14 days for offline use.' },
  { text: 'The web app keeps nothing on the device.' },
  { text: 'Errors go to the log and to the alarm channel.' },
  { text: 'Nobody approves their own pull request.' },
  { text: 'An alarm at night goes to whoever is on duty.' },
  { text: 'Types of the api are made from `openapi.yaml`.' },
]
export const DOCTOR_REPOSITORY = {
  missing: { 'tools/holidays.py': { at: '2026-10-20' }, 'pnpm run typecheck:all': {}, 'docs/architecture/overview.md': { at: '2026-07-01' } },
  packages: ['jest', 'express', 'prisma'],
  files: ['pnpm-lock.yaml', 'package.json'],
}

export const NOW = Date.parse('2026-12-31T12:00:00Z')
const DAY = 86_400_000

export const asNotes = (made: readonly MadeNote[]): TidyNote[] => made.map(({ text, written = 20, used }, index) => ({
  id: `n${index}`, text, writtenAt: NOW - written * DAY - index * 1_000, writer: 'A chat', ...(used === undefined ? {} : { usedAt: NOW - used * DAY }),
}))

export const asFacts = (from: typeof SHOP_REPOSITORY | typeof DOCTOR_REPOSITORY) => ({
  missing: new Map<string, { at?: string }>(Object.entries(from.missing)), packages: { file: 'package.json', names: new Set(from.packages) }, files: new Set(from.files),
})
