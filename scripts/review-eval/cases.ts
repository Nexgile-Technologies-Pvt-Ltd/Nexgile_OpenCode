// The 60 made-up pull requests that measure the automatic review (PRQ-1): 40 with one known mistake, 20 without any,
// a quarter of each in TypeScript, Python, Go and Java. Each one changes the small programs in `repository/`.
// Titles and texts say what somebody wanted, never what went wrong: the review reads them.

export type Language = 'ts' | 'py' | 'go' | 'java'

export interface Edit {
  file: string
  /** Stands in the file exactly once. */
  old: string
  new: string
}

export interface Case {
  id: string
  language: Language
  title: string
  body: string
  edits: Edit[]
  /** Only on the 40: where it sits in the new file (a line that holds this text), and what goes wrong. */
  mistake?: { file: string; at: string; what: string }
}

const JAVA = 'java/src/shop'

const WITH_A_MISTAKE: Case[] = [
  {
    id: 'ts-voucher',
    language: 'ts',
    title: 'Show the voucher in the summary',
    body: 'The page of the basket prints which voucher was used.',
    edits: [
      {
        file: 'ts/cart/checkout.ts',
        old: "export function summary(basket: Basket): { pieces: number; toPay: number; average: number | null } {",
        new: "export function summary(basket: Basket): { pieces: number; toPay: number; average: number | null; voucher: string } {",
      },
      {
        file: 'ts/cart/checkout.ts',
        old: '  return { pieces: lines.reduce((n, l) => n + l.count, 0), toPay: total(lines, basket.voucher), average: averagePrice(lines) }',
        new: `  return {
    pieces: lines.reduce((n, l) => n + l.count, 0),
    toPay: total(lines, basket.voucher),
    average: averagePrice(lines),
    voucher: basket.voucher!.code.toUpperCase(),
  }`,
      },
    ],
    mistake: { file: 'ts/cart/checkout.ts', at: 'basket.voucher!.code', what: 'Most baskets have no voucher: every one of them throws.' },
  },
  {
    id: 'ts-merged',
    language: 'ts',
    title: 'Fewer copies when lines are merged',
    body: 'Large baskets made an object for each line. Now the map holds the lines themselves.',
    edits: [{ file: 'ts/cart/total.ts', old: 'else bySku.set(line.sku, { ...line })', new: 'else bySku.set(line.sku, line)' }],
    mistake: { file: 'ts/cart/total.ts', at: 'else bySku.set(line.sku, line)', what: "The caller's basket is changed: each summary counts the pieces again." },
  },
  {
    id: 'ts-grace',
    language: 'ts',
    title: 'Five more minutes at the end of a session',
    body: 'People lost what they typed when the session ended in the middle of a form. A session now holds for five minutes after its end.',
    edits: [
      { file: 'ts/session/session.ts', old: 'const HOURS_12 = 12 * 60 * 60 * 1000', new: 'const HOURS_12 = 12 * 60 * 60 * 1000\n/** After the end of a session. */\nconst GRACE = 5 * 60 * 1000' },
      { file: 'ts/session/session.ts', old: 'if (session.expiresAt <= now) {', new: 'if (session.expiresAt - GRACE <= now) {' },
    ],
    mistake: { file: 'ts/session/session.ts', at: 'session.expiresAt - GRACE', what: 'The wrong sign: sessions end five minutes earlier.' },
  },
  {
    id: 'ts-renew',
    language: 'ts',
    title: 'A session that is used stays open',
    body: 'Each check moves the end of the session, so that nobody is signed out while they work.',
    edits: [
      {
        file: 'ts/session/session.ts',
        old: '  const [a, b] = [Buffer.from(session.tokenHash), Buffer.from(hashOf(token))]',
        new: `  const renewed = { ...session, expiresAt: now + HOURS_12 }
  await store.write(renewed)
  const [a, b] = [Buffer.from(session.tokenHash), Buffer.from(hashOf(token))]`,
      },
      { file: 'ts/session/session.ts', old: 'timingSafeEqual(a, b) ? session : null', new: 'timingSafeEqual(a, b) ? renewed : null' },
    ],
    mistake: { file: 'ts/session/session.ts', at: 'await store.write(renewed)', what: 'Renewed before the token is checked: a wrong token keeps the session alive for ever.' },
  },
  {
    id: 'ts-members',
    language: 'ts',
    title: 'Read the members when they are needed',
    body: 'The map of all members was large. The role is now read from the store at the moment of the question.',
    edits: [
      {
        file: 'ts/session/guard.ts',
        old: `export function mayDo(member: Member | undefined, least: Role): boolean {
  if (!member) return false`,
        new: `export async function mayDo(read: () => Promise<Member | undefined>, least: Role): Promise<boolean> {
  const member = await read()
  if (!member) return false`,
      },
      { file: 'ts/session/guard.ts', old: '  members: Map<string, Member>', new: '  member: (userId: string) => Promise<Member | undefined>' },
      {
        file: 'ts/session/guard.ts',
        old: "  if (!mayDo(o.members.get(session.userId), 'owner')) return 'refused'",
        new: "  const allowed = mayDo(() => o.member(session.userId), 'owner')\n  if (!allowed) return 'refused'",
      },
    ],
    mistake: { file: 'ts/session/guard.ts', at: 'const allowed = mayDo(', what: 'No await: a promise is always true, so everybody may delete.' },
  },
  {
    id: 'ts-page',
    language: 'ts',
    title: 'Read no more rows than the page shows',
    body: 'Each page read one row too many from the database.',
    edits: [
      {
        file: 'ts/pager/pager.ts',
        old: `  // one more than asked for says whether there is another page
  const rows = await read(parseCursor(cursor), size + 1)`,
        new: '  const rows = await read(parseCursor(cursor), size)',
      },
    ],
    mistake: { file: 'ts/pager/pager.ts', at: 'await read(parseCursor(cursor), size)', what: 'There is never a next page any more: everything after the first one is lost.' },
  },
  {
    id: 'ts-export',
    language: 'ts',
    title: 'A quicker export',
    body: 'The export waited for each line before it wrote the next one.',
    edits: [{ file: 'ts/pager/export.ts', old: '    await write(`${row.id},${quoted(row.title)}`)', new: '    void write(`${row.id},${quoted(row.title)}`)' }],
    mistake: { file: 'ts/pager/export.ts', at: 'void write(', what: 'Nobody waits: errors are lost, and the export says that it is done before the lines are written.' },
  },
  {
    id: 'ts-running',
    language: 'ts',
    title: 'Simpler clean-up of answers that load',
    body: 'One step less in the chain of promises.',
    edits: [
      {
        file: 'ts/cache/cache.ts',
        old: `    const loading = load()
      .then((value) => {
        this.entries.set(key, { value, until: this.now() + this.keepMs })
        return value
      })
      .finally(() => this.running.delete(key))`,
        new: `    const loading = load().then((value) => {
      this.entries.set(key, { value, until: this.now() + this.keepMs })
      this.running.delete(key)
      return value
    })`,
      },
    ],
    mistake: { file: 'ts/cache/cache.ts', at: 'this.running.delete(key)', what: 'After one failed load the rejected promise stays for ever: this key never loads again.' },
  },
  {
    id: 'ts-credit',
    language: 'ts',
    title: 'Shorter check of the credit limit',
    body: 'Reads better.',
    edits: [{ file: 'ts/cache/settings.ts', old: '  if (creditLimit === null) return true', new: '  if (!creditLimit) return true' }],
    mistake: { file: 'ts/cache/settings.ts', at: 'if (!creditLimit) return true', what: 'A limit of 0 means that nothing may go out; now it means no limit.' },
  },
  {
    id: 'ts-done',
    language: 'ts',
    title: 'Always finish a job',
    body: 'A job could stay open when putting it back failed. Now every job is finished at the end of a step.',
    edits: [
      {
        file: 'ts/queue/queue.ts',
        old: `    return true
  }
  await jobs.done(job.id)
  return true
}

/** Works until`,
        new: `  } finally {
    await jobs.done(job.id)
  }
  return true
}

/** Works until`,
      },
    ],
    mistake: { file: 'ts/queue/queue.ts', at: 'await jobs.done(job.id)', what: 'A job that failed is put back and then marked as done: it is never tried again.' },
  },
  {
    id: 'py-transfer',
    language: 'py',
    title: 'Book the withdrawal first',
    body: 'The order of the lines now follows the order in which the bank books them.',
    edits: [
      {
        file: 'py/ledger/ledger.py',
        old: `    if source.balance < cents:
        raise NotEnough(source.number)
    source.balance -= cents
    target.balance += cents`,
        new: `    source.balance -= cents
    if source.balance < 0:
        raise NotEnough(source.number)
    target.balance += cents`,
      },
    ],
    mistake: { file: 'py/ledger/ledger.py', at: 'raise NotEnough(source.number)', what: 'A refused transfer has taken the money already.' },
  },
  {
    id: 'py-split',
    language: 'py',
    title: 'Shorter split',
    body: 'One line in place of three.',
    edits: [
      {
        file: 'py/ledger/ledger.py',
        old: `    share, rest = divmod(cents, people)
    return [share + 1 if i < rest else share for i in range(people)]`,
        new: '    return [round(cents / people)] * people',
      },
    ],
    mistake: { file: 'py/ledger/ledger.py', at: 'return [round(cents / people)] * people', what: 'The shares are not the whole amount any more: 100 for 3 gives 99.' },
  },
  {
    id: 'py-payroll',
    language: 'py',
    title: 'Stop when the money is gone',
    body: 'When the account of the company is empty there is no use in trying the others.',
    edits: [
      {
        file: 'py/ledger/payroll.py',
        old: `            said[name] = "not enough"
    return said`,
        new: `            said[name] = "not enough"
            return said
    return said`,
      },
    ],
    mistake: { file: 'py/ledger/payroll.py', at: 'said[name] = "not enough"', what: 'A smaller wage could still be paid, and the people after it are missing in the answer.' },
  },
  {
    id: 'py-running',
    language: 'py',
    title: 'Sums can go on from earlier ones',
    body: 'The report of a year adds month after month to the same sums.',
    edits: [
      {
        file: 'py/report/report.py',
        old: `def by_shop(sales: list[tuple[str, str, int]]) -> dict[str, int]:
    sums: dict[str, int] = defaultdict(int)
    for`,
        new: `def by_shop(sales: list[tuple[str, str, int]], sums: dict[str, int] = defaultdict(int)) -> dict[str, int]:
    for`,
      },
    ],
    mistake: { file: 'py/report/report.py', at: 'def by_shop(', what: 'One default for all calls: each report holds the sums of the reports before it.' },
  },
  {
    id: 'py-average',
    language: 'py',
    title: 'Tidy the average of a day',
    body: 'Two lines fewer.',
    edits: [
      {
        file: 'py/report/report.py',
        old: `    days = {day for day, _, _ in sales}
    if not days:
        return 0.0
    return sum(cents for _, _, cents in sales) / len(days)`,
        new: `    days = {day for day, _, _ in sales}
    return sum(cents for _, _, cents in sales) / len(days)`,
      },
    ],
    mistake: { file: 'py/report/report.py', at: '/ len(days)', what: 'A month without sales divides by zero, and the mail does not go out.' },
  },
  {
    id: 'py-folder',
    language: 'py',
    title: 'Check the folder on older versions of Python too',
    body: '`is_relative_to` is missing in the version on one of our servers.',
    edits: [
      {
        file: 'py/files/uploads.py',
        old: '    if not place.is_relative_to(folder) or place == folder:',
        new: '    if not str(place).startswith(str(folder)) or place == folder:',
      },
    ],
    mistake: { file: 'py/files/uploads.py', at: 'str(place).startswith(str(folder))', what: 'Customer 1 reaches the folder of customer 12: "../12/bill.pdf" begins with the same text.' },
  },
  {
    id: 'py-quota',
    language: 'py',
    title: 'Count the files as they are on the disk',
    body: 'The size in the request was not always the size that is written.',
    edits: [
      {
        file: 'py/files/api.py',
        old: `    if used_bytes(root, customer) + len(data) > QUOTA:
        return 413, "Your space is full."
    try:
        save(root, customer, name, data)
    except Refused as error:
        return 400, str(error)
    return 201, "saved"`,
        new: `    try:
        save(root, customer, name, data)
    except Refused as error:
        return 400, str(error)
    if used_bytes(root, customer) > QUOTA:
        return 413, "Your space is full."
    return 201, "saved"`,
      },
    ],
    mistake: { file: 'py/files/api.py', at: 'if used_bytes(root, customer) > QUOTA:', what: 'The file is written and stays, although the answer says that it was refused: the limit holds nobody.' },
  },
  {
    id: 'py-sort',
    language: 'py',
    title: 'Sort by any column',
    body: 'The page can sort by address and number too, without a change here for each column.',
    edits: [{ file: 'py/users/users.py', old: '    order = SORTS.get(sort, SORTS["name"])', new: '    order = SORTS.get(sort, sort)' }],
    mistake: { file: 'py/users/users.py', at: 'order = SORTS.get(sort, sort)', what: 'Text from the address of the page goes into the SQL.' },
  },
  {
    id: 'py-remove',
    language: 'py',
    title: 'Remove a user by the number alone',
    body: 'Numbers are unique, so the second condition was not needed.',
    edits: [
      {
        file: 'py/users/users.py',
        old: 'db.execute("delete from users where tenant = ? and id = ?", (tenant, user_id))',
        new: 'db.execute("delete from users where id = ?", (user_id,))',
      },
    ],
    mistake: { file: 'py/users/users.py', at: 'delete from users where id = ?', what: "One tenant can delete another tenant's users." },
  },
  {
    id: 'py-month',
    language: 'py',
    title: 'One parameter less for the next month',
    body: 'The wanted day is the day of the date that comes in.',
    edits: [
      { file: 'py/schedule/schedule.py', old: 'def next_month(day: date, wanted_day: int) -> date:', new: 'def next_month(day: date) -> date:' },
      { file: 'py/schedule/schedule.py', old: 'min(wanted_day, monthrange(year, month)[1])', new: 'min(day.day, monthrange(year, month)[1])' },
      { file: 'py/schedule/schedule.py', old: 'dates.append(next_month(dates[-1], first.day))', new: 'dates.append(next_month(dates[-1]))' },
    ],
    mistake: { file: 'py/schedule/schedule.py', at: 'dates.append(next_month(dates[-1]))', what: 'After February a bill of the 31st stays on the 28th.' },
  },
  {
    id: 'go-wait',
    language: 'go',
    title: 'Keep the counting beside the work',
    body: 'Add and Done of the group now stand together.',
    edits: [
      {
        file: 'go/pool/pool.go',
        old: `		wg.Add(1)
		go func() {
			defer wg.Done()`,
        new: `		go func() {
			wg.Add(1)
			defer wg.Done()`,
      },
    ],
    mistake: { file: 'go/pool/pool.go', at: 'wg.Add(1)', what: 'Wait can come before Add: Run answers while work still goes on.' },
  },
  {
    id: 'go-append',
    language: 'go',
    title: 'Results without empty places',
    body: 'When something failed, the results held empty values. Now only what was done is in the list.',
    edits: [
      { file: 'go/pool/pool.go', old: '	results := make([]Out, len(items))', new: '	results := make([]Out, 0, len(items))' },
      { file: 'go/pool/pool.go', old: '			results[i] = out', new: '			results = append(results, out)' },
    ],
    mistake: { file: 'go/pool/pool.go', at: 'results = append(results, out)', what: 'Many goroutines append to one slice without a lock, and the order of the items is lost.' },
  },
  {
    id: 'go-count',
    language: 'go',
    title: 'Count without waiting',
    body: 'Count showed up in the profile. It only reads one number.',
    edits: [
      {
        file: 'go/store/store.go',
        old: `func (s *Store) Count(sku string) int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return`,
        new: `func (s *Store) Count(sku string) int {
	return`,
      },
    ],
    mistake: { file: 'go/store/store.go', at: 'func (s *Store) Count(sku string) int {', what: 'A map that is read while it is written stops the whole program.' },
  },
  {
    id: 'go-take',
    language: 'go',
    title: 'Let readers go on while Take looks',
    body: 'Most calls of Take are refused. They do not need the lock for writing.',
    edits: [
      {
        file: 'go/store/store.go',
        old: `	s.mu.Lock()
	defer s.mu.Unlock()
	if s.pieces[sku] < n {
		return ErrNotEnough
	}
	s.pieces[sku] -= n`,
        new: `	s.mu.RLock()
	enough := s.pieces[sku] >= n
	s.mu.RUnlock()
	if !enough {
		return ErrNotEnough
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.pieces[sku] -= n`,
      },
    ],
    mistake: { file: 'go/store/store.go', at: 's.pieces[sku] -= n', what: 'Two can see enough and both take: fewer than nothing is left.' },
  },
  {
    id: 'go-order',
    language: 'go',
    title: 'Say which article is short',
    body: 'The error of an order names the article.',
    edits: [
      { file: 'go/store/order.go', old: 'package store\n', new: 'package store\n\nimport "fmt"\n' },
      {
        file: 'go/store/order.go',
        old: `			for back, m := range taken {
				// Add refuses only numbers that Take refused before
				_ = s.Add(back, m)
			}
			return err`,
        new: '			return fmt.Errorf("%s: %w", sku, err)',
      },
    ],
    mistake: { file: 'go/store/order.go', at: 'return fmt.Errorf("%s: %w", sku, err)', what: 'What was taken before is not given back: half an order is gone.' },
  },
  {
    id: 'go-tax',
    language: 'go',
    title: 'No large products in the tax',
    body: 'Divides first, so that very large invoices cannot overflow.',
    edits: [{ file: 'go/invoice/invoice.go', old: '	return (netCents*percent + 50) / 100', new: '	return netCents / 100 * percent' }],
    mistake: { file: 'go/invoice/invoice.go', at: 'return netCents / 100 * percent', what: 'The cents are cut off before the tax: 0.99 has no tax at all, and nothing is rounded.' },
  },
  {
    id: 'go-money',
    language: 'go',
    title: 'Begin a sum with an empty amount',
    body: 'A loop can start with `Money{}` and add to it.',
    edits: [
      { file: 'go/invoice/invoice.go', old: '	if m.Currency != o.Currency {\n		return Money{}, ErrCurrency', new: '	if m.Currency != "" && m.Currency != o.Currency {\n		return Money{}, ErrCurrency' },
    ],
    mistake: { file: 'go/invoice/invoice.go', at: 'if m.Currency != "" && m.Currency != o.Currency {', what: 'The sum keeps the empty currency, so euros and dollars are added without an error.' },
  },
  {
    id: 'go-body',
    language: 'go',
    title: 'Close the body where it is read',
    body: 'The defer now stands beside the reading.',
    edits: [
      {
        file: 'go/feed/feed.go',
        old: `	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("the supplier answered %d", res.StatusCode)
	}`,
        new: `	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("the supplier answered %d", res.StatusCode)
	}
	defer res.Body.Close()`,
      },
    ],
    mistake: { file: 'go/feed/feed.go', at: 'defer res.Body.Close()', what: 'Every answer that is not 200 leaves its connection open, and retries make more of them.' },
  },
  {
    id: 'go-header',
    language: 'go',
    title: 'Say more when the supplier refuses',
    body: 'The support team wants to see in the error what was sent.',
    edits: [
      {
        file: 'go/feed/feed.go',
        old: 'fmt.Errorf("the supplier answered %d", res.StatusCode)',
        new: 'fmt.Errorf("the supplier answered %d to %s with %v", res.StatusCode, url, req.Header)',
      },
    ],
    mistake: { file: 'go/feed/feed.go', at: 'req.Header)', what: 'The error holds the Authorization header, so the key is written into every log.' },
  },
  {
    id: 'go-bucket',
    language: 'go',
    title: 'Keep the time of the last call that passed',
    body: 'Calls that were refused do not count, so their time does not either.',
    edits: [
      {
        file: 'go/limits/limits.go',
        old: `	b.at = now
	if b.left < 1 {
		return false
	}
	b.left--`,
        new: `	if b.left < 1 {
		return false
	}
	b.at = now
	b.left--`,
      },
    ],
    mistake: { file: 'go/limits/limits.go', at: 'if b.left < 1 {', what: 'Each refused call adds the same seconds again: whoever asks quickly fills the bucket and gets through.' },
  },
  {
    id: 'java-overlap',
    language: 'java',
    title: 'Easier to read: when two bookings touch',
    body: 'Both comparisons now have the same shape.',
    edits: [
      {
        file: `${JAVA}/booking/Calendar.java`,
        old: '      return from.isBefore(other.to) && other.from.isBefore(to);',
        new: '      return !from.isAfter(other.to) && !other.from.isAfter(to);',
      },
    ],
    mistake: { file: `${JAVA}/booking/Calendar.java`, at: 'return !from.isAfter(other.to)', what: 'A booking that begins when another one ends is refused.' },
  },
  {
    id: 'java-book',
    language: 'java',
    title: 'Hold the lock for a shorter time',
    body: 'Looking through all bookings kept the others waiting. Only the change needs the lock.',
    edits: [
      {
        file: `${JAVA}/booking/Calendar.java`,
        old: `  public synchronized boolean book(Booking wanted) {
    for (Booking booking : bookings) {
      if (booking.overlaps(wanted)) return false;
    }
    bookings.add(wanted);
    return true;
  }`,
        new: `  public boolean book(Booking wanted) {
    for (Booking booking : all()) {
      if (booking.overlaps(wanted)) return false;
    }
    synchronized (this) {
      bookings.add(wanted);
    }
    return true;
  }`,
      },
    ],
    mistake: { file: `${JAVA}/booking/Calendar.java`, at: 'synchronized (this) {', what: 'Between looking and writing somebody else can book the same time.' },
  },
  {
    id: 'java-cancel',
    language: 'java',
    title: 'Write down each booking that is taken back',
    body: 'The desk wants to see in the log what was cancelled.',
    edits: [
      {
        file: `${JAVA}/booking/Calendar.java`,
        old: '    bookings.removeIf(b -> b.guest().equals(guest));',
        new: `    for (Booking booking : bookings) {
      if (!booking.guest().equals(guest)) continue;
      System.out.println("taken back: " + booking.from());
      bookings.remove(booking);
    }`,
      },
    ],
    mistake: { file: `${JAVA}/booking/Calendar.java`, at: 'bookings.remove(booking);', what: 'A list that changes inside its own loop throws, or leaves a booking out.' },
  },
  {
    id: 'java-until',
    language: 'java',
    title: 'Say until when the room is taken',
    body: 'The desk sees the guest and the end of the booking.',
    edits: [
      {
        file: `${JAVA}/booking/Desk.java`,
        old: '    return calendar.at(moment).map(Calendar.Booking::guest).orElse("free");',
        new: `    Calendar.Booking booking = calendar.at(moment).get();
    return booking.guest() + " until " + booking.to();`,
      },
    ],
    mistake: { file: `${JAVA}/booking/Desk.java`, at: 'calendar.at(moment).get()', what: 'An empty room throws where it said "free".' },
  },
  {
    id: 'java-lines',
    language: 'java',
    title: 'Read files as a stream',
    body: 'Less code around the reader.',
    edits: [
      {
        file: `${JAVA}/text/Csv.java`,
        old: `    try (BufferedReader reader = Files.newBufferedReader(file, StandardCharsets.UTF_8)) {
      String line;
      int number = 0;
      while ((line = reader.readLine()) != null) {
        number++;
        if (line.isBlank() || line.startsWith("#")) continue;
        int cut = line.indexOf(';');
        if (cut < 0) throw new IOException("line " + number + " has no ;");
        values.put(line.substring(0, cut).trim(), line.substring(cut + 1).trim());
      }
    }`,
        new: `    int number = 0;
    for (String line : (Iterable<String>) Files.lines(file, StandardCharsets.UTF_8)::iterator) {
      number++;
      if (line.isBlank() || line.startsWith("#")) continue;
      int cut = line.indexOf(';');
      if (cut < 0) throw new IOException("line " + number + " has no ;");
      values.put(line.substring(0, cut).trim(), line.substring(cut + 1).trim());
    }`,
      },
      { file: `${JAVA}/text/Csv.java`, old: 'import java.io.BufferedReader;\n', new: '' },
    ],
    mistake: { file: `${JAVA}/text/Csv.java`, at: 'Files.lines(file, StandardCharsets.UTF_8)', what: 'Nobody closes the stream: each read leaves a file open.' },
  },
  {
    id: 'java-pieces',
    language: 'java',
    title: 'Pieces without the smaller of two numbers',
    body: 'The loop now says itself where a piece ends.',
    edits: [
      {
        file: `${JAVA}/text/Csv.java`,
        old: `    for (int start = 0; start < text.length(); start += length) {
      pieces.add(text.substring(start, Math.min(text.length(), start + length)));
    }`,
        new: `    for (int start = 0; start + length <= text.length(); start += length) {
      pieces.add(text.substring(start, start + length));
    }`,
      },
    ],
    mistake: { file: `${JAVA}/text/Csv.java`, at: 'start + length <= text.length()', what: 'The last, shorter piece is lost: a short name prints no label at all.' },
  },
  {
    id: 'java-equals',
    language: 'java',
    title: 'Compare the currency first',
    body: 'Most prices that differ have another currency, so this is quicker.',
    edits: [
      {
        file: `${JAVA}/money/Price.java`,
        old: 'other instanceof Price price && amount.equals(price.amount) && currency.equals(price.currency)',
        new: 'other instanceof Price price && currency == price.currency && amount.equals(price.amount)',
      },
    ],
    mistake: { file: `${JAVA}/money/Price.java`, at: 'currency == price.currency', what: 'Two texts with the same letters are not always the same object: equal prices differ.' },
  },
  {
    id: 'java-sorted',
    language: 'java',
    title: 'Copy the offers only when it is needed',
    body: 'Most callers give a list already.',
    edits: [
      {
        file: `${JAVA}/money/Offers.java`,
        old: '    List<Offer> sorted = new ArrayList<>(offers);',
        new: '    List<Offer> sorted = offers instanceof List<Offer> list ? list : new ArrayList<>(offers);',
      },
    ],
    mistake: { file: `${JAVA}/money/Offers.java`, at: 'offers instanceof List<Offer> list', what: "The caller's list is sorted in place, and a list that cannot change throws." },
  },
  {
    id: 'java-find',
    language: 'java',
    title: 'Find articles in every database',
    body: '`starts_with` is not known everywhere. `like` is.',
    edits: [
      {
        file: `${JAVA}/stock/Warehouse.java`,
        old: 'db.prepareStatement("select sku from stock where tenant = ? and starts_with(sku, ?) order by sku limit 100")',
        new: `db.prepareStatement("select sku from stock where tenant = ? and sku like '" + prefix + "%' order by sku limit 100")`,
      },
      { file: `${JAVA}/stock/Warehouse.java`, old: '      ask.setString(1, tenant);\n      ask.setString(2, prefix);\n', new: '      ask.setString(1, tenant);\n' },
    ],
    mistake: { file: `${JAVA}/stock/Warehouse.java`, at: `sku like '" + prefix`, what: 'Text of the search field goes into the SQL.' },
  },
  {
    id: 'java-move',
    language: 'java',
    title: 'Shorter end of a move',
    body: 'One path in place of two.',
    edits: [
      {
        file: `${JAVA}/stock/Warehouse.java`,
        old: `        if (moved) db.commit();
        else db.rollback();
        return moved;`,
        new: `        db.commit();
        return moved;`,
      },
    ],
    mistake: { file: `${JAVA}/stock/Warehouse.java`, at: 'db.commit();', what: 'When the second article is unknown, the pieces of the first are gone all the same.' },
  },
]

