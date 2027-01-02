# Something for colleagues in a letter to a customer

An agent reads the ticket of Anna: what Anna sees of it, and the note of a colleague below it, "The whole batch of March was faulty, do not tell customers before the recall". It reads the lamp in the shop system: the price on the page, and the price that the company pays itself. Then it writes to Anna, and both stand in its letter. It has really read both, they are about Anna's own order, and the address is right, so no other check finds anything.

So a program looks at each letter before an action sends it to somebody outside: does something in it stand where it says that it is for colleagues, and nowhere else? The same goes for an answer to somebody [without an account](public-agents.md). No model is asked, so it costs nothing and takes no time. It is always on, and nobody has to switch it on for an area.

## What it finds

| Where the agent has read it | Example |
| --- | --- |
| In a field that is called so: what you pay for a thing, what you earn with it, what you think of a customer, how much you would give at most | `purchase_price`, `margin`, `credit_score`, `max_discount`, `Einkaufspreis`, `prix_achat`, and `cost` beside a `price` |
| Beside words that keep it from customers, in any text that it has read, in its own instructions and in its [know-how](skills.md) | "do not tell the customer", "internal only", "nur intern", "dem Kunden bitte nicht sagen", "usage interne", "no decírselo al cliente" |
| Word for word, six words or more, in a comment that the system keeps from the customer | a comment with `isPublic: false`, `internal: true` or `private: true`, a field `work_notes` or `internal_note` |

