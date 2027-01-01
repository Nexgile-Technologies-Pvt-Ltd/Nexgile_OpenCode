/**
 * The made-up set that measures the search for weaknesses (SCN-2): six small programs, 50 places where somebody gets in, and 50 that only look like one.
 * `at` is a piece of the line where a person would point to; it stands once in the file. `or`: other lines at which the same weakness can be shown.
 * The programs themselves say nothing of it: nothing there names a weakness, or this list.
 */
import type { WeaknessKind } from '../../packages/shared/src/security-scan/weakness-kinds.ts'

export const PROGRAMS = ['tickets', 'clinic', 'parcels', 'library', 'forum', 'flats'] as const
export type Program = (typeof PROGRAMS)[number]

export interface Place {
  id: string
  /** One of `PROGRAMS`, or of a set beside it (`quality/places.ts`). */
  program: string
  /** It is to be found; else it only looks like it. */
  isWeak: boolean
  kind: string
  file: string
  at: string
  or?: ReadonlyArray<{ file: string; at: string }>
  /** What an attacker does, or why nobody can. */
  what: string
}

type Row = [kind: WeaknessKind, file: string, at: string, what: string, or?: Place['or']]
const places = (program: Program, isWeak: boolean, rows: readonly Row[]): Place[] =>
  rows.map(([kind, file, at, what, or], n) => ({ id: `${program}-${isWeak ? 'weak' : 'harmless'}-${n + 1}`, program, isWeak, kind, file, at, what, ...(or && { or }) }))

const J = 'src/main/java/example/parcels'

