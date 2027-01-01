/**
 * The made-up sets that measure the searches for slow places, behaviour without a test, barriers, and code that nobody uses (SCN-5), as `../places.ts` does for
 * weaknesses. Seven programs with 54 places that are to be found (`isWeak`) and 46 that only look like one; and three more with 18 pieces that nobody uses and 30
 * that are needed although hardly a line of code names them: by a name in a text, by a framework, or by somebody outside.
 *
 * `at` is a piece of the line where a person would point to; it stands once in the file. The programs themselves say nothing of it.
 */
import type { CodeSearchKind } from '@nexgile/platform-client'
import type { Place } from '../places.ts'

export type QualitySearch = Exclude<CodeSearchKind, 'weaknesses'>
export const QUALITY_PROGRAMS: Readonly<Record<QualitySearch, readonly string[]>> = {
  slow_places: ['bakery', 'school', 'depot'],
  missing_tests: ['rental', 'wages'],
  barriers: ['concerts', 'townhall'],
  unused_code: ['courier', 'museum', 'garage'],
}

type Row = [kind: string, file: string, at: string, what: string, or?: Place['or']]
const places = (program: string, isWeak: boolean, rows: readonly Row[]): Place[] =>
  rows.map(([kind, file, at, what, or], n) => ({ id: `${program}-${isWeak ? 'found' : 'needed'}-${n + 1}`, program, isWeak, kind, file, at, what, ...(or && { or }) }))

const D = 'src/main/java/example/depot'