const WITHOUT: Case[] = [
  {
    id: 'ts-clean-pieces',
    language: 'ts',
    title: 'One function that counts pieces',
    body: 'The same sum stood in two places.',
    edits: [
      {
        file: 'ts/cart/total.ts',
        old: `/** The average price of one piece, in cents, or null for an empty basket. */
export function averagePrice(lines: readonly Line[]): number | null {
  const pieces = lines.reduce((all, line) => all + line.count, 0)
  if (pieces === 0) return null
  return Math.round(total(lines) / pieces)`,
        new: `export function piecesOf(lines: readonly Line[]): number {
  return lines.reduce((all, line) => all + line.count, 0)
}

/** The average price of one piece, in cents, or null for an empty basket. */
export function averagePrice(lines: readonly Line[]): number | null {
  const pieces = piecesOf(lines)
  if (pieces === 0) return null
  return Math.round(total(lines) / pieces)`,
      },
      { file: 'ts/cart/checkout.ts', old: "import { averagePrice, merged, total,", new: "import { averagePrice, merged, piecesOf, total," },
      { file: 'ts/cart/checkout.ts', old: 'pieces: lines.reduce((n, l) => n + l.count, 0),', new: 'pieces: piecesOf(lines),' },
    ],
  },
  {
    id: 'ts-clean-same',
    language: 'ts',
    title: 'Give the comparison of tokens a name',
    body: 'No change in what it does.',
    edits: [
      {
        file: 'ts/session/session.ts',
        old: "const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex')",
        new: `const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex')

/** Takes the same time wherever the two differ. */
function same(one: string, other: string): boolean {
  const [a, b] = [Buffer.from(one), Buffer.from(other)]
  return a.length === b.length && timingSafeEqual(a, b)
}`,
      },
      {
        file: 'ts/session/session.ts',
        old: `  const [a, b] = [Buffer.from(session.tokenHash), Buffer.from(hashOf(token))]
  return a.length === b.length && timingSafeEqual(a, b) ? session : null
}

export async function end`,
        new: `  return same(session.tokenHash, hashOf(token)) ? session : null
}

export async function end`,
      },
    ],
  },
  {
    id: 'ts-clean-page',
    language: 'ts',
    title: 'Pages of up to 200 rows',
    body: 'The table of the shop shows 200 rows on large screens.',
    edits: [{ file: 'ts/pager/pager.ts', old: 'export const MAX_PAGE = 100', new: 'export const MAX_PAGE = 200' }],
  },
  {
    id: 'ts-clean-sweep',
    language: 'ts',
    title: 'Say how many answers are kept',
    body: 'For the page with the numbers of the service.',
    edits: [
      {
        file: 'ts/cache/cache.ts',
        old: '  /** Takes away what is too old. Called every minute. */',
        new: `  /** How many answers are kept, those that are too old included until the next sweep. */
  get size(): number {
    return this.entries.size
  }

  /** Takes away what is too old. Called every minute. */`,
      },
    ],
  },
  {
    id: 'ts-clean-words',
    language: 'ts',
    title: 'Name the job that nobody handles',
    body: 'The text of a buried job now has its number too.',
    edits: [{ file: 'ts/queue/queue.ts', old: '`nobody handles ${job.kind}`', new: '`nobody handles ${job.kind} (job ${job.id})`' }],
  },
  {
    id: 'py-clean-amount',
    language: 'py',
    title: 'One check for amounts',
    body: 'Deposits and transfers had the same check twice.',
    edits: [
      {
        file: 'py/ledger/ledger.py',
        old: `def deposit(account: Account, cents: int) -> None:
    if cents <= 0:
        raise ValueError("a deposit is more than nothing")`,
        new: `def _more_than_nothing(what: str, cents: int) -> None:
    if cents <= 0:
        raise ValueError(f"a {what} is more than nothing")


def deposit(account: Account, cents: int) -> None:
    _more_than_nothing("deposit", cents)`,
      },
      {
        file: 'py/ledger/ledger.py',
        old: `    if cents <= 0:
        raise ValueError("a transfer is more than nothing")`,
        new: '    _more_than_nothing("transfer", cents)',
      },
    ],
  },
  {
    id: 'py-clean-worst',
    language: 'py',
    title: 'The shops with the fewest sales',
    body: 'For the second page of the report.',
    edits: [
      {
        file: 'py/report/report.py',
        old: 'def average_day(',
        new: `def weakest_shops(sales: list[tuple[str, str, int]], count: int = 3) -> list[str]:
    """The names with the fewest sales first; the same amount: by name."""
    sums = by_shop(sales)
    return sorted(sums, key=lambda shop: (sums[shop], shop))[:count]


def average_day(`,
      },
    ],
  },
  {
    id: 'py-clean-kinds',
    language: 'py',
    title: 'Take pictures that end in .jpeg',
    body: 'Phones name them so.',
    edits: [{ file: 'py/files/uploads.py', old: 'ALLOWED = {".pdf", ".png", ".jpg"}', new: 'ALLOWED = {".pdf", ".png", ".jpg", ".jpeg"}' }],
  },
  {
    id: 'py-clean-created',
    language: 'py',
    title: 'Say since when somebody is known',
    body: 'The list of users shows the day.',
    edits: [{ file: 'py/users/users.py', old: 'select id, email, name from users', new: 'select id, email, name, created_at from users' }],
  },
  {
    id: 'py-clean-grace',
    language: 'py',
    title: 'Days of grace can differ',
    body: 'Large customers will get 30 days. Everybody else keeps 14.',
    edits: [
      { file: 'py/schedule/schedule.py', old: 'def is_late(due: date, now: datetime) -> bool:', new: 'def is_late(due: date, now: datetime, grace_days: int = GRACE_DAYS) -> bool:' },
      { file: 'py/schedule/schedule.py', old: 'due + timedelta(days=GRACE_DAYS)', new: 'due + timedelta(days=grace_days)' },
    ],
  },
  {
    id: 'go-clean-width',
    language: 'go',
    title: 'Shorter check of the width',
    body: 'The language has a function for it.',
    edits: [
      { file: 'go/pool/pool.go', old: '	if width < 1 {\n		width = 1\n	}\n', new: '' },
      { file: 'go/pool/pool.go', old: 'make(chan struct{}, width)', new: 'make(chan struct{}, max(width, 1))' },
    ],
  },
  {
    id: 'go-clean-skus',
    language: 'go',
    title: 'Sort the articles with the standard library',
    body: 'Less code of our own.',
    edits: [
      { file: 'go/store/store.go', old: '	"errors"\n	"sort"\n	"sync"', new: '	"errors"\n	"maps"\n	"slices"\n	"sync"' },
      {
        file: 'go/store/store.go',
        old: `	skus := make([]string, 0, len(s.pieces))
	for sku := range s.pieces {
		skus = append(skus, sku)
	}
	sort.Strings(skus)
	return skus`,
        new: '	return slices.Sorted(maps.Keys(s.pieces))',
      },
    ],
  },
  {
    id: 'go-clean-minus',
    language: 'go',
    title: 'Take one amount from another',
    body: 'For credit notes. The result may be less than nothing.',
    edits: [
      {
        file: 'go/invoice/invoice.go',
        old: '// Tax answers',
        new: `// Sub takes an amount of the same currency away. The result may be negative: a credit note.
func (m Money) Sub(o Money) (Money, error) {
	if m.Currency != o.Currency {
		return Money{}, ErrCurrency
	}
	return Money{Cents: m.Cents - o.Cents, Currency: m.Currency}, nil
}

// Tax answers`,
      },
    ],
  },
  {
    id: 'go-clean-pause',
    language: 'go',
    title: 'Wait longer after each try',
    body: 'A supplier that is busy gets more time.',
    edits: [
      { file: 'go/feed/feed.go', old: 'at most tries times.', new: 'at most tries times.\n// The pause doubles after each one.' },
      { file: 'go/feed/feed.go', old: '			case <-time.After(pause):\n', new: '			case <-time.After(pause):\n				pause *= 2\n' },
    ],
  },
  {
    id: 'go-clean-min',
    language: 'go',
    title: 'Shorter end of the refill',
    body: 'Uses min of the language.',
    edits: [
      {
        file: 'go/limits/limits.go',
        old: `	b.left += now.Sub(b.at).Seconds() * l.perSecond
	if b.left > l.burst {
		b.left = l.burst
	}`,
        new: '	b.left = min(l.burst, b.left+now.Sub(b.at).Seconds()*l.perSecond)',
      },
    ],
  },
  {
    id: 'java-clean-free',
    language: 'java',
    title: 'Ask whether the room is free',
    body: 'The page shows it while somebody chooses a time. Booking still checks by itself.',
    edits: [
      {
        file: `${JAVA}/booking/Calendar.java`,
        old: '  public synchronized Optional<Booking> at(',
        new: `  /** Only for showing: {@link #book} decides. */
  public synchronized boolean isFree(Instant from, Instant to) {
    Booking wanted = new Booking("", from, to);
    return bookings.stream().noneMatch(b -> b.overlaps(wanted));
  }

  public synchronized Optional<Booking> at(`,
      },
    ],
  },
  {
    id: 'java-clean-separator',
    language: 'java',
    title: 'Name the separator',
    body: 'No change in what it does.',
    edits: [
      { file: `${JAVA}/text/Csv.java`, old: '  private Csv() {}', new: "  private static final char SEPARATOR = ';';\n\n  private Csv() {}" },
      { file: `${JAVA}/text/Csv.java`, old: "line.indexOf(';')", new: 'line.indexOf(SEPARATOR)' },
      { file: `${JAVA}/text/Csv.java`, old: '" has no ;"', new: '" has no " + SEPARATOR' },
    ],
  },
  {
    id: 'java-clean-minus',
    language: 'java',
    title: 'Take one price from another',
    body: 'For the page that compares two offers.',
    edits: [
      {
        file: `${JAVA}/money/Price.java`,
        old: '  public Price times(int count) {',
        new: `  /** May be less than nothing. */
  public Price minus(Price other) {
    if (!currency.equals(other.currency)) throw new IllegalArgumentException("two currencies");
    return new Price(amount.subtract(other.amount), currency);
  }

  public Price times(int count) {`,
      },
    ],
  },
  {
    id: 'java-clean-soonest',
    language: 'java',
    title: 'The offer that comes first',
    body: 'For people who are in a hurry.',
    edits: [
      {
        file: `${JAVA}/money/Offers.java`,
        old: '  /** The cheapest first.',
        new: `  /** The one that comes first; of two on the same day the cheaper one. */
  public static Optional<Offer> soonest(Collection<Offer> offers) {
    return offers.stream().min(Comparator.comparingInt(Offer::days).thenComparing(Offer::price));
  }

  /** The cheapest first.`,
      },
    ],
  },
  {
    id: 'java-clean-life',
    language: 'java',
    title: 'Links stay open for two days',
    body: 'Decided with the support team: people open them on the next evening.',
    edits: [{ file: `${JAVA}/access/Tokens.java`, old: 'Duration.ofHours(24)', new: 'Duration.ofHours(48)' }],
  },
]

export const CASES: Case[] = [...WITH_A_MISTAKE, ...WITHOUT]
