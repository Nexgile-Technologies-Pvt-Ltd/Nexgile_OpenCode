# Auditor: read the record

You want to know afterwards who decided what, on which ground, and whether the record is still the one that was written. You see everything and change nothing.

**You need:** the role **Auditor** in the area of the Console. It shows you the values of the cases too, so your company gives it to few people.

## One case

1. Open **Runs**. The search takes the beginning of a case, such as the number of a letter, a receipt, or the number of a run.
2. **What happened** tells the case in sentences. Code makes them from the record, never a model. Beside each stands the data as it was at that moment, the rule with its version, and the person.
3. Look at the approval: who said yes, when, in which role, which rule asked for it, and the text that they saw, word for word.
4. **Everything** shows each event as it stands in the record, with what the model got and what it answered.

## Is it still the one that was written?

Press **Check the record** on the page of the run. It reads each event again, computes its digest anew, and compares it with the list that the Runtime signs every hour. It says so when an event was changed, is missing, or was added, and when an action rests on a yes that nobody gave.

It checks one run. Let the administrator check a whole area with one command on the server, and take a public key once so that you can check the copies yourself: [Check the record](../record.md#check-it).

Two things it cannot find: what somebody with every right in the database changed within the last hour, before the next list was signed, and whether the person at the keyboard was the one whose account it was.

## Take it with you

| | |
| --- | --- |
| **For paper or PDF** | One page with everything about the case and the result of the check, to print or to save |
| **Save as a file for programs (JSON)** | The whole record, with the check |
| **Decision record** | For a case that decided about a person: a document for that person, in English or in German, with the reasons and without what is not their business. Only a workflow that says that it decides about people has it |

For all cases of a month, let the administrator write [one file on the server](../record.md#export-it): it has the runs that began on the days you name, what happened in the area, and the signed lists that prove that nothing is missing.

A record holds names. The file is outside of the Runtime then, and yours to protect.

## A sample out of many cases

You do not read every case of a year. Draw some of them by lot, in an area with the part `runs`:

1. Open **Runs** and choose what you want to draw from: the first and the last day of the year, the agent, and what else matters, such as the yes of a person in its record. Above the table stands how many were found.
2. Choose **Save as**, **Some of them, drawn by lot for an audit …**. Type how many you need, and a word of your own. Press **Draw**.
3. The page shows what was drawn. Press **Check all records**, open each run, or print all of them with **For paper or PDF**. **Save all records (ZIP)** gives you everything for your own files, with the result of each check.

Nobody can choose which cases come: the word decides it, and everybody who has it can [work it out again](../console.md#a-sample-by-lot) without the Runtime. The record of the area has each draw with its word, so you also see when somebody has drawn before you, or several times. What was drawn stands there for 30 days. Afterwards the same filter and the same word draw the same ones.

## Who may do what

- **People and keys** shows who has which role, and which programs have a key.
- **Agents** says for each agent what it may do, in sentences made from its package: which limit, who has to say yes, who answers for it, and until when.
- **Releases** says who released each version (in Studio the second person, who approved it), and who activated it, and why. Open one to see what it changed against the version before.
- What people did in **Studio**, such as an approval of the map or a release, stands in the [audit log](../../cloud/audit-log.md) of your organisation.

## Questions that often come

| Question | Answer |
| --- | --- |
| Who decided this, the model? | No. The page names the rule or the person. A model reads and proposes. An amount and a permission come from a rule, a limit or a person |
| Why was nobody asked? | Because no rule asked for it. The rule stands at the decision with its version. Too few people are asked? Tell the [expert](expert.md): that is a new version |
| What did the agent know? | The data with its time. When it was read again before the action, both stand there |
| How long is this kept? | For ever, unless the settings of the area say a number of days. A shorter time holds a week after it was set, and the record of the area says when it was changed ([How long it stays](../record.md#how-long-it-stays)) |
| A customer asks what is stored about them, or wants it deleted | Whoever may use the server finds the cases by a name, an address or a number, copies them and deletes their personal data, each with a command. What was done and which employee decided stays: [how](../record.md#when-a-person-asks-for-their-data) |