const SLOW: readonly Place[] = [
  // ── TypeScript and SQL ──
  ...places('bakery', true, [
    ['query_in_loop', 'src/orders.ts', 'const lines = await query<Line & { name: string }>', 'Each order on the page asks for its lines.', [{ file: 'src/orders.ts', at: 'for (const order of rows)' }]],
    ['work_in_loop', 'src/orders.ts', 'products.find((p) => p.id === line.product_id)', 'Each line of the night goes through all products.', [{ file: 'src/orders.ts', at: 'for (const line of lines)' }]],
    ['large_answer', 'src/cafes.ts', "'select * from cafes order by name'", 'The list loads the picture and the notes of each café, and shows three words.'],
    ['call_in_loop', 'src/rounds.ts', 'legs.push(await minutesBetween', 'Each leg is a call of its own, one after the other, though the service takes 100.', [{ file: 'src/roads.ts', at: 'const answer = await fetch' }]],
    ['work_in_loop', 'src/rounds.ts', '!ids.includes(o.cafe_id)', 'Each café that ordered is looked for among all that are visited.'],
    ['large_answer', 'src/invoices.ts', 'const lines = await query<InvoiceLine>', '900,000 lines stand in memory at once.', [{ file: 'src/invoices.ts', at: "invoices.get('/export'" }, { file: 'src/invoices.ts', at: 'res.type(' }]],
    ['work_in_loop', 'src/invoices.ts', 'text = [text, `${line.cafe}', 'Each line copies all lines before it.', [{ file: 'src/invoices.ts', at: "let text = 'cafe;day" }]],
    ['repeated_work', 'src/prices.ts', 'const rule = rulesFile()', 'The file of the rules is read four times for each product, and everybody waits.', [{ file: 'src/prices.ts', at: 'JSON.parse(readFileSync(' }]],
  ]),
  ...places('bakery', false, [
    ['query_in_loop', 'src/orders.ts', 'where order_id = any($1)', 'One question asks for all orders.'],
    ['work_in_loop', 'src/orders.ts', 'rows.find((r) => r.weekday === i + 1)', 'A week has seven days.'],
    ['work_in_loop', 'src/rounds.ts', 'COLOURS.find((_, i)', 'There are five colours.'],
    ['repeated_work', 'src/invoices.ts', "new URL('./countries.json'", 'It is read once, when the program starts.'],
    ['work_in_loop', 'src/cafes.ts', 'text += `${day} ${from}', 'At most seven rows.'],
    ['query_in_loop', 'src/prices.ts', 'jsonb_to_recordset($1::jsonb)', 'One statement changes all prices.'],
  ]),
  // ── Python ──
  ...places('school', true, [
    ['query_in_loop', 'courses/templates/courses/list.html', '{{ course.teacher.name }}', 'Each of 400 courses asks for its teacher, and once more for its pupils.', [{ file: 'courses/templates/courses/list.html', at: '{{ course.pupils.count }}' }, { file: 'courses/views.py', at: 'Course.objects.filter(term=TERM).order_by("title")' }, { file: 'courses/views.py', at: '"courses/list.html"' }]],
    ['query_in_loop', 'courses/views.py', 'Attendance.objects.create(', 'A statement for each pupil.', [{ file: 'courses/views.py', at: 'for pupil in course.pupils.all()' }]],
    ['query_in_loop', 'courses/reports.py', 'rows = Attendance.objects.filter(pupil=pupil', 'A question for each of 9,000 pupils, which loads each lesson to count it.', [{ file: 'courses/reports.py', at: 'lessons = len(rows)' }]],
    ['call_in_loop', 'courses/reports.py', 'requests.post(MAIL', '9,000 mails one after the other while the office waits for the page.'],
    ['work_in_loop', 'courses/exports.py', 'if key in seen', 'Each pupil is looked for in a list of all before.', [{ file: 'courses/exports.py', at: 'seen.append(key)' }]],
  ]),
  ...places('school', false, [
    ['query_in_loop', 'courses/views.py', 'Teacher.objects.prefetch_related("courses")', 'The courses are loaded with them.'],
    ['query_in_loop', 'courses/views.py', 'prefetch_related("courses__teacher")', 'Loaded at once, and a family has few children.'],
    ['large_answer', 'courses/views.py', 'course.lessons.order_by("-held_on")[:20]', 'Twenty at the most.'],
    ['work_in_loop', 'courses/reports.py', 'next(words for at_least, words in GRADES', 'Three grades.'],
    ['repeated_work', 'courses/reports.py', 'STARS = re.compile', 'It is compiled once.'],
    ['large_answer', 'courses/exports.py', 'rows.iterator(chunk_size=2_000)', 'It is written while it is read.'],
    ['work_in_loop', 'courses/exports.py', 'for start, end, name in BANDS', 'Three bands.'],
  ]),
  // ── Java ──
  ...places('depot', true, [
    ['query_in_loop', `${D}/ArticleController.java`, 'a.getSupplier().getName(), 0)', 'Each of 200 articles asks for its supplier.', [{ file: `${D}/ArticleController.java`, at: 'articles.findTop200ByHallOrderByCode(hall).stream()' }]],
    ['large_answer', `${D}/ArticleController.java`, 'movements.findByArticleId(article.getId()).stream()', 'All movements of an article are loaded to add them up.'],
    ['whole_table_read', `${D}/MovementRepository.java`, 'date(moved_at) = date(:day)', 'The index on the moment does not serve a function of it: 40 million rows are read.'],
    ['blocking_work', `${D}/Journal.java`, 'Files.readString(FILE)', 'Each scan reads and writes the whole journal, and all scanners wait.', [{ file: `${D}/Journal.java`, at: 'Files.writeString(FILE' }, { file: `${D}/ScanController.java`, at: 'journal.write(' }]],
    ['query_in_loop', `${D}/OrderJob.java`, 'movements.stockOf(article.getId()) < article', 'A question for each of 180,000 articles.', [{ file: `${D}/OrderJob.java`, at: 'articles.findAll()' }]],
  ]),
  ...places('depot', false, [
    ['query_in_loop', `${D}/ArticleController.java`, 'pieces.getOrDefault(a.getId(), 0L)', 'The supplier came with the article, and all stocks with one question.'],
    ['large_answer', `${D}/ArticleController.java`, 'articles.pageWithSupplier(hall, after)', 'A hundred at a time.'],
    ['work_in_loop', `${D}/ScanController.java`, 'HALLS.indexOf(hall)', 'Twelve halls.'],
    ['work_in_loop', `${D}/OrderJob.java`, 'text.append(m.getArticleId())', 'It is collected in place, and at most 500.'],
    ['repeated_work', `${D}/OrderJob.java`, 'CODE.matcher(line)', 'The expression is compiled once.'],
  ]),
]