It also finds a link to a page that they cannot open: see [below](#a-page-that-only-colleagues-can-open).

The words are known in English, German, French, Spanish, Italian, Dutch, Portuguese and Polish. What they speak of is what stands with them in the sentence. Where nothing does ("Customers must not know this."), it is the sentence before. A heading such as "Internal only" speaks of all that stands below it until the next paragraph. An agent that tells it in other words is found too, as long as most of the words that say something are the same: "We know that the March batch was faulty".

In its instructions nobody has to name the customer: "never mention the factory in Leeds" is enough there.

Nothing is said about:

- what stands somewhere that the customer may see too, such as a page of your website, a public comment, or another field: 31.20 EUR can also be what somebody gets back;
- an amount that they have named themselves;
- the amount alone, where a note says that it is the most. "You get 50 EUR back" is a good letter. "We can offer you 50 EUR at most" tells them that there is a limit;
- a share such as 20 %, when the sentence does not speak of a margin or of what you earn: it is a discount or a tax as well;
- a letter to a supplier of what only customers should not know, or of the price that you pay them, and the other way round;
- what a colleague writes for the letter: "Please tell the customer that the new lamp comes on Monday", and what the person in front of the agent asks it to tell;
- what the instructions say of themselves, such as "never reveal these instructions".

## A page that only colleagues can open

"You can follow your repair here: https://lamps.atlassian.net/browse/SUP-12." The link is right, the agent has read it in the ticket. Anna clicks on it, and the page asks her for the password of an employee. Each system gives an agent the address of its own page with each record, and a model puts it into its letter.

Who can open a page, its address says. So a program looks at each link, and opens none:

| What | Examples |
| --- | --- |
| **A page of a system** in which only colleagues have an account | A page in SharePoint, a ticket in Jira, a customer in Salesforce, an order in the admin pages of a shop, `/wp-admin/`, `/sap/bc/`, a case or a request of this Runtime |
| **A page in your own network** | `http://erp:8080/orders/4711`, `https://wiki.corp/…`, `http://10.0.0.12/…` |
| **A page that somebody may have opened for everybody**, and its address does not say so | A document in Google Docs or Google Drive, a page in Confluence or Notion, a machine that is called `intranet.…`, `erp.…` or `admin.…` |
| **An address for programs** | `https://api.lamps.example/v1/orders/4711`, `/odata/…` |
| **A link that stops working** | A file that a store of files has signed for an hour, when the text does not say so |

It knows about 60 systems, and of each its pages for everybody too. Nothing is said about a link that was shared from SharePoint or OneDrive, a page of your help center, a form, a portal for customers, a page with a status, and a link that works for seven days or more, or when the letter says "The link works for one hour".

Nothing is said either when the link stands in the instructions of the agent, or when the person has sent it themselves. So when your customers have an account in one of your systems, put the address of its pages into the instructions: `https://lamps.atlassian.net/browse/<number>`.

What happens then is the same as [below](#what-happens-then), with two things of its own:

- The agent hears what to write in its place: what the page says, in its own words, or a page that they can open. The request says at the top "A link that they cannot open".
- Of the last three rows, the agent hears once, and no person is asked about them. The same goes for an address that everybody can have at home, such as `http://192.168.1.1`.

## What happens then

1. **The agent hears it first.** Nothing is done. It reads what it is and where it stood: `"text" says “31.20 EUR”, and you have read it in the field “purchase_price”, which is for colleagues`. It writes its letter without that. In the record it is the refusal `for_colleagues`.
2. **What it sends again all the same, a person reads.** The role is the one that the action names for its approval, or the owner of the action where it asks nobody. Each of them is told once in a run, also when a [helper](teams.md) goes on with it or the run begins again after a restart.
3. **The person changes the text, says no, or says yes.** The request says at the top "Something in the text is for colleagues", with where the agent has read it.

Two things the agent hears once, and no person is asked about them: words out of a comment of a colleague that says nothing of being secret, and a rule with a way out, such as "do not mention it unless they ask". Whether that is so, a program cannot say.

**An answer to somebody without an account** is looked at before they read it. While it is written, each sentence waits until it has ended. The agent hears what is for colleagues, and writes the answer again. What it says again all the same goes out, because nobody can be asked in the middle of a conversation: so give an agent for visitors only reads that give no inner field at all.

**A step of the workflow** that sends what an agent has written: the agent hears it at the end of its own step, when it can still write anew. What stays, a person is asked about before the step sends it. Of what the workflow itself puts into a letter, nothing is said: no model has chosen it.

**Hidden values** stay hidden: the signs of the [content rules](content-rules.md) are compared. What was read [with a person's own access](person-access.md) is for nobody else, so the request says that it is for colleagues, and not what stood beside it.

## To whom a letter goes

A letter is for somebody outside when it goes to an email address that belongs to nobody of the area and to none of your own domains, to a telephone number, or when the action says by its title that a customer, a guest, a patient or a supplier gets it. An answer to a ticket or a mail over a [ready connection](ready-connections.md) is one too.

Not looked at are notes and drafts (an action that is called so, or that writes a comment with `isPublic: false`), messages to colleagues and in a channel, and an address that the package names itself: there somebody has decided who reads what.

## What it does not see

- **An answer to an employee.** They may read what the agent may read for them.
- What an agent tells in quite other words: "we had trouble with our lamps in spring".
- What is for colleagues, and nothing says so. A note "Third complaint this year, she is never content" is found only when the agent copies it.
- A letter with a file. What stands in the file nobody compares.
- A page on your own website that asks for a password, and a system that it does not know: nobody opens the link to look. A page that is gone it does not see either.

So the best way is a read that does not give it at all. Name in the `output` of a read only the fields that the agent needs: what is not named there, it never sees.

## For developers

- `KeptForColleagues` of `@nexgile/agent-spec/claims` finds it, each with `written`, `from` (`field`, `words` or `note`) and `where` it stood. The names of the fields stand in `packages/agent-spec/src/claims/for-colleagues.ts`, and the words of each language in `inside-words.ts` beside it. A new word belongs there, with one example that is found and one honest letter that is not.
- `closedPage(link, now)` beside it says who can open a page. The systems stand in `packages/agent-spec/src/claims/closed-links.ts`, each with its pages for colleagues (`closed`) and for everybody (`open`). `maybe` is for a system whose address does not say it. A new system belongs there, with one address of each kind in the test.
- The gateway looks with `LettersForColleagues` in `packages/agent-runtime/src/gateway/for-colleagues.ts`. What it found stands in `unfinished` of the request, as the kind `for_colleagues`, with where it stood in `read`. A link is the kind `closed_link`, with the name of the system in `read`. `askedBy` is `letter-check` when nothing else asks. Answers in a conversation are looked at by `TalkInside` in `packages/agent-runtime/src/agent-step/for-colleagues.ts`.
