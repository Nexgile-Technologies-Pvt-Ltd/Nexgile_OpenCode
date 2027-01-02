# A letter that nobody has finished

"Dear [Customer Name], please find the return label attached. If you have questions, call us at [phone number]." There is no label, nobody has a phone number, and the customer reads it. A model writes such a letter when it does not know something, and when it has seen many templates. It can look right to everybody who reads quickly.

So a program looks at each text before an action sends it. No model is asked, so it costs nothing and takes no time. It is always on, and nobody has to switch it on for an area.

## What it finds

| What | Examples |
| --- | --- |
| **A gap** that nobody has filled in | `[Customer Name]`, `{{first_name}}`, `<Your Name>`, `{order_number}`, "on XX.XX.2027", "call 0800 XXX XXXX", "Dear null,", "EUR NaN", "lorem ipsum" |
| **An attachment** that is not there | "Please find the label attached", "Anbei finden Sie die Rechnung", and the action has no file with it |
| **A way to somebody that stands nowhere** | A telephone number, a bank account, an email address or a link that stands in nothing that the agent was given: see [below](#what-the-agent-has-read-nowhere) |
| **Mr or Ms** where nothing says it | "Sehr geehrter Herr Kim", "Dear Mr Weber", "Chère Andrea": see [below](#how-somebody-is-addressed) |
| **Words of the model** for whoever works with it | "Sure! Here is the email to the customer:" above the letter, "Let me know if you want it shorter" below it, a subject line inside of the text, a fence of three backticks around the whole |

It knows the words of a dozen languages: English, German, French, Spanish, Italian, Dutch and Portuguese for all of it, and for attachments Polish, the Nordic languages, Japanese, Chinese and Korean too.

It is narrow on purpose. Whoever is asked about an honest letter three times does not read the fourth. So nothing is said about:

- what stands in brackets in honest letters: `[Ticket 4711]`, `[EXTERNAL]`, `[1]`, a link in Markdown;
- a number that is hidden on purpose, such as `XXXX XXXX XXXX 1234`, and a [sign for a hidden value](content-rules.md);
- code, in a fence or between backticks, and a gap in quotation marks: `Your letter says "Dear [Name]"`;
- "please attach a photo", "the photo that you attached", "the label was attached to my last email";
- what stands below the letter, because somebody has sent that before.

## What the agent has read nowhere

"Call us at 0800 123 4567. The form is at https://lamps.example/returns." The sentence is finished, and both look right. But nobody has told the agent this number, and the page does not exist. Whoever calls reaches somebody else, and whoever pays to a wrong account loses the money.

What the agent was given is text, so a program can compare. It looks for each telephone number, account (IBAN), email address and link of a letter in:

- the instructions of the agent, its documents, and the descriptions of its tools and their fields;
- the input of the case, or what the person has written in the conversation;
- everything that its tools, its helpers and the people who were asked have answered.

"+49 800 1234567", "0800 / 123 45-67" and "(0800) 123 4567" are one number. A link is right when it stands there, with or without `https://` and `www.`, and when it is made as the text says: `https://lamps.example/orders/<number>`, `.../orders/{id}`, or an address that ends in `/` or `=`. So when an agent may write a number or a link, put it into its instructions or into its documents. Where the address of a page is made by a rule, give it the rule.

What a helper has made up is no better because the helper has said it. A field that holds only a number, such as `phone`, is no letter and is not looked at. To which address the letter itself goes, is [looked at too](who-gets-it.md#an-address-that-the-agent-has-read-nowhere). When the agent has seen pictures of pages, or a file that no program could read, nothing is said: what stands in them no program can compare.

**In the answer to a person in a conversation** it is looked at too. The agent is told once, and writes the answer anew. Nobody reads the made-up number while it is written: the text waits in front of it. What the agent says again all the same, the person reads, and no other person is asked. A link to a site that stands nowhere is left alone here, because it can be one that everybody knows.

## How somebody is addressed

"Sehr geehrter Herr Kim", and Kim is a woman. Nobody has told the agent. A model writes what a first name sounds like to it, or simply "Mr". Andrea is a man in Italy and a woman in Germany, and "K. Weber" says nothing at all. Whoever gets the letter reads in its first line that nobody has looked.

So the program looks at each "Mr", "Ms", "Herr", "Frau", "Madame", "Señor" and the like with a name, at "Dear Sir," and "Madame,", and at greetings whose ending says it: "Lieber Andrea", "Chère Andrea", "Estimado Kim". It holds them against what the agent was given:

- **a field of a system** beside the name, such as `salutation`, `gender`, `Anrede`, `civilité` or `title`, with `Ms`, `female`, `w` and the like. In a list, the one in the record of somebody else does not count;
- **how somebody else addresses the person** in an email, a note or an older letter: "We spoke with Mrs Weber". In which language does not matter;
- **what stands beside the name**: "Kim Weber (she/her)", "Kim Weber rang. She wants her lamp.", "my wife Anna Weber".

| What stands there | What happens |
| --- | --- |
| It says the same | The letter goes out |
| **Nothing says anything** | The agent hears it once, with the way to write it without: "Dear Kim Weber", "Guten Tag Kim Weber". When it writes the same again, the letter goes out. No person is asked because of a guess alone, and whoever is asked for another reason reads that it is one |
| **Something says the other**, such as `gender: female` | The agent hears that, with these words. When it insists, a person is asked |

**A first name alone is never enough**, whoever has it. A list of names would greet people with the usual names of one country with "Mr" and "Ms", and everybody else without. So all are treated in the same way.

Each guess costs one more answer of the model. Two things save it:

- Give the agent the field of your system in which the form of address stands, where there is one.
- Where there is none, write into the instructions how you greet: `Greet with the whole name, without Mr or Ms: "Dear Kim Weber".`

Nothing is said about "Dear Sir or Madam", "Sehr geehrte Damen und Herren", "Mr/Ms Weber", "Mx Weber", and greetings such as "Liebe Kundin" and "Liebes Team". Whether "Mrs" or "Ms" is right, and whether somebody has a title such as "Dr.", nobody looks at.

**In an answer to a person in a conversation** it is the same, and the person reads nothing of the greeting until it is clear.

## What happens then

1. **The agent hears it first.** Nothing is done, and it reads which place is open and what it can do: fill it in with what the case says, look it up, or write the text so that it does not need it. It is told never to make it up. That costs nobody anything. In the record it is the refusal `not_finished`. All letters of one answer are told at once, and for one action in one step that happens three times at most.
2. **What it sends again all the same, a person reads**, except a [form of address that it has only guessed](#how-somebody-is-addressed). The request says at the top what is open. The role is the one that the action names for its approval, or the owner of the action where it asks nobody.
3. **The person changes the text, says no, or says yes.** With "Change the text" they write what belongs there, and the agent sends that. A letter that is right as it stands goes out with the yes.

**A step of the workflow** writes no text anew. So when an agent writes a letter and a step behind it sends it, the agent hears of a gap in its answer once, and may write the answer again. When the gap is still there, or the number that stands nowhere, a person is asked before the step sends it. Where the limits of the step or a budget leave no room for another answer, the first one counts, and the step does not fail because of it. Of an attachment nothing is said to the agent here, because nobody knows yet what goes along with the letter.

**When a person is asked anyway**, because the package wants it, the request says it too, and it is never among those that people can [decide together](approvals.md#what-a-person-can-say). On a card in Slack, Teams or an email it stands as well. Somebody [outside of the company](approvals.md#somebody-outside-the-company) is not asked about a letter with a gap: it goes to the role first.

In an answer in a conversation, gaps and words of the model are left alone. Whoever asks an agent for a draft wants to read "Here is the email:", and a template with gaps is a right answer there.

## When gaps are right

Some systems fill the gaps in themselves, such as a mail campaign with `{{first_name}}`. Say it where the action is described, and its gaps are left alone. One of these is enough:

- the title or the description of the **field** speaks of a template, a placeholder, a merge field or variables, or shows one: `description: The text, with {{first_name}} where the name goes.`
- the title of the **action** says that it makes a template or a mail campaign: `title: Save a template`.

An action that sends a letter *from* a template is looked at all the same: the template has the gaps, and the action gives the words for them.

The same place decides about attachments. Where the title or the description says that the system sends a document, such as "Send an invoice", the system can attach it itself, and nobody is asked. An action with a field for files is asked about when this field is empty. And where a file has gone out in the same case with an action of its own, such as one that puts a file to a draft, nothing is said.

Fields for queries, code, addresses and choices are not looked at, and neither is a text that is JSON.

## For developers

- `salutationsIn(text)` finds how somebody is addressed, and `new Given(texts).people.holds(form, names)` says whether something says so, or the other. Its words stand in `salutations.ts`.
- `contactsIn(text)` finds the telephone numbers, accounts, addresses and links. `new Given(texts).holds(contact)` says whether one stands in what the agent was given. What it insists on goes to the gateway as `nowhere` of the request, because only the step of the agent knows what it has read.
- `textsOfInput(action, schema, input)` of `@nexgile/agent-spec/unfinished` says which fields are texts, whether a file goes along, and whether the gaps are meant. `unfinishedIn(texts, around)` finds what is open.
- The agent hears it in `packages/agent-runtime/src/agent-step/unfinished-text.ts`. The gateway asks a person with `UnfinishedTexts` in `packages/agent-runtime/src/gateway/unfinished.ts`, and keeps what it found as `unfinished` of the request. `askedBy` is `letter-check` when this is the only reason.
- A new word for a gap, or another language, belongs into the lists in `packages/agent-spec/src/unfinished`, with one example that is found and one honest letter that is not.