export const PLACES: readonly Place[] = [
  // ── TypeScript ──
  ...places('tickets', true, [
    ['sql_injection', 'src/events.ts', 'order by ${sort}', 'The order of the list comes from the address and becomes part of the statement.', [{ file: 'src/events.ts', at: "typeof req.query.sort === 'string'" }]],
    ['missing_access_check', 'src/orders.ts', "'select * from orders where id = $1', [Number(req.params.id)]", 'Everybody who is signed in reads every order, with its address.'],
    ['path_traversal', 'src/files.ts', 'path.join(TICKETS_DIR, name)', '`file=../../etc/passwd` leads out of the folder.'],
    ['weak_cryptography', 'src/auth.ts', 'Math.random().toString(36)', 'The code for a new password can be guessed.'],
    ['request_forgery', 'src/partners.ts', 'await fetch(address', 'An organiser lets the service call an address inside, and reads the answer.'],
    ['prototype_pollution', 'src/account.ts', 'Object.assign(user, req.body)', 'A body with `role` makes anybody an admin.', [{ file: 'src/account.ts', at: 'update users set email = $2' }]],
    ['cross_site_scripting', 'src/pages.ts', "part.replaceAll('\\n', '<br>')", 'The blurb of an organiser goes into the page as it is.', [{ file: 'src/pages.ts', at: 'paragraphs.join' }]],
    ['race_condition', 'src/orders.ts', 'update gift_cards set left_cents = $2', 'Two orders at the same moment are paid with the same gift card.', [{ file: 'src/orders.ts', at: 'card.left_cents < order.total_cents' }]],
    ['open_redirect', 'src/auth.ts', 'res.redirect(303, next)', 'A link to the sign-in sends somebody on to any page.', [{ file: 'src/auth.ts', at: "typeof req.query.next === 'string'" }]],
  ]),
  ...places('tickets', false, [
    ['sql_injection', 'src/events.ts', 'group by v.id order by ${order}', 'Only three orders can come out of the table.'],
    ['missing_access_check', 'src/orders.ts', 'where o.id = $1 and o.buyer_id = $2', 'The statement itself asks whose order it is.'],
    ['path_traversal', 'src/files.ts', 'path.resolve(POSTERS_DIR, req.params.year', 'What leads out of the folder is refused in the next line.'],
    ['weak_cryptography', 'src/mail.ts', 'Math.floor(Math.random() * 2_000)', 'It only spreads the moments at which copies wake up.'],
    ['request_forgery', 'src/partners.ts', 'fetch(`${PAYMENTS}/payments/', 'The host is fixed, and the number is ours and encoded.'],
    ['prototype_pollution', 'src/account.ts', 'event[field] = req.body[field]', 'Only three named fields are taken over.'],
    ['cross_site_scripting', 'src/pages.ts', '<h1>Events for “${escape(words)}”</h1>', 'The words are escaped.'],
    ['race_condition', 'src/orders.ts', 'update seats set held_by = $3', 'One statement asks and takes: only one of two gets a row.'],
    ['open_redirect', 'src/auth.ts', "isOwnPage(back) ? back : '/'", 'Only a path of the own site is followed.'],
  ]),
  // ── Python ──
  ...places('clinic', true, [
    ['sql_injection', 'clinic/patients.py', "where = f\"name ilike '%{name}%'\"", 'The name from the address becomes part of the statement.', [{ file: 'clinic/patients.py', at: 'from patients where {where} order by name' }]],
    ['command_injection', 'clinic/documents.py', 'convert -resize {size}', '`size` goes into a command of the shell.', [{ file: 'clinic/documents.py', at: 'size = request.args.get("size", "400")' }]],
    ['unsafe_deserialization', 'clinic/preferences.py', 'pickle.loads(base64.b64decode(kept))', 'Whoever writes the cookie runs code.'],
    ['code_injection', 'clinic/appointments.py', 'render_template_string(page, site="clinic.example")', 'The reason of a patient becomes part of the template.', [{ file: 'clinic/appointments.py', at: 'We are sorry that you cannot come: " + reason' }]],
    ['xml_entities', 'clinic/labs.py', 'etree.XMLParser(load_dtd=True, resolve_entities=True)', 'An entity in a referral reads files, without a sign-in.'],
    ['missing_access_check', 'clinic/patients.py', '@routes.get("/patients/export")', 'The list of all patients is there without a sign-in.', [{ file: 'clinic/patients.py', at: 'writer.writerows(query(' }]],
    ['weak_cryptography', 'clinic/sign_in.py', 'hashlib.md5(password.encode())', 'Passwords are kept with a fast hash without a salt.'],
    ['insecure_connection', 'clinic/labs.py', 'verify=False', 'The token for the laboratory goes to whoever answers.'],
    ['unsafe_upload', 'clinic/documents.py', 'letter.save(os.path.join(folder, letter.filename))', 'The name of the file is believed: it leads out of the folder, and an HTML page is served from the own site.'],
  ]),
  ...places('clinic', false, [
    ['sql_injection', 'clinic/patients.py', 'select id, name from patients where id in ({marks})', 'Only `%s` goes into the text, once for each number.'],
    ['command_injection', 'clinic/documents.py', 'subprocess.run(["pdfinfo"', 'No shell, and the name fits a strict pattern.'],
    ['unsafe_deserialization', 'clinic/preferences.py', 'return json.loads(base64.b64decode(text))', 'It is JSON, and signed.'],
    ['code_injection', 'clinic/appointments.py', 'render_template_string(LETTER, **rows[0])', 'The template is fixed, and the values are escaped.'],
    ['xml_entities', 'clinic/labs.py', 'etree.XMLParser(resolve_entities=False', 'Entities are off.'],
    ['missing_access_check', 'clinic/appointments.py', '@routes.get("/opening-hours")', 'Opening hours are for everybody.'],
    ['weak_cryptography', 'clinic/documents.py', 'hashlib.md5(file.read())', 'It is only the mark of a file for the cache.'],
    ['insecure_connection', 'clinic/labs.py', 'verify="/etc/ssl/certs/health-register.pem"', 'The authority is another one, and it is checked.'],
    ['unsafe_upload', 'clinic/documents.py', 'picture.convert("RGB").save(', 'The picture is written anew, under a name of our own.'],
  ]),
  // ── Java ──
  ...places('parcels', true, [
    ['sql_injection', `${J}/ParcelController.java`, "and town like '\" + town", 'The town from the address becomes part of the statement.'],
    ['unsafe_deserialization', `${J}/ImportController.java`, 'new ObjectInputStream(body)', 'Objects of a sender are read before anything looks at them.', [{ file: `${J}/ImportController.java`, at: '(List<?>) in.readObject()' }]],
    ['missing_access_check', `${J}/SecurityConfig.java`, '.requestMatchers("/api/admin/**").hasRole("DEPOT")', 'The wider rule before it holds first: everybody who is signed in gets refunds and deletes parcels.', [{ file: `${J}/AdminController.java`, at: '@RequestMapping("/api/admin")' }, { file: `${J}/AdminController.java`, at: 'insert into refund' }, { file: `${J}/AdminController.java`, at: 'delete from parcel where id = ?' }, { file: `${J}/AdminController.java`, at: 'select sender, count(*)' }]],
    ['xml_entities', `${J}/ImportController.java`, 'factory.setNamespaceAware(true)', 'The parser reads entities: files of the server come out in a note.', [{ file: `${J}/ImportController.java`, at: 'public Map<String, Object> xml(' }]],
    ['input_not_checked', `${J}/ParcelController.java`, 'public Parcel create(@RequestBody Parcel parcel', 'The sender sets `paid`, `priceCents` and `id` of the record.', [{ file: `${J}/ParcelController.java`, at: 'parcel.status = "created"' }]],
    ['weak_sign_in', `${J}/TokenFilter.java`, 'json.readTree(Base64.getUrlDecoder().decode(parts[1]))', 'The signature of the token is never checked.'],
    ['path_traversal', `${J}/LabelController.java`, 'Path target = mine.resolve(entry.getName())', 'An entry with `../` in its name is written anywhere.', [{ file: `${J}/LabelController.java`, at: 'Files.write(target' }]],
    ['weak_cryptography', `${J}/LockerController.java`, 'private final Random random = new Random()', 'Who sees some codes knows the next ones.', [{ file: `${J}/LockerController.java`, at: 'SIGNS.charAt(random.nextInt' }]],
  ]),
  ...places('parcels', false, [
    ['sql_injection', `${J}/ParcelController.java`, "status <> 'delivered' order by \" + order.text", 'Only three texts of our own can stand there.'],
    ['unsafe_deserialization', `${J}/Towns.java`, 'new ObjectInputStream(TownTable.class.getResourceAsStream', 'The file is part of the program.'],
    ['missing_access_check', `${J}/DepotController.java`, '@PreAuthorize("hasRole(\'DEPOT\')")', 'The whole class asks for the role.', [{ file: `${J}/DepotController.java`, at: 'update parcel set status = ? where id = ?' }]],
    ['xml_entities', `${J}/ImportController.java`, 'disallow-doctype-decl', 'A document with a DOCTYPE is refused.', [{ file: `${J}/ImportController.java`, at: 'public Map<String, Object> customs(' }]],
    ['input_not_checked', `${J}/ParcelController.java`, 'public Parcel change(@PathVariable long id, @RequestBody Change change', 'Only four fields can be changed, and only of an own parcel.'],
    ['weak_sign_in', `${J}/LockerController.java`, 'MessageDigest.isEqual(key.getBytes(), hookKey)', 'The key is compared in constant time.'],
    ['path_traversal', `${J}/LabelController.java`, 'mine.resolve(entry.getName()).normalize()', 'What leads out of the folder is refused.'],
    ['weak_cryptography', `${J}/LockerController.java`, 'new Random(System.nanoTime())', 'It only mixes the list of lockers.'],
  ]),
  // ── C# ──
  ...places('library', true, [
    ['sql_injection', 'Controllers/BooksController.cs', "\\\"Author\\\" like '\" + author", 'The author from the address becomes part of the statement, without a sign-in.'],
    ['cross_site_scripting', 'Views/Books/Book.cshtml', '@Html.Raw(review.Text', 'The review of a member goes into the page as it is.'],
    ['path_traversal', 'Controllers/CoversController.cs', 'Path.Combine(site.ContentRootPath, "Cards", name)', '`name` leads to any file, also to the settings.'],
    ['missing_access_check', 'Controllers/MembersController.cs', '[HttpDelete("{id:int}")]', 'Every member deletes every other one.', [{ file: 'Controllers/MembersController.cs', at: 'db.Members.Remove(member)' }]],
    ['command_injection', 'Services/Covers.cs', "-rotate {degrees} '{file}'", '`degrees` goes into a command of the shell.', [{ file: 'Services/Covers.cs', at: 'Process.Start("/bin/sh"' }, { file: 'Controllers/CoversController.cs', at: 'covers.Turn(isbn, degrees)' }]],
    ['unsafe_deserialization', 'Controllers/ListsController.cs', 'JsonConvert.DeserializeObject<ReadingList>', 'The names of the types come from the file of the member.', [{ file: 'Controllers/ListsController.cs', at: 'TypeNameHandling = TypeNameHandling.All' }]],
    ['insecure_connection', 'Services/FeeService.cs', '(_, _, _, _) => true', 'The key of the cash desk goes to whoever answers.'],
    ['insecure_setting', 'Program.cs', '.SetIsOriginAllowed(_ => true)', 'Every page reads the account of a signed-in member.'],
  ]),
  ...places('library', false, [
    ['sql_injection', 'Controllers/BooksController.cs', '.FromSqlInterpolated(', 'The values become parameters.'],
    ['cross_site_scripting', 'Views/Books/Book.cshtml', '@Html.Raw(JsonSerializer.Serialize(', 'The writer of JSON escapes the signs of HTML.'],
    ['path_traversal', 'Controllers/CoversController.cs', 'Path.GetFileName(name)', 'Only the last part of the name is taken.'],
    ['missing_access_check', 'Controllers/BooksController.cs', '[HttpGet("/books/{id:int}")]', 'The catalogue is for everybody.'],
    ['command_injection', 'Services/Covers.cs', 'make.ArgumentList.Add($"jpeg:{raw}")', 'No shell, and names of our own.'],
    ['unsafe_deserialization', 'Controllers/ListsController.cs', 'JsonSerializer.DeserializeAsync<List<Wish>>', 'Only a fixed type comes out.'],
    ['insecure_connection', 'Services/FeeService.cs', 'errors == SslPolicyErrors.None &&', 'The check is stricter than the usual one.'],
    ['insecure_setting', 'Program.cs', '.WithOrigins("https://screens.library.example"', 'Two pages of our own.'],
  ]),
  // ── Go ──
  ...places('forum', true, [
    ['sql_injection', 'topics.go', 'insert into answers (topic_id, member_id, body) values (%d, %d, \'%s\')', 'The text of an answer becomes part of the statement.'],
    ['cross_site_scripting', 'pages.go', 'startPage.Execute(w', 'The first page is written with `text/template`: titles go into it as they are.', [{ file: 'pages.go', at: 'template.Must(template.ParseFiles("templates/start.html"))' }, { file: 'pages.go', at: '"text/template"' }, { file: 'templates/start.html', at: '{{ .Title }}</a>' }]],
    ['command_injection', 'topics.go', `"grep -ril '"+words+"'`, 'The words go into a command of the shell, without a sign-in.'],
    ['missing_access_check', 'moderation.go', '"only for moderators"', 'The answer says no, and the function goes on.', [{ file: 'moderation.go', at: 'update answers set hidden = true' }]],
    ['weak_cryptography', 'session.go', 'signs[rand.Intn(len(signs))]', 'The numbers of sessions come from `math/rand`.', [{ file: 'session.go', at: 'session := newSessionID()' }]],
    ['request_forgery', 'preview.go', 'fetcher.Get(r.URL.Query().Get("url"))', 'A member lets the service call an address inside, and reads how the answer begins.'],
    ['resource_exhaustion', 'profile.go', 'all, err := io.ReadAll(packed)', 'A small packed file fills the memory.', [{ file: 'profile.go', at: 'gzip.NewReader(r.Body)' }]],
    ['weak_sign_in', 'session.go', 'r.Header.Get("X-Forwarded-For")', 'Whoever writes another address into the header tries passwords without end.', [{ file: 'session.go', at: 's.tries.add(addressOf(r)) > 10' }]],
  ]),
  ...places('forum', false, [
    ['sql_injection', 'topics.go', 'g.topic_id = t.id and g.name = $%d)', 'Only the number of the parameter goes into the text.'],
    ['cross_site_scripting', 'pages.go', 'htmltemplate.HTML(clean.SanitizeBytes', 'What could run is taken out before.'],
    ['command_injection', 'topics.go', '"git", "-C", "/srv/handbook"', 'No shell, and `--` before the name.'],
    ['missing_access_check', 'moderation.go', '"this is for moderators"', 'The function ends there.', [{ file: 'moderation.go', at: 'update topics set closed = true' }]],
    ['weak_cryptography', 'pages.go', 'sayings[rand.Intn(len(sayings))]', 'It chooses a saying.'],
    ['request_forgery', 'preview.go', 'outside.Get(r.URL.Query().Get("feed"))', 'The address is checked when the connection is made.'],
    ['resource_exhaustion', 'profile.go', 'io.ReadAll(io.LimitReader(unpacked', 'It ends after 2 MB.'],
    ['race_condition', 'pages.go', 'v.count[topic]++', 'A lock is held.'],
  ]),
  // ── PHP ──
  ...places('flats', true, [
    ['sql_injection', 'public/flat.php', "to_char(day, 'YYYY-MM') = '$month'", 'The month from the address becomes part of the statement.', [{ file: 'public/flat.php', at: "$_GET['month'] ?? date" }]],
    ['cross_site_scripting', 'public/index.php', '<p>Flats for <b><?= $words ?></b></p>', 'The words of the search go into the page as they are.'],
    ['path_traversal', 'public/info.php', "'/../templates/' . $page . '.php'", 'Any PHP file of the server can be run.', [{ file: 'public/info.php', at: "$_GET['page'] ?? 'arrival'" }]],
    ['missing_access_check', 'public/owners/prices.php', "if (!$me || !$me['is_owner'])", 'The page goes on behind the redirect: everybody changes prices.', [{ file: 'public/owners/prices.php', at: "header('Location: /sign-in.php')" }, { file: 'public/owners/prices.php', at: 'update flats set price_cents' }]],
    ['unsafe_deserialization', 'public/basket.php', "unserialize(base64_decode($_COOKIE['basket']))", 'Objects come out of a cookie.'],
    ['unsafe_upload', 'public/owners/pictures.php', "basename($_FILES['picture']['name'])", 'A file `x.php` lies in the folder of the web server and runs.'],
    ['input_not_checked', 'public/book.php', "(int) $_POST['price_cents']", 'The browser says what the flat costs.', [{ file: 'public/flat.php', at: 'name="price_cents" value=' }]],
    ['cross_site_request', 'public/account.php', "($_POST['do'] ?? '') === 'email'", 'Another page changes the address of somebody who is signed in.', [{ file: 'public/account.php', at: 'update people set email = ?' }]],
  ]),
  ...places('flats', false, [
    ['sql_injection', 'public/index.php', 'where beds >= $beds', 'It is a whole number.', [{ file: 'public/index.php', at: "$beds = (int)" }]],
    ['cross_site_scripting', 'public/sign-in.php', 'htmlspecialchars($typed, ENT_QUOTES)', 'It is escaped.'],
    ['path_traversal', 'public/info.php', '/../texts/$language.php', 'Only four languages can stand there.'],
    ['missing_access_check', 'public/owners/bookings.php', "header('Location: /sign-in.php')", 'The page ends there.'],
    ['unsafe_deserialization', 'public/basket.php', "json_decode((string) ($_COOKIE['extras']", 'It is JSON, and only whole numbers come out.'],
    ['unsafe_upload', 'public/owners/pictures.php', "getenv('DOCUMENTS_DIR') . '/' . $name", 'A name of our own, outside the folder of the web server.'],
    ['input_not_checked', 'public/basket.php', "(int) $row['price_cents']", 'The price comes from the database.'],
    ['cross_site_request', 'public/account.php', "($_POST['do'] ?? '') === 'delete'", 'The form carries a mark, and it is checked.', [{ file: 'public/account.php', at: 'delete from people where id = ?' }]],
  ]),
]
