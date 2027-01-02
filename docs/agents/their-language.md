# The language of whoever reads it

Anna writes in Polish: "Dzień dobry, kiedy przyjdzie moja lampa?" The agent reads the order and three pages of a guide in German, and answers in German. The letter is friendly, complete and true, and Anna cannot read it. Or the letter is in German, and in the middle of it stands a word in Chinese: models slip into another language for one word. Nobody at the company sees either, because everybody there reads German, and nobody reads each letter.

So a program looks in which language a text is before a person gets it. No model is asked, so it costs nothing and takes no time. It is always on, and nobody has to switch it on for an area.

## Everybody gets the language in which they write

Write nothing about it into the instructions. The rule is this one:

| Where | Which language is right |
| --- | --- |
| **In a conversation** | The one of the newest message that says enough. "ok" and "INV-2027-0815" say nothing, and then the messages before count |
| **In a mail, a ticket, a message of an action** | The one in which whoever gets it has written: in the mails, tickets and notes that the agent has read in this case. What a colleague of yours wrote there does not count, and neither does what stands quoted below a mail, or what [your mail server](warnings-above-a-letter.md) has written above it. Of a form, what somebody has typed counts, and not the names of its fields. Of a letter that [a colleague has passed on](passed-on.md), the letter counts, and not what stands above it. A field of your system that says it, such as `language: pl-PL`, `locale` or `Sprache`, counts too |
| **In the answer of an agent that a later step sends** | The same, for whoever the step sends it to |

Who a letter goes to and who wrote what, the program sees from the addresses, and where an action answers a mail or a ticket by its number, from the record with this number.

Nothing is said where nobody can tell, and it is narrow on purpose:

- to a **colleague**, and to an address that stands in the package, such as a partner or an office;
- when the customer has written nothing that the agent has read, or only a few words, and no field names their language;
- about a text of fewer than six words, such as a title, and about a field that is no text for a person, such as a query or a choice;
- about a letter **in two languages**, when one of them is right: a part of it is enough;
- about what stands **in quotation marks**: an answer in English may quote a contract in German, word for word;
- when the person has asked for it: "Can you send me that in English?", "Translate it into French, please";
- about Danish and Norwegian, Czech and Slovak, Croatian and Serbian among each other. Whoever reads one of them reads the other, and a short text does not say which one it is.

It knows 56 languages. Those with letters of their own it tells from the letters, such as Greek, Hebrew, Thai, Georgian and Korean, and the others from the small words that everybody uses, such as "and", "und" and "oraz". We made 600 texts of eight sentences each from real sentences in 40 languages. It named 567 rightly, said nothing about the other 33, and named none wrongly. Of a single sentence it says nothing more often.

## What happens then

1. **The agent hears it first.** It reads "`text` is in German. Write it in Polish." and writes it again, every sentence and every number of it. Nothing has gone out. In the record it is the refusal `other_language`.
2. **When it stays with it, a person decides.** The request says at the top in which language the text is and in which one it belongs. The person says yes when whoever gets it can read it. Or they say no and write in which language they want it, such as "Write it in English". They can change the text themselves, too.
3. **Nobody is asked twice.** What a person has said counts for this case and this reader: after "Write it in English", the letter in English goes out without another question. A letter to somebody else is looked at anew.

**In a conversation** no other person is asked. The agent writes its answer once more, and the person in the chat reads nothing of the first one: the words wait until the program can tell, which is mostly after a dozen signs. When the agent gives the same answer again, the person gets it, because the agent can have a reason that no program sees.

**A step of a workflow** writes no text anew. So the agent whose answer a later step sends hears of it once, while it can still write it again. After that, a person is asked before the step sends it. Of a text that your company has written into the step itself nothing is said, because it is your own decision.

## A company that writes in certain languages

Your team reads German and English, so a letter in Polish could not be looked at by anybody. Say it in the file of the agent:

```yaml
languages: { only: [de, en], others: en }
```

- **`only`** are the languages in which it writes, by their short names. Whoever writes in one of them gets the answer in it.
- **`others`** is for whoever writes in another one. Without it, they get the first of `only`.

The agent reads this rule, and the program holds each answer and each letter to it as above. With one language alone, such as `only: [de]`, everybody gets it in this one, and a person is asked about any other.

In TypeScript it is `languages: ['de', 'en']`, or `languages: { only: ['de', 'en'], others: 'en' }`. In Python it is `languages=["de", "en"]`, or `languages=only_in("de", "en", others="en")`. In Studio it is a switch in the form of the agent, "Writes only in the languages of your company".

**"Always answer in German" in the instructions** does less. A model forgets it, most of all when somebody writes in another language. The program reads it: a text in a language that is named so is never called wrong. But nothing sees to it that the agent keeps to it, so the [check of a package](checks.md#the-language-in-which-an-agent-writes) tells you to write `languages` in its place.

## A word in other letters

"Bitte senden Sie uns die 订单号, dann prüfen wir das." Whoever gets this does not know what is wanted. So a word in the letters of another language, in the middle of a sentence, is looked for too. It is fine when:

- the agent has read it: the name of a customer, a product or a street that stands in a system, in a document or in what the person wrote;
- somebody has put it there on purpose: in quotation marks, in brackets, after a colon, or alone in a line or a cell of a table;
- the text is in two languages, or it is in Japanese, Korean or Chinese, where a name in other letters is usual;
- it is a unit or a formula, such as Ω or α.

What follows is the same: the agent writes it again, and a person decides about a letter when it stays. In a German text a whole word in English is not found, because a program cannot tell it from a name or a term of your trade.

## What it does not see

- Whether the language is **good**. A translation that is stiff or wrong in a word is in the right language.
- Which **form of a language** it is: Portuguese of Brazil or of Portugal, Chinese in short or in long signs. "du" and "Sie" [have a check of their own](unfinished-letters.md#du-and-sie).
- A letter **in a file**, such as a Word document that the agent has written. Look at it with a [judge](judges.md), or let a person see it.
- Somebody who writes in a language that is not their own. They wrote in English, so they get English.
- A customer who writes on paper: what a scan says counts only when its text stands in what the agent has read as the words of the customer.

To see it in a [test of the package](tests.md), give a test a mail in another language. A judge with `check: { kind: language, language: pl }` says in which language the answer has to be.

## For developers

- `writtenIn(text)` of `@nexgile/agent-spec/written-in` names the language of a text, or null. `otherLanguageOf(text, wanted)` says whether a text is in none of those that are wanted. `theirsIn(value, around)` finds in the answer of a system what the reader has written, and `languagesFor` joins that with `languages` of the agent. `strayLettersIn(text, given)` finds the words in other letters.
- In a conversation it happens in `packages/agent-runtime/src/agent-step/language.ts`, and for an action in `packages/agent-runtime/src/gateway/their-language.ts`. The gateway keeps what it found as `unfinished` of the request, with the kind `language` or `letters`. `askedBy` is `language-check` when the language is the only reason.
- Another language belongs into the lists of words in `packages/agent-spec/src/written-in/language.ts` and into `WRITTEN_LANGUAGES`, with a text that is found and one that looks like it and is not.
