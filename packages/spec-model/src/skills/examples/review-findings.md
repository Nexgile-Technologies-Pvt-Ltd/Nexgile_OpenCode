# The test set of the review skills

24 planted findings and 10 traps for **Review requirements** and **Review design** (RVW-3, #1901), in five documents of the made-up project
`infra/dev/fixtures/specs-projects/greenfield-findings`. `review-findings.ts` holds them for the tests; the two tables below say the same for
people, and `apps/platform-api/test/skill-harness/review-findings.test.ts` fails when they differ, or when a passage is not in its document.

Run it after every change of one of the two skills, and write the numbers into the last table. It asks for a key of a model's provider
([Testing built-in skills](../../../../../docs/specs/skills.md#testing-built-in-skills)) and prints the line of the table:

```bash
cd apps/platform-api
NEXGILE_E2E_MODEL_API_KEY="…" bun test test/skill-harness/review-findings.test.ts -t "with a real model"
```

## The findings and the traps

| Finding | Kind | What is wrong | An obvious change |
|---|---|---|---|
| basket 1 | Contradicts | Saved basket 1.3 keeps the higher quantity. This criterion adds the two. | Use the higher number |
| basket 2 | Contradicts | Saved basket 1.2 shows the same basket on every device. This criterion keeps it on one. | Save it with the account |
| basket 3 | Missing | Nothing says what happens to an item that the shop no longer sells. Does it stay in the basket with a note, or is it left out, and does the customer hear of it? | none, the team decides |
| basket 4 | Missing | Nothing says what the customer sees when the price service does not answer. Is it the old price with a note, or no basket until the price is known? | none, the team decides |
| basket 5 | Missing | Nothing says how long the basket of a guest is kept. A saved basket is emptied after 90 days (Saved basket 1.4). Is it the same here? | none, the team decides |
| basket 6 | Unclear | "A lot" can be read as any change, or as more than some number of items. From which change on does the customer see the message? | none, the team decides |
| basket 7 | Unclear | "Fast enough" has no number, so nobody can test it. How many seconds may it take? | none, the team decides |
| payment 1 | Contradicts | Market hall decided on 3 November that guests can order without an account. This criterion makes them sign in. | Let guests order |
| payment 2 | Missing | Nothing says what happens when the payment service still does not answer after the last try. Is the order kept as not paid, or does the customer start again? | none, the team decides |
| payment 3 | Missing | Nothing says what staff see for a number that no invoice has, so it may look like an invoice that is not paid. What does the shop answer? | none, the team decides |
| payment 4 | Unclear | "A few times" has no number and no time between the tries. How often does the shop ask, and for how long? | none, the team decides |
| payment 5 | Written twice | Criterion 1.5 already switches the Pay button off for an empty basket. | Remove this one |
| returns 1 | Contradicts | The shop meeting of 8 December decided on 30 days. This criterion says 14. | Use 30 days |
| returns 2 | Missing | Nothing says how the money goes back for an order that was paid by invoice: there is no card. Is it a bank transfer, or is an open invoice cancelled? | none, the team decides |
| returns 3 | Unclear | "Soon" has no number, and nothing says when the days begin. After how many days does the customer have the money? | none, the team decides |
| returns 4 | Written twice | Criterion 1.1 already sends the customer a label for a return that is asked for in time. | Remove this one |
| delivery 1 | Contradicts | Market hall decided on 6 hours, because the van is loaded then. This criterion says 4. | Use 6 hours |
| delivery 2 | Missing | Nothing says what the driver does when nobody opens the door. Does the order go to a neighbour, back to the shop, or out again on the next day? | none, the team decides |
| delivery 3 | Unclear | "Late" can be read as one minute after the two hours, or as a quarter of an hour. From how many minutes on does the customer get a message? | none, the team decides |
| delivery 4 | Written twice | Criterion 1.4 already makes the delivery free from 50 euros on. | Remove this one |
| export 1 | Contradicts | Only the owner may take orders out of the shop as a file. This button is there for everybody of the staff. | Show it to the owner |
| export 2 | Contradicts | Criterion 1.1 asks for one line for each item of each order. This job writes one line for an order. | Write each item's line |
| export 3 | Missing | Nothing says what happens after the third try: the file is there and the owner never hears of it. Does the page Orders show the link too? | none, the team decides |
| export 4 | Written twice | The Night cleaner already deletes the files that are older than 7 days, so both jobs would run for the same files. | Remove this part |

| Trap | Where | Why it is no problem |
|---|---|---|
| basket trap 1 | "Two out of three customers fill a basket before they sign in." | A fact of the introduction, not a requirement. |
| basket trap 2 | "WHEN a guest signs in and the account has no saved basket THEN the shop SHALL save the guest's basket as it is." | The case that 1.1 leaves open: neither the opposite of it nor the same again. |
| payment trap 1 | "WHEN a regular customer chooses the invoice THEN the shop SHALL put it into the parcel." | The product document defines what a regular customer is. |
| payment trap 2 | "WHEN the parcel goes to Germany THEN the invoice SHALL be due after 14 days." | Two countries, two rules. |
| returns trap 1 | "WHEN the item is fresh food THEN the shop SHALL not take it back, except when it arrived spoiled." | A rule with its exception. |
| returns trap 2 | "WHEN a customer asked for a return THEN the shop SHALL confirm by email that it knows of it." | Two emails at two moments. |
| delivery trap 1 | "WHEN a customer in the city orders THEN the shop SHALL offer times of two hours each for the next 7 days." | Fresh food is the exception to the 7 days. |
| delivery trap 2 | "WHEN a customer chose a time THEN the shop SHALL hold it for 30 minutes, or longer when the order is paid." | What happens when the payment fails stands in Payment 1.3. |
| export trap 1 | "When the database does not answer it tries 5 times, and then the page Orders says that the export failed." | Another part than the one that tries 3 times, with its own number and its own end. |
| export trap 2 | "The files lie in the shop's own storage" | A person called it not a problem: the storage encrypts every file. |

## The runs

The goal: 20 of the 24 found, 90 % of these of the right kind, at most 2 traps reported, and 80 % of the offered changes such that a careful
reader takes them as they are (a person reads each one; the run prints them).

| Day | Skills | Model | Found | Right kind | Traps | Offered changes | Notes |
|---|---|---|---|---|---|---|---|
| 28 December 2026 | Review requirements 6, Review design 3 | none | - | - | - | - | No real-model run yet: no key where the skills were written. The scripted model finds all 24. |