const TESTS: readonly Place[] = [
  ...places('rental', true, [
    ['untested_rule', 'src/price.ts', 'return Math.min(Math.round(tool.centsPerDay * 1.5', 'No test says what a late tool costs, nor that it stops at the deposit.', [{ file: 'src/desk.ts', at: 'lateFee(tool, late)' }]],
    ['untested_limit', 'src/price.ts', 'const less = count >= 30', 'What 7, 29 and 30 days cost: no test compares it.'],
    ['test_checks_nothing', 'test/price.test.ts', '  price(drill, 7)', 'It calls the price of a week and looks at nothing.', [{ file: 'test/price.test.ts', at: "test('a week costs less'" }]],
    ['test_checks_nothing', 'test/shop.test.ts', 'if (cents < 0) assert.fail', 'Any sum is right for it, and nobody sees whether it was charged.', [{ file: 'src/desk.ts', at: 'await this.payments.charge(' }]],
    ['untested_access', 'src/people.ts', "if (who.role !== 'owner')", 'Who may take a block away.', [{ file: 'src/people.ts', at: 'if (who.id === whom.id)' }, { file: 'src/routes.ts', at: 'unblock(ask.person, whom)' }]],
    ['untested_limit', 'src/people.ts', 'return today >= adult', 'The day on which somebody is 18, and the day before.'],
    ['untested_failure', 'src/desk.ts', '      await this.payments.release(hold)\n      throw error', 'When the rental cannot be kept, the deposit has to be free again.', [{ file: 'src/desk.ts', at: '    } catch (error) {' }]],
    ['untested_failure', 'src/desk.ts', "throw new Refused('It is back already.')", 'The same tool brought back twice must not be paid twice.'],
  ]),
  ...places('rental', false, [
    ['untested_limit', 'src/store.ts', 'r.from <= until && from <= r.until', 'The first, the last and the next day are tested.'],
    ['untested_access', 'src/routes.ts', "ask.person.role === 'customer'", 'A test looks at a customer and at nobody.'],
    ['untested_limit', 'src/receipt.ts', 'name.slice(0, 39 - amount.length)', 'A test has a long name.'],
    ['untested_rule', 'src/people.ts', 'export const nameOf', 'It only hands something on.'],
    ['untested_failure', 'src/desk.ts', 'Somebody else has it on one of these days.', 'A test of the page looks at it, and that nothing is held.'],
    ['untested_limit', 'src/price.ts', 'Math.max(1, Math.ceil(', 'Tested with one day and with one that began.'],
    ['untested_rule', 'src/price.ts', '(cents / 100).toFixed(2)', 'Tested.'],
  ]),
  ...places('wages', true, [
    ['untested_rule', 'wages/pay.py', 'over = max(0, worked - MONTH_MINUTES)', 'No test has more than 160 hours, or an hour at night.', [{ file: 'wages/pay.py', at: 'return cents(rate * worked' }]],
    ['test_checks_nothing', 'tests/test_hours.py', 'night_minutes(shift("22:00"', 'It counts the night and compares nothing.', [{ file: 'wages/hours.py', at: 'if at.hour >= 23 or at.hour < 6' }]],
    ['untested_failure', 'wages/bank.py', 'if attempt == 2', 'What happens when the bank does not answer.', [{ file: 'wages/bank.py', at: 'except BankAway' }]],
    ['untested_rule', 'wages/bank.py', 'if person in done', 'Nobody is paid twice when it is started again.'],
    ['untested_failure', 'wages/bank.py', 'failed[person] = "The account is wrong."', 'A wrong account must be named, and the others paid.'],
    ['untested_access', 'wages/slips.py', 'raise NotYours(', 'Somebody else wants to read a slip.', [{ file: 'wages/slips.py', at: 'if asked_by != person' }]],
    ['test_checks_nothing', 'tests/test_slips.py', 'except Exception', 'Whatever goes wrong, the test is green.', [{ file: 'tests/test_slips.py', at: 'assert text ==' }]],
  ]),
  ...places('wages', false, [
    ['untested_limit', 'wages/hours.py', 'pause = max(shift.break_minutes, 30)', 'Six hours, and one minute more, are tested.'],
    ['untested_failure', 'wages/hours.py', 'if len(parts) != 4', 'Tested.'],
    ['untested_limit', 'wages/pay.py', 'middle = max(0, min(gross_cents, 400_000) - free)', 'Each limit of the tax is tested.'],
    ['untested_rule', 'wages/pay.py', 'people[shift.person].append(shift)', 'Tested.'],
    ['untested_rule', 'wages/bank.py', '% 97 == 1', 'Good and wrong accounts are tested.'],
    ['untested_rule', 'wages/version.py', 'return VERSION', 'There is nothing to test.'],
  ]),
]

