# Expert: make an agent out of a procedure

You know how the work is done. You write no code. At the end of this page, a tested version of your agent waits for a second person. For a first agent, take a small piece of work that comes often and has a written procedure, such as refunds.

**You need:** the role **Editor**, **Admin** or **Owner** in your organisation, and the procedure as a file with text in it: PDF, Word, HTML or plain text. A scan is a picture, and a file with a password cannot be opened.

## 1. Give Studio the procedure

1. Open **Studio** and press **Begin with a procedure**.
2. Drop the file on the page, or press **Choose a file**.
3. Write what you want in one or two sentences, such as: "Make an agent that reads the letters of customers and pays refunds after this procedure."
4. Press **Draft the agent**. Studio makes the project and hands both to its assistant.

You would rather begin with an empty project? Press **New project**, give it the name of the work, and then **Describe it to the assistant**. **Attach a procedure** is beside the field there.

The assistant reads the procedure and then asks what it does not say, such as "How much may be paid back in a day?" Choose an answer for each question. If you do not know one, ask the person who does before you go on: your answer becomes a rule.

Then a draft lies beside the conversation, as a picture and in words. Read it. **Take it into the project** when it is what you meant. When only some of it is, choose those files, and the button says **Take 2 of 8 files**. Or write what is wrong. Nothing is in your project before you take it.

### Or begin with a project that works

Press **App store** on Studio's first page. It has whole projects for customer service, sales, people, finance, IT, operations and law, and what others in your organisation have put in. Look at the flow, the rules and the tests of one, then press **Use it**. It is your own copy: change the limits, the texts and the names, and go on with step 2.

Is this your first project? A card offers to go this way with you, in six short steps: **Show me**. You find it again under **Help**. More: [Short tours](../tours.md).

Is your project one that others could begin with? Open it and choose **Project**, **Put into the app store**. An owner or admin looks at it before the others see it. More: [The app store](../app-store.md).

## 2. Read and approve the business map

Open the step **Rules** and press **Begin with the first one**. Each entry stands beside the sentence of the procedure that it comes from. Compare the two and choose **Approve**, **Change** or **Reject**.

- An agent may only act on what is approved.
- What cannot be taken back, such as a refund, needs two people. After your yes, the entry says who else has to agree.
- When you change an entry later, its approval is gone, also when somebody else gave it. Everybody reads it again.

More: [The review of the business map](../map-review.md).

## 3. Look at the picture and set the limits

**Procedure** shows the steps from top to bottom. Choose a step to read what it does. A step that does something answers four questions: what it does, how much it may do, when a person has to agree, and what happens when it fails. Press the answer to change it.

Set the limit so that the worst day is one that you can explain. It counts for all cases together, whoever wrote the letters. Saving goes by itself. After that, approve the entry again (step 2).

A question to a colleague has its place on the picture too: press **Note** below it, press the step, write `@` and the person's name. They get a message with a link to it ([notes](../notes.md), where your organisation has switched them on).

More: [The canvas](../canvas.md).

### Give your agents something to read

Do customers ask what stands in a manual, a price list or a policy? Open **Documents** and drop the files there. Look at what was read, and press the button that adds them to the project. Turn on the agents that may search there, and approve the search in the business map. With **Try a question** you see at once which parts an agent would get. Give a new version of a file under the same name, and it takes the place of the old one.

Does an answer go over several documents, such as "Which sites are touched when this supplier stops?" Open **Documents** and go on to **Facts out of the documents**. The assistant drafts what a document says, one fact at a time, and you approve each one beside its words. Studio also asks you when two documents cannot both be right and when two names could be the same thing. More: [Facts out of documents](../knowledge.md#facts-out-of-documents).

Does an agent need to know something from an earlier case, such as what a customer calls "the usual one"? Give it a memory. You say what it keeps, about whom and for how long, and a memory never allows anything. More: [What agents remember](../memory.md).

A document explains, it never decides: what an agent may do stands in the business map. More: [Documents of a package](../knowledge.md#documents-of-a-package).

## 4. Try it

**Try it** lets your draft work on a Runtime, with the systems for tests that your administrator has joined to it. Nothing real happens. Fill in a case, press **Start**, and read what each step got and gave. When the agent asks for a person, you are that person: **Yes, do it in the test system**.

Try the ordinary case first, then the ones that worry you: a letter without a number, an amount just above the limit, a customer who is angry.

There is no Runtime to try on? Then the page may offer one of ours, with made-up business systems. What you type there goes to us and to the model, so type nothing about real people. Otherwise the page says what is missing, and whom to ask. More: [Try a draft](../try-a-draft.md).

## 5. Make tests from cases that people decided

Open **Tests** and press **New set**. Say what it tests, then choose a file with old cases: one line for each, with what was known and what was decided (CSV). Say which column is which, press **Show the cases**, and then keep them.

When your rule says something else than people did then, Studio asks who was right. That is the most useful part: either the rule is wrong, or somebody made an exception that nobody wrote down.

More: [Test sets](../test-sets.md), [Tests out of past cases](../make-tests.md).

## 6. Ask for the release

Open the step **Release**. The page lists what is still missing, each with a link: errors, entries that nobody approved, the report of the tests.

Press **Run the tests**. A Runtime of your company runs each case three times, and the report comes back to this page. You can leave it meanwhile. A case has failed? Its line says what was expected and what happened. Press **Propose a fix**, and the assistant looks for the cause and proposes a change. Or change the project yourself, or the case when it was wrong. Then run them again: nothing is proved before that.

The page says that no Runtime is set up for it? Then ask the administrator, who finds what to do in [Connect it with Studio](../connect-studio.md#the-tests-of-a-draft). Until then an engineer can run them with the command `nexgile-agents test`, and you press **Add a report** and choose the file.

Write one or two sentences for the person who decides, and press **Ask for the release**. Send them the address of the page. Now it is their turn: [Approve and sign a release](reviewer.md).

## When the procedure changes

The Runtime looks at its sources once a day. When a sentence is not there any more, what rests on it is not used. A case that needs it goes the way that you have chosen for a failure, best to a person who does it by hand. The owner of the entry finds it in the Console under **Changed sources**.

1. Is the entry still right, because only other words are used? The owner says **It is still right**, and the agent goes on.
2. Otherwise go back to your project, attach the new procedure and write what has changed. The assistant proposes only the difference.
3. Read it, take it, approve the changed entries, run the tests and ask for the next release. A release needs a number that is not taken, such as 1.1.0 after 1.0.0. It stands in `agent-package.yaml`: ask the assistant for it, or write it there under **Code**.

Cases that are open stay with the version with which they began.
