# Your first week

Your organisation is new and has no agent. At the end of this page, one agent answers customers on your website, who have no account with you, and another one works beside your desk. You write no file, and you type no command. By hand and without hurry, the whole way takes about an hour. Take a week for it: the reading and the deciding are what matters.

The pictures show a made-up shop for lamps. Its customers ask where their order is and how to change a bulb. Take what your own customers ask most often.

## Before you begin

Your IT service needs a day or two for what stands here, so ask for it first. After that you need nobody but the people of your team.

| You need | Who has it |
| --- | --- |
| Two people in your organisation of Studio, both with the role **Admin** or **Owner**. One builds, and the other one approves. Nobody approves their own work | An owner of the organisation invites them |
| Five new parts of Studio, which an organisation does not have by itself: **Talk with an agent**, **Knowledge bases**, **Connect systems**, **Library** and **Files in and out** | One of the two turns them on in Studio, under **Settings**, **New parts of Studio**. A part without a switch has **Ask for it**: Nexgile opens it for you |
| A Runtime with two areas: one for real work, and one for tests | Your IT service [installs it](../install.md), marks the second area with `forTests: true`, lets Studio [run the tests of a draft](../connect-studio.md#the-tests-of-a-draft) there, and turns on the page **Studio** (`studio.onPages: true`). [Nexgile runs one](../hosted-runtime.md) for you, if you want |
| Both people as **Administrator** of both areas, and at least one of them as **Operator** too: administrators connect and trust, and an operator installs a release and activates it | Both sign in to the Console once. Then the first administrator, whom your IT service has named, gives them the roles on the page **People and keys** |
| In the area for real work, the parts for this week: **Changing settings**, **Connections**, **Chat**, **Files**, **Knowledge bases** and **Public agents**. In the area for tests the same, but for the last one | An administrator turns them on, on the page **New parts** of the Console, each with a reason ([what they are](../new-parts.md)) |
| For the area for tests, a second account in each system that the agents reach: a test shop, a workbook and a document that nobody needs. The tests of Day 3 work with them | Whoever looks after the system. An administrator connects them in the area for tests, each with the tick **Tests of packages and drafts may use it too** ([why](../tests.md#business-systems-for-tests)) |
| The Runtime as a program that Microsoft 365 and Google know. They give it a number and a secret, and you give them the address to come back to | An administrator of [Microsoft 365](../microsoft-365.md#each-person-signs-in) and of [Google](../google-workspace.md#each-person-signs-in) does this once |
| The addresses and keys of your own systems, such as the one where orders stand. A system inside of your network has to be [named in the settings of the Runtime](../connections.md#what-a-page-may-not-do) | Whoever looks after them, and your IT service |
| One person of the desk who will answer customers, with a role of the desk in the area | The person signs in to the Console once. Then an administrator gives the role on the page **People and keys** |

## Day 1: say what customers ask

1. Open **Studio** and press **Begin with a procedure**. A document is good. Without one, a few sentences do: "Customers ask on our website where their order is and how to change a bulb. Build an agent that answers them, and hands over to a person when they want one."
2. Press **Draft the agent**. The assistant asks what it does not know. Your answers become rules, so ask somebody when you are not sure.
3. Read the draft, and press **Take it into the project**. Then press **Look at the picture**. The project has your first words as its name: under **Project**, **Name and description** you give it a better one.

![The picture of the project in Studio: what happens when a customer wants a person. Somebody of the desk is asked, then it is done. The button "All parts" is above it](pictures/week-1-picture.webp)

The picture shows what happens when a customer wants a person. The agent that answers them before that stands under **All parts**, with everything else that the project has.

**Is it right?** Yes, when nothing stands above the picture that has to be repaired. That some entries wait for the approval of their owners is right today: you approve them on Day 3.

## Day 2: take what others have made ready

Much of what your desk needs is there already.

1. **A system.** Press **All parts**, then **Ready connections**. Find what your agent has to do in words, such as "read an Excel file". Choose the action, and under **Whose account** say in whose name it is done. Then press **Add to the project**. The other fields can stay as they are. For a document that people write in, choose **Each person their own**: the agent works in the name of who asks, and sees no more than that person. Our desk needs three actions: **Read rows of a workbook** for the list of what came back, and **Find in a document** and **Insert text** for its minutes. Each opens on a page of its own after that, and there is nothing to do there. Studio then lists in red what has to be repaired, because nobody uses the new actions yet and nothing takes them back. Leave that: the draft of step 3 brings it.
2. **A skill.** Press **Project**, **Skills**, then **Look at the ready skills**. A skill says how a thing is done well, such as a letter to a customer. Open one, read it, and press **Take it**, then **Take it into the project**.
3. **A second agent.** Open **Assistant** and say what your desk needs: "Now our desk needs an agent, too. It finds answers in the help pages and in the handbook, shows what came back as a chart, and writes into our minutes." It uses what you have just taken. When its draft is in the project, nothing stands there in red any more.

![The ready connections in Studio: "Insert text" of Google Docs is chosen, with its connection, whose account it uses and its title](pictures/week-2-ready.webp)

## Day 3: approve, test and release

1. Open the step **Rules** and press **Begin with the first one**. Read each entry and press **Approve**. Some of what writes into a system of yours needs the second person as well. The list says at each entry when it has your approval and waits for that of somebody else: send them the address of the page.
2. Join the Runtime, which you do once. In Studio, open **Runtimes** and press **Connect a Runtime**. In the Console, choose one of your two areas, open the page **Studio** and enter the code that you see. That holds for the whole Runtime. It works once, and for 15 minutes.
3. Make the key of your company, once too: the step **Release** leads to **Signing key**. Then one administrator presses **Ask to trust it** on the page **Studio** of the Console, and the other one compares the two ids and presses **Agree**.
4. Go to the step **Release** and press **Run the tests**. They run in the area for tests of your Runtime, so nothing real happens: what a test says itself, such as the rows of a workbook, is made up, and for everything else the agents work with the systems for tests. A test that could not run names what is missing there.
5. Say what the release is for, and press **Ask for the release**. When only one person can approve it, the button has their name. The second person reads it, presses **Approve** and then **Sign and publish**.

![The request for the release in Studio: what it is for, what is different, and the report of the tests](pictures/week-3-release.webp)

**A test is red?** Its line says what was expected and what came. Say it to the assistant in these words, and take the next draft.

More: [approve and sign a release](reviewer.md).

## Day 4: connect your systems

Now you are in the Console, as an administrator.

1. In the area for real work, open **Releases** and press **Install** beside your release, under **New in Studio**. Whoever has the role **Operator** sees this button. Then press **See what is different, and activate it**.
2. The page says what the area still lacks: each connection and each knowledge base, by its name. **Press the name.** The form that opens asks only for what this release needs, and at the end it leads you back here.

![The page of the release in the Console. It says that three connections and three knowledge bases are missing, and each name leads to its form](pictures/week-4-missing.webp)

3. **Connections.** For a system of your own, fill in the address, choose how it signs in, such as **Key in a header**, and press **Connect it**. Whoever gave you the key knows which way it is. For Microsoft 365 and Google Docs you enter the number and the secret that your administrator got there. Then you connect the account with which the agents read in Microsoft 365: take one that belongs to this work, and not your own. In Google each person of the desk connects their own later, so nobody signs in today. The page there names the rights: they are the ones that this release needs, and no others. What the release needs is ticked already, and everything else of that system stands folded away below it. When your company lets only an administrator agree, the page says so and tells you what to send them.
4. **Knowledge bases.** Say who answers for what stands in it. That can be a role that nobody has yet. Then press **Add a source** for a website, or press **Add files**. For SharePoint or Confluence the form first asks for an account that may read there: press **Connect an account**, and come back. Above the base stands the way back to the release. In a system where not everybody may read everything, let the rights stay as they are there: an agent then finds for a person only what this person may open.
5. Go back to the release. When nothing is missing any more, press **Activate …** and write why. The page then says in red that calls to your systems are refused. That is right until the next step.
6. Open **People and keys** and press **Give access** for each agent: who answers for it, until when, and which systems it uses.

![A knowledge base in the Console after its first reading: its documents, each with its version and where it comes from](pictures/week-4-base.webp)

**Somebody finds less than others?** The page of the release says so and names the knowledge base. That is right when this person shall not read it.

## Day 5: open the agent for your customers

1. Open **Public agents** and press **Open an agent …**. Enter the address of your website, look at the limits for a day, and write why.
2. Under **On your website**, press **Copy** and send the line to whoever looks after the website. They put it into the pages that should have the window.
3. Open your website on your phone and ask what a customer asks. Try an order of your own: before the agent says one word about it, a code goes to the address that stands in the order.

![The window on the website of the made-up shop, on a phone and in German: the customer has entered the code out of the email and reads when the parcel comes](pictures/week-5-visitor.webp)

**The window does not come?** The page of the agent says which websites asked for it today and were refused. If one of them is yours, press **Change …** and add it.

Something is wrong, and it has to stop now? Press **Close now** there. The window then says how people reach you in another way.

## Every day after that: your desk

A customer wants a person. This is what your colleague at the desk does. They need no guide for it, but you may want to show them once.

1. Beside **My cases** stands how many wait. They open the case and read what the customer has asked before, so nobody has to say anything twice.

![The case at the desk: how to reach the customer, their message, and the talk with the agent before it](pictures/week-6-case.webp)

2. They answer the customer, and say in the case that they did.
3. Under **Chat** they ask your second agent: "Make me a chart of the lamps that came back, by month." The chart stands beside the chat. "Make the reading lamps blue" changes the colour and no number. "Give it to me as an Excel file" gives the file.

![The chat of the desk: on the left the talk, on the right the chart with the lamps that came back by month, and the table with its numbers](pictures/week-6-chart.webp)

4. "Write into the minutes that Nora gets a new lamp." The agent shows the exact words and where they go, and nothing is written before **Yes, do it**. The first time, they press **Connect your account** and agree with Google, once.

![The question before the agent writes: the document, the words, and the two buttons for yes and no](pictures/week-6-yes.webp)

## What to look at next week

| Where | What it tells you |
| --- | --- |
| **Public agents**, then your agent: **Questions without an answer** | What customers ask and your documents do not say. Write it into the document, and the next one gets an answer |
| **Problems** | What does not work, and who has to do something about it ([every morning](operator.md#every-morning)) |
| **Cost** | What the models cost, by day and agent |
| **Quality** | How good the answers are, once you have said [what a good one is](../judges.md) |

You want to change something? Say it to the assistant, take the draft, and let it be tested and approved again. Customers keep the agent that they have until the new release is active, and one press on **Step back to …** brings the old one back.