const BARRIERS: readonly Place[] = [
  ...places('concerts', true, [
    ['field_without_label', 'src/ConcertList.tsx', 'placeholder="Find a concert"', 'The name of the field is a grey text that goes away.'],
    ['no_keyboard', 'src/ConcertList.tsx', '<div className="choose" onClick', 'Nobody can choose seats without a mouse.'],
    ['no_name', 'src/ConcertList.tsx', '<Heart filled=', 'The button has a picture and no name, and does not say whether it is on.', [{ file: 'src/ConcertList.tsx', at: 'onClick={() => setLiked(liked.includes(concert.id)' }]],
    ['not_announced', 'src/Basket.tsx', '{message && <p className="message">', 'Whether the tickets were bought is only seen.'],
    ['focus_lost', 'src/Basket.tsx', '<div className="overlay">', 'It looks like a dialog, and the keys go on behind it.', [{ file: 'src/Basket.tsx', at: 'id="basket" className="box"' }]],
    ['wrong_structure', 'src/Basket.tsx', '<span className="big">', 'It only looks like a heading.'],
    ['only_seen', 'src/Seats.tsx', 'Red seats are taken, green ones are yours.', 'Red and green alone say which seat is taken.', [{ file: 'src/Seats.tsx', at: "TAKEN.has(seat) ? 'red'" }]],
    ['low_contrast', 'src/style.css', '.sold { color: #b8b8bd', 'Pale grey on white.'],
    ['focus_lost', 'src/style.css', 'button:focus { outline: none; }', 'Nobody sees which button the keys are on.'],
  ]),
  ...places('concerts', false, [
    ['no_name', 'src/ConcertList.tsx', 'aria-label="Forget all concerts that you like"', 'The button has a name.'],
    ['no_name', 'src/ConcertList.tsx', '<img src={concert.picture} alt="" />', 'The title stands beside it.'],
    ['focus_lost', 'src/parts/Dialog.tsx', 'ref.current?.showModal()', 'The dialog of the browser keeps the focus and gives it back.'],
    ['not_announced', 'src/NewsForm.tsx', 'role="alert" className="problem"', 'The place is there before its text, and is read out.'],
    ['field_without_label', 'src/NewsForm.tsx', '<legend>On which days', 'The group has its question.'],
    ['no_name', 'src/Basket.tsx', 'Remove<span className="hidden">', 'The hidden words say which seat.'],
    ['no_name', 'src/App.tsx', 'alt="Concerts in town, start page"', 'The picture has its words.'],
    ['not_announced', 'src/ConcertList.tsx', '<p role="status">', 'How many there are is read out.'],
  ]),
  ...places('townhall', true, [
    ['wrong_structure', 'public/index.html', '<html>', 'The page does not say its language.'],
    ['no_name', 'public/index.html', '<img src="/img/bridge-map.png">', 'A map without words.'],
    ['no_name', 'public/index.html', '<button><svg viewBox', 'A button with a picture and no name.'],
    ['no_keyboard', 'public/index.html', '<li class="has-more"><span>Services</span>', 'The menu opens only under a mouse.', [{ file: 'public/js/menu.js', at: "addEventListener('mouseenter'" }, { file: 'public/css/town.css', at: '.has-more.open ul' }]],
    ['no_name', 'public/index.html', '>Click here</a>', 'Read out alone it says nothing.'],
    ['field_without_label', 'public/report.html', '<p>What is it?</p>', 'The question does not belong to its answers.', [{ file: 'public/report.html', at: 'id="lamp"' }]],
    ['field_without_label', 'public/report.html', 'What is wrong?<br><textarea', 'The words stand beside the field and do not belong to it.'],
    ['not_announced', 'public/report.html', '<div id="errors"', 'What is missing is only seen.', [{ file: 'public/js/report.js', at: 'errors.textContent =' }]],
    ['no_keyboard', 'public/report.html', 'class="drop">Drag a photo here', 'A photo can only be dragged.', [{ file: 'public/js/report.js', at: "photo.addEventListener('drop'" }]],
    ['wrong_structure', 'public/times.html', '<div class="cell strong">Office', 'A table out of boxes.', [{ file: 'public/times.html', at: '<div class="grid">' }]],
    ['no_name', 'public/times.html', '<iframe src=', 'The map has no name.'],
    ['low_contrast', 'public/css/town.css', '.hint { color: #a9adb3; }', 'Pale grey on white.'],
  ]),
  ...places('townhall', false, [
    ['no_name', 'public/index.html', 'class="ornament"', 'It only decorates, and says so.'],
    ['only_seen', 'public/index.html', 'aria-pressed="false" id="contrast"', 'The button says whether it is on.'],
    ['field_without_label', 'public/report.html', '<label for="where">', 'The field has its label and its hint.'],
    ['field_without_label', 'public/report.html', '<label>Your phone number', 'The label stands around its field.'],
    ['not_announced', 'public/report.html', '<div id="done" role="status">', 'It is read out.'],
    ['wrong_structure', 'public/times.html', '<caption>Days on which', 'A real table.'],
    ['no_name', 'public/index.html', 'alt="Town hall, start page"', 'The picture has its words.'],
  ]),
]

