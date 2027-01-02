# People outside the company who answer, and emails in your own words

A customer knows whether a delivery in two parts is all right. An auditor knows whether a report may be published. Neither of them has an account here, and neither should need one. They get an email in the words of the package, open one page with a code, and answer one question. This page says how that works, what it can never do, and what an area has to allow first.

Nobody outside is asked until an administrator allows it. The area has the part `flows`, from the page [**New parts**](new-parts.md#turn-a-part-on-and-off) or from [`features`](runtime.md#new-parts-of-an-area) in its settings, and the page **People outside** names the domain. Without either, people of the area are asked, as always, and an email says only that something waits.

## For whoever gets the email

1. **Read the email.** It says who asks, what about, and until when. It asks for no password. When it has a button for yes and a link for no, each opens the page with that answer chosen. Nothing counts before you send it there.
2. **Open the page** behind the link. It shows the first letter of the address that was asked, and nothing about the case.
3. **Send me the code.** Six digits come to that same address. They are good for 15 minutes, and only the newest ones count.
4. **Type the code.** The page opens in this browser for an hour. It shows the question, the files that belong to it, and the form.
5. **Answer.** The page says that the answer has arrived, and after a yes or a no which of the two it was. From then on the link opens no question any more.
6. **It was the wrong one?** After a yes or a no the page has **Take it back**, for as long as the company [gives for it](approvals.md#i-have-pressed-the-wrong-one), and when others have to answer too, until they have. Then the same page asks you once more. An answer to a question counts at once.

An email that was passed on to a colleague does not help the colleague: the code goes to the address that was asked. The same holds for every program that opens links in emails to look at them. It sees the door and nothing else, and it answers nothing. However often it opens the link, and also when it writes the address anew, such as in small letters, the link of the person stays open.

| You see | It means |
| --- | --- |
| The link is not complete | A mail program has cut it off. Copy it whole |
| There is a newer link | Somebody has sent you another one. Take the newest email |
| It is not needed any more | Somebody else has answered, enough have said yes, or the case has ended |
| The time is over | The people who asked go on without the answer. Write to them if you still have something to say |
| The link is closed | Ten wrong codes were typed. The people who asked can send you a new one |

## For whoever makes the package

An [approval](package-format.md) and a step of the kind `ask` can have two fields: `mail` with the words, and `outside` with the people.

```yaml
- id: ask-customer
  title: Ask the customer whether two parts are all right
  kind: ask
  to: role:sales
  question: Is it all right that we deliver order ${steps.offer.output.number} in two parts?
  form:
    - id: answer
      label: Your answer
      kind: choice
      options: [{ value: "yes", label: "Yes, that is all right" }, { value: "no", label: "No" }]
      required: true
  deadline: 48h
  mail:
    texts:
      en:
        subject: Please look at our offer ${steps.offer.output.number} until ${deadline.day}
        text: We want to deliver order ${steps.offer.output.number} in two parts. Is that all right for you?
        page: |-
          We want to deliver order ${steps.offer.output.number} in two parts.
          The price stays ${steps.offer.output.total}. Is that all right for you?
  outside:
    people:
      - { email: "${steps.offer.output.contact}", name: "${steps.offer.output.contact_name}", language: "${steps.offer.output.language}" }
    files: ["${input.offer}"]
```

The whole example is the package [`offer`](../../packages/agent-spec/fixtures/v1/offer). The same fields are in both kits: `mail`, `outside` and `deadline` in TypeScript, and the same names in Python.

### An email in your own words

- **The Runtime writes around your words:** the greeting with the name, the button, that an answer by email does not count and [who reads it](approvals.md#when-somebody-answers-an-email), until when the link is good and for whom, and that a program has sent it. So write neither a greeting nor a link.
- **No link comes out of a value.** A mail program makes a link of everything that looks like an address, also of a name that somebody typed into a form, such as `Ada, claim at shop.example`. Below the name of your company a reader would trust it. So an address in a name or among the words of a value is there to read, and nobody can press it. An address that you write into the words yourself stays a link, and so does a value that is a whole `https://…` and nothing else, such as the page of a parcel. A sign that nobody sees is left out of an email, and is written out on the page.
- **`${deadline.day}` and `${deadline.time}`** say until when, in the language and in the time zone of the area. The day alone has the weekday. To somebody outside whose time ends sooner (`outside.end`), they say their own end.
- **Languages** are English and German. Somebody outside gets the language that `language` says, and the first one when it says nothing. People of the area get the first one.
- **`page`** stands above the answer on the page. Every value may stand there, because a code opens it. Without it, the question stands there, or the text of the email for an approval.
- **`fields`** has the words of the form in this language: the label, the help and the choices.
- **Without `outside`**, the words are for the people of the area. The link in their email leads to the inbox as before and asks for the sign-in.
- **As plain text too.** Each email has the same words twice, once with a button and once without HTML. It loads nothing from anywhere and does not notice that somebody reads it.
- **In the design of your organisation:** a logo, colours, a header and a footer, or its own HTML, for the email and for the page. The area chooses one, and `design` beside `texts` names another one for this question ([mail-designs.md](mail-designs.md)).
- **With what your company has [below each email](below-emails.md)**, such as its seat and who leads it, where the rules of the area or of the organization say so.

**The preview** stands in Studio below the words, with values of the first test. It is there when the part [Forms, flows and emails](new-parts.md) is on for your organisation. It shows the languages one by one, and names the values that an area has to allow.

- **Lines below the text:** `facts` has up to 10, each with a label and a value: `{ label: Price, value: "${steps.offer.output.total}" }`. They stand in the email and on the page. For their values the same holds as for the text. A line without a value is left out.
- **Your words on the button:** `button` for yes and `no` for the link below it. Both open the page with that answer chosen. Without `button` it says "Open and answer".

### How many have to say yes

Without a rule, the first answer from outside counts, a no too. Eight suppliers of whom three have to say yes need one line more:

```yaml
outside:
  people:
    - { email: offers@supplier-1.test, name: Supplier 1 }
    - { email: offers@supplier-2.test, name: Supplier 2 }
    # and so on, up to 20
  enough: 3
  yes: { field: answer, is: "yes" }
  remind: 2d
  end: 5d
```

| `enough` | It is settled when |
| --- | --- |
| `one` | One has said yes. A no does not end it, as it does without the rule |
| a number | So many have said yes, whoever they are |
| `all` | All of them have said yes. One no ends it |
| `each_group` | One of each group has said yes. Each person has a `group`, such as `Purchasing` |

- **It ends by itself,** with the last yes that it needs, or as soon as too many have said no. Whoever has not answered gets an email that it is settled, and their link opens no question any more.
- **Which answer is a yes** says `yes`, for a question: a field of the form with choices, and one of them. Without it, every answer is one, and the page has "I do not answer this" with a reason, which counts as a no. For an approval, yes is yes.
- **What the next steps get:** the fields of the last answer, `reached` (true or false) and `answers` with what everybody has said: `name`, `group`, `yes`, `at`, and `answer` or `reason`.
- **All of them together are one voice.** For an action that cannot be taken back, somebody of the area says yes too, however many outside have.
- **One address counts once.** When the same address stands there twice, that person gets one email and answers once, for each group in which they stand.
- **`remind` and `end`** count from the email, and with [`clock`](approvals.md#only-while-people-work) only on working days or in working hours. Without them, the reminder comes after half of the time and the link is good until the deadline.
- **People of the area** are asked when those who can still answer are too few, not at the reminder. One of them who answers decides alone.

The whole example is the package [`price-check`](../../packages/agent-spec/fixtures/v1/price-check).

### What an email may say

A mailbox is read by many: by colleagues, by a program that looks for viruses, by whoever finds the phone. So three kinds of values stand in no email at first:

| Kind | Is |
| --- | --- |
| `amount` | Money, and every number with digits after the point |
| `person` | What a business object marks as personal: a name, an address, a number of a phone |
| `text` | Every other text of the case, because it can hold a name too |

Days, whole numbers, choices and the number of a thing are of no kind, and may stand in every email. A package that wants more writes `allow: [amount]` beside `texts`. Without it, the check of the package refuses the value ([MAIL_VALUE](checks.md#mail_value)), before there is a release. The area has to allow the kind as well. When it does not, the email goes out without your words and says only that something waits. The page behind the code still says everything.

### Who is asked

- **Up to 20 people.** The answer of one is enough, or [as many as you say](#how-many-have-to-say-yes). The others hear that it is not needed any more.
- **Their address** comes from the case or stands in the package. An address that is none asks nobody ([OUTSIDE_ADDRESS](checks.md#outside_address)).
- **Who has a role in the area** is not asked from outside. They answer in the inbox, with their role.
- **Who has said that no agent writes to them** ([said-no.md](said-no.md)) gets no email. People of the area are asked, and the run says why.
- **Up to 20 files** of the case, which they may open on the page. They see no others, and nothing else of the case.
- **In a test,** `by: outside` answers for them ([tests.md](tests.md#what-a-test-says)). In a try and in a test nobody gets an email.

### When something else came for the case

A second letter came about the case while somebody outside is asked for a yes. Their page says that something came and when, and not what it says: a person of the company has to [read it](came-again.md) first. Their yes counts when they have seen that line, and a no always counts.

### What somebody outside can never do

- **Approve alone what cannot be taken back.** For an action with `effect: final` their yes counts as one, and one of the area has to say yes too. The people of the area are asked at the same moment. The check wants `people: 2` there ([OUTSIDE_ALONE](checks.md#outside_alone)), and the Runtime holds to it also when a package of before does not say it.
- **Be both of two people.** Where two have to agree, one of them has a role in the area, however many outside say yes.
- **Say yes to something else.** They ask nothing back and want no other amount. They say yes, or no with a reason. Everything else that holds for an approval holds for theirs: it is bound to one action with one input, the [gateway](gateway.md) checks limits, policies and stops once more, and what they write goes through the [content checks](content-checks.md).

## For whoever looks after the area

### Allow it

The page **People outside** (`areas/<area>/outside`) is for administrators. Operators and auditors read it.

- **Allow a domain:** `weber.test`, for the questions of every package or of some. A domain below it, `mail.weber.test`, is another one. Everything that a package asks at another domain is asked people of the area.
- **What an email may say:** the three kinds above, none at first.
- **Design of emails:** how the emails and the page behind them look, and whether a page of your organisation stands in front of ours ([mail-designs.md](mail-designs.md#use-it-in-an-area)).
- **Allow no more:** whoever was asked at this domain and has not answered cannot answer from that moment on, and people of the area are asked in their place.

Each change has a reason and stands in the record of the area. When somebody else has changed the same line meanwhile, the page says so and writes nothing over it.

The page of a release says before it is activated what the area does not allow yet: the domains that stand in the package, the kinds that its emails want to say, and whether the part is off.

There is no switch that opens the page without a code. A link alone is read by programs, passed on and found in old mailboxes, so an answer behind it would prove nothing.

### While somebody is asked

The page of the question or of the approval in the inbox shows **Asked outside the company**: who, until when, whether the page was opened with a code, what became of each email, and what was written to them.

With a rule it is called **Who has to say yes**, and shows the rule, how it stands, and of each person the group, what they said and why.

- **Half of the time later** they get a reminder with the same link, and the people of the area are asked too. Whoever answers first counts. With a rule, people of the area are asked only when those outside are too few.
- **One email for each thing that somebody is asked.** Each has a link of its own, so nothing is put together as in the emails to people of the area. When something starts a package again and again, the same person could get many: a [budget](budgets.md) with `runs` for an `hour` and `atEnd: wait` lets the other runs begin later, and a [stop](stops.md) holds every email that has not gone out.
- **When nobody answers,** it goes on as with everybody else: the stand-in, and then the end ([Time](approvals.md#time)). The link is good until the deadline.
- **Send a new link** when an email was lost or the link was closed. The one before opens nothing any more.
- **Take back** what they do not need to answer any more. They hear it by email, when the first one went out. People of the area are asked in their place, with a rule only when too few others are left.

- **Remind now** sends the reminder at once to everybody who has not answered. It is the only one that they get.
- **+ Person** asks one more, up to 20. They read the words of the package in their language. The rules of the area hold for them too, and an address that was asked already is not asked again.
- **Another address** asks somebody else in the place of one who was not reached or does not answer. The link of the one before opens nothing any more.

Who may decide the question or the approval, and operators, can send a new link, take back and remind. Only who may decide can add a person or another address. For an approval they cannot decide it themselves any more, because nobody chooses who agrees and then agrees too. Who has said yes already adds nobody.

| What happens | What the Runtime does |
| --- | --- |
| The mail server refuses for an hour | It tries again, 8 times in about ten hours, and sends the email once. The operators read it under **Problems** |
| The server does not know the address, or all tries are over | It writes "The email did not arrive", asks people of the area at once, and tells the operators |
| A domain is not allowed, or the case has no address | It asks people of the area at once, and tells the operators which package wanted what |
| A stop holds | Nobody outside can say yes, and no email goes out. After the stop it goes on |
| Somebody guesses codes | After five wrong ones each try waits longer. After ten the link is closed, and people of the area are asked |
| Somebody opens a link whose secret is wrong | It looks like a link that never was, and it counts nowhere. The secret has 32 bytes, so nobody guesses it, and a mail system that changes the address must not close the link of the person |
| The program ends in the middle of an email | See below |

An email that comes back an hour later because a mailbox is full comes to the address in `mail.from`. The Runtime does not read that mailbox. The reminder and the people of the area who are asked at half of the time are there for that.

**A program that ends in the middle of an email.** Between the moment in which the mail server takes an email and the moment in which this is written down, nobody can say whether it went out. The next program waits five minutes. When the person has asked for a code meanwhile, the email has arrived, and nothing is sent again. Otherwise it goes out once more with the same `Message-ID`, so that many mail programs show it once. When the email is not needed any more by then, the record says that it may have been sent.

### Settings

Beside `flows` in `features`, the Runtime needs a mail server: `mail` in [runtime.md](runtime.md#settings). Without one nobody outside is asked, and the page says so. The addresses under `/answer` and `/api/v1/outside` have to be reachable from outside your network. All others can stay inside: a proxy in front of the Runtime can let these two through and nothing else, together with the files of the Console under `/assets`.

After a [restore](restore.md) every page that was open is closed, and each link asks for a new code. A link that was taken back since the backup is good again, so look at what is asked outside and take it back once more. Do it before you open the area: until then no email leaves, but for the code that somebody asks for. An email that waited in the backup counts as sent, because it has most likely gone out since, and the reminder brings the same words again.

## What the record keeps

Each step is an event of the run, with its time:

| Event | Has |
| --- | --- |
| `outside.asked` | Who was asked: address, name, language, until when. Or why not. With a rule also the group, and for a person who was added later who has added them and in whose place |
| `outside.sent` | An email, with its subject and its text word for word, and with the [design](mail-designs.md) that it had. The link and the code are not in it |
| `outside.opened` | The page was opened with a code, and when that code was sent |
| `outside.answered` | At which address, when the page was opened, and what stood on it, word for word. With a rule also yes or no, the group, and the answer or the reason |
| `outside.ended` | They can answer no more and have not: taken back and by whom, over, closed, not needed, or the email did not arrive |
| `approval.said`, `question.answered` | The answer, as for everybody. The person is `outside:` with the number of the invitation. With a rule it is written once, with the answer that settled it |
| `approval.taken_back` | They have taken their yes or their no back before it counted |

Addresses, names and words are encrypted with the key of the case, as everything that a person wrote ([record.md](record.md)). They go with the [personal data of the case](record.md#delete-the-personal-data-of-one-case). Links and codes are nowhere in the clear: a code is kept as a digest and the secret of a link encrypted, because the reminder needs it. Neither stands in a log.

## For developers

Everything is in `packages/agent-runtime/src/people/outside`:

| File | Does |
| --- | --- |
| `invite.ts` | Who is asked, and when nobody of them can answer any more. Works in the transaction of the question or the approval |
| `steps.ts` | What comes by itself: the reminder, the end, and that people of the area are asked in their place |
| `outbox.ts` | Sends the emails. A row of `outside_mails` stands in the same transaction as what it tells |
| `desk.ts` | `runtime.outside.desk`: the link, the code, the page, the answer, the files, a new link, taking back, one more person, the reminder at once |
| `rules.ts` | `runtime.outside.rules`: which domains and which kinds |
| `words.ts` | What stands around the words of the package. Studio shows the same (`@nexgile/agent-spec/mails`) |

- **Routes for a stranger:** `POST /api/v1/outside/{area}/{invitation}/look`, `…/code`, `…/open`, `…/answer`, `…/files`, and `GET …` with the cookie that the right code gives. The secret of the link stands behind the `#` of the address, which no browser sends to a server. It travels in the body of a request. A link that nobody has made, one of another area and one with a wrong secret get the same answer.
- **Routes for people of the area:** `GET /api/v1/areas/{area}/outside`, `PUT …/domains/{domain}`, `POST …/domains/{domain}/forbid`, `PUT …/kinds`, `POST …/people/{invitation}/renew` and `…/take-back`, and `POST …/asked/{approval or question}/{id}/people` and `…/remind`.
- **Locks:** always the question or the approval first, then the invitation.
- `sampleMail` of `@nexgile/agent-spec/mails` makes a preview out of a package and a test, without a server.

Measured on 28 December 2026 on a virtual machine with 4 processors, with 1,000 people asked in one area: the page behind the code opens in 0.2 s, the page of the question in the inbox in 0.2 s, and the page of 1,000 allowed domains in 0.2 s, in Firefox too. It shows the first 50 of them, a button shows 50 more, and the search looks through all.