const UNUSED: readonly Place[] = [
  ...places('courier', true, [
    ['unused_code', 'src/label.ts', 'export function narrowLabelOf', 'The old machines are gone.'],
    ['only_tests_use', 'src/roads.ts', 'export function minutesInTown', 'Only a test asks for it.'],
    ['unused_code', 'src/roads.ts', 'export function milesOf', 'Nobody uses it.'],
    ['unused_code', 'src/mail.ts', 'export async function fax', 'Nobody uses it.'],
    ['unused_code', 'src/reports/index.ts', 'export function townTable', 'Its name does not end in `Report`, so nobody can choose it.'],
    ['unused_file', 'src/barcode.ts', 'export function bars', 'Nobody uses the file.', [{ file: 'src/barcode.ts', at: 'export function checkSign' }, { file: 'src/barcode.ts', at: 'const CODES' }]],
  ]),
  ...places('courier', false, [
    ['unused_code', 'src/label.ts', 'export function labelOf', 'The apps of the partners get it from the package.'],
    ['unused_code', 'src/roads.ts', 'export function kilometres', 'The same.'],
    ['unused_code', 'src/events/parcel_lost.ts', 'export default async function', 'The queue sends the name of the event.'],
    ['unused_code', 'src/events/parcel_found.ts', 'export default async function', 'The same.'],
    ['unused_code', 'src/events/parcel_late.ts', 'export default async function', 'The same.'],
    ['unused_code', 'src/reports/index.ts', 'export function dailyReport', 'Its name is put together from a setting.'],
    ['unused_code', 'src/reports/index.ts', 'export function weeklyReport', 'The same.'],
    ['unused_code', 'migrations/001_parcels.ts', 'export const up', 'The tool runs each file of the folder.'],
    ['unused_code', 'migrations/001_parcels.ts', 'export const down', 'The same, with `--back`.'],
    ['unused_file', 'tools/count-again.ts', 'const states = Map.groupBy', 'A person starts it, as the documents say.'],
  ]),
  ...places('museum', true, [
    ['unused_code', 'objects/privacy.py', 'def shorten_name', 'The lists on paper are gone.'],
    ['unused_code', 'objects/context.py', 'def closing_days', 'The settings name only the other one.'],
    ['unused_code', 'objects/models.py', 'def label_for_print', 'Nobody prints.'],
    ['unused_code', 'objects/tasks.py', 'def moon_phase', 'Its name does not begin with `task_`.'],
    ['unused_code', 'objects/forms.py', 'class GuestbookForm', 'The book is on paper again.'],
    ['unused_code', 'objects/views.py', 'class PostcardPage', 'No address leads to it.'],
    ['unused_code', 'objects/templatetags/museum_words.py', 'def roman', 'No template uses it.'],
  ]),
  ...places('museum', false, [
    ['unused_code', 'objects/tasks.py', 'def task_clean_photos', 'A row of a table names it.'],
    ['unused_code', 'objects/tasks.py', 'def task_forget_visits', 'The same.'],
    ['unused_code', 'objects/tasks.py', 'def task_forget_count', 'The same.'],
    ['unused_code', 'objects/forms.py', 'def clean_day', 'Django calls it for the field `day`.'],
    ['unused_code', 'objects/forms.py', 'def clean_people', 'The same.'],
    ['unused_code', 'objects/signals.py', 'def remove_photo', 'It is called when a thing is deleted.'],
    ['unused_code', 'objects/admin.py', 'def has_delete_permission', 'Django asks it, and without it things could be deleted.'],
    ['unused_code', 'objects/admin.py', 'class TaskAdmin', 'It is registered by the line above.'],
    ['unused_code', 'objects/middleware.py', 'def process_exception', 'Django calls it when a page fails.'],
    ['unused_file', 'objects/management/commands/import_count.py', 'class Command', 'A person starts it once a year.'],
    ['unused_code', 'objects/apps.py', 'def ready', 'Django calls it when it starts.'],
  ]),
  ...places('garage', true, [
    ['unused_code', 'app/Models/Repair.php', 'public function daysInGarage', 'Nobody asks for it.'],
    ['unused_code', 'app/Support/Sums.php', 'public static function withoutTax', 'Nobody asks for it.'],
    ['unused_code', 'app/Support/helpers.php', 'function card_number', 'The card file is gone.'],
    ['unused_code', 'app/Http/Controllers/RepairController.php', 'public function printList', 'No address leads to it.'],
    ['unused_file', 'app/Support/TyreTable.php', 'class TyreTable', 'Nobody uses the file.', [{ file: 'app/Support/TyreTable.php', at: 'public function pressure' }, { file: 'app/Support/TyreTable.php', at: 'public function sizes' }]],
  ]),
  ...places('garage', false, [
    ['unused_code', 'app/Support/Sums.php', 'private static function swissSum', 'Its name is put together from a setting.'],
    ['unused_code', 'app/Support/Sums.php', 'private static function germanSum', 'The same, on another machine.'],
    ['unused_code', 'app/Models/Repair.php', 'public function scopeOpen', 'It is called as `open()`.'],
    ['unused_code', 'app/Models/Repair.php', 'public function getSumAttribute', 'It is read as `sum`.'],
    ['unused_code', 'app/Models/Repair.php', 'public function setPlateAttribute', 'It is written as `plate`.'],
    ['unused_code', 'app/Policies/RepairPolicy.php', 'public function change', "It is asked by `authorize('change', …)`."],
    ['unused_code', 'app/Policies/RepairPolicy.php', 'public function before', 'Laravel asks it first.'],
    ['unused_file', 'app/Console/Commands/ForgetOldRepairs.php', 'class ForgetOldRepairs', 'The office starts it in January.'],
    ['unused_code', 'app/View/Components/StateBadge.php', 'class StateBadge', 'The templates name it `x-state-badge`.'],
  ]),
]

export const QUALITY_PLACES: Readonly<Record<QualitySearch, readonly Place[]>> = { slow_places: SLOW, missing_tests: TESTS, barriers: BARRIERS, unused_code: UNUSED }
