# Check a connection with a real account

A [ready connection](ready-connections.md) is built from the documents of the vendor and tried against a made-up copy of the system. Only a real account shows whether both are right. There are two ways to find out, in a few minutes, without anybody writing code:

- **The command** `bun run connection:prove`, for whoever builds the connections. Most of this page is about it.
- **The button "Check everything"** in the Console, for an administrator who wants to know whether a connection of their area works. See [From the page of a connection](#from-the-page-of-a-connection).

```sh
bun run connection:prove                    # the systems that can be checked, and how each signs in
bun run connection:prove todoist            # the whole round
bun run connection:prove todoist --reads-only
bun run connection:prove telegram-bot       # a bot in Telegram, Slack or Microsoft Teams
```

The command signs in, says whose account it is, tries each action that reads, each action that changes something, each [start](starts.md) and each choice of the catalogue, and takes everything that it made away again. At the end stands a report without anything of the account, which can go into an issue.

With `--reads-only` it makes nothing. It looks at what the account has: a list gives it the tasks, it reads one of them, then its comments. What the account does not have, such as a file, it cannot try, and the report says so.

## Before you begin

- **Take an account that is there for tests.** Most vendors give one for nothing: a sandbox, a developer edition, a free workspace. The check makes things, changes them and deletes them.
- **It changes only what it has made itself.** Each thing is called "Nexgile check" and a number, such as `Nexgile check 480213 a task`. A change of something that has neither this name nor a number from this check is refused inside the program, before a request goes out.
- **It begins only when you type the name of the account** that it has signed in to. Any other word ends it, and nothing was changed.

## What it asks

| Question | What it is for |
| --- | --- |
| How it signs in, when there are several ways | `--with key`, `browser`, `program`, `certificate` or `service-account` answers it before |
| The settings of the connection, such as the subdomain | The same fields as in the [settings of an area](connections.md) |
| The key or the secret | It is not shown while you type or paste it. It stays in the memory of the program: no file, no log, no report and no list of programs has it, and it is not taken as an argument, because the history of the shell would keep it |
| Where it may work, such as a channel, a project or a repository | Only for systems where a place cannot be made by an action. Enter alone leaves out what needs the place, and the report says so |
| Whether it may make what nobody can take away | A few things stay for good, such as a chat of several people in Teams or a booking link in Calendly. With "no" they are not made |
| To do something over there yourself | Book a date, order in the test shop, write as a customer. The check says what to write, waits up to ten minutes, and goes on without it when you answer "n" |

**Sign-in in the browser.** Enter `http://localhost:4177/signed-in` as a redirect address of your program at the vendor. The command shows the address of the page, and goes on by itself after you have agreed. A vendor that takes only `https` addresses, or a browser on another computer: name one with `--redirect https://…`, and paste the address of the page that does not open into the terminal.

**SharePoint takes a sign-in of its own.** For `microsoft-365`, say the name of your company in the addresses of SharePoint. In the browser you agree once, and the check gets a second access for SharePoint by itself. A program needs `--with certificate`: with a secret, SharePoint refuses it, and the report says for each of these actions that it needs another way to sign in. The site that you name has to [say yes](microsoft-sharepoint.md#what-a-site-has-to-allow) with the role `fullcontrol`, so take one that is there for tests.

**Behind a proxy.** The variables `HTTPS_PROXY` and `NO_PROXY` hold. When the proxy opens TLS with a certificate of the company, name its file: `--certificate company-ca.pem`.

## A bot in Slack, Microsoft Teams or Telegram

`slack-bot`, `teams-bot` and `telegram-bot` check the [channel](channels.md) through which people talk with an agent. No agent and no Runtime takes part: the command is the bot for a few minutes, and you are the person who writes to it. Have the chat program open beside the terminal.

| Step | What you do |
| --- | --- |
| The bot is set up | The command says where to make one, with an address or a file that has everything filled in. Make it in a workspace or a tenant that is there for tests, and **never take a bot with which people talk** |
| A message in, the answer out | Write one line to the bot. It answers, its answer grows, and you say whether you see it |
| An approval | Press "Approve" |
| A file, both ways | Send the file that the command names, and open the one that comes back |
| A channel, a command and the page of the bot | Only where the chat program has them |
| A message changed and deleted | Change your first message, and at the end delete it |

- **It goes on by itself** as soon as the chat program has told the bot. Press Enter to leave a step out. When you have done it and nothing comes, the command asks once, waits half a minute more, and writes that the chat program did not say it.
- **What others write to the bot meanwhile** gets no answer and stands in no report.
- **Everything that the bot has written goes away again.** Your own messages stay in Slack and in Teams, because a bot cannot delete them there: the command names them, and asks whether you have.

**Where the messages come in.** Slack and Telegram need nothing: the command opens a line to Slack, and asks Telegram for news. Teams brings its messages only to an `https` address. Let a tunnel lead from such an address to port 4178 of this machine (`--port` names another one), and say the address with `--address https://…`. The command asks the address for a word of its own before it begins, so you know at once when the tunnel leads elsewhere. With `--address`, Slack and Telegram bring their messages there too, as in a Runtime that is reached from outside.

**Telegram** knows one address for each bot. When the bot has another one already, somebody uses it: the check does not begin, and the address stays. At the end, the check takes its own address away.

The differences from our copy, the report and the exit code are those of the systems. The tests for the differences lie in `scripts/connection-prove/__tests__/found/`.

## What comes out

Each line of the screen is one action, start or choice:

| Sign | Word | Meaning |
| --- | --- | --- |
| `✓` | works | The system did it, and answered as our copy does |
| `–` | refused, and right so | The account may not do it, or the plan of the account does not have it |
| `≠` | differs from our copy | It answered, and something in the answer is not as we expect: a field that is missing, another type, a new word, another status, or it shows up later than the description says |
| `·` | not tried | With the reason: nothing there to try it with, nobody allowed it, or a step before it did not work |

- **The report** lies in `infra/.data/connection-prove/<system>-<day>.md`. It has the names of our actions and of the vendor's fields, and no value of the account: no name, no address, no text, no token, also when the service says one in an error. What a system says in its own words stands only on the screen.
- **A test for each difference** lies in `packages/agent-connectors/src/proof/__tests__/found/`. It is red until our copy answers the same. Repair the copy in `infra/dev/fake-apps/`, write its record again with `bun run connection:copies`, and repair the description where it is wrong. The test then keeps it so.
- **`tried_with: real_account`** goes into `app.yaml` when nothing differs and the round was whole, with the day and the version of the interface:

  ```yaml
  tried_with: real_account
  tried: { on: 2027-01-04, version: "v1", without: [invite-person] }
  ```

  `without` names what was not seen to work, and a second check with another way to sign in shortens the list. Run `bun run catalogue` in `packages/agent-connectors` and commit both. Then the catalogue, the page of the system in the Console, Studio and the table in [Ready connections](ready-connections.md#the-systems) say it.

The exit code is 0 when everything is as it should be, 1 when something differs or was left over there, 2 when the check did not begin, and 130 when somebody stopped it.

## When it ends early

- **Ctrl+C** ends the check after the request that is on its way, and takes away what it has made. Pressed once more, it ends at once and names what is still there, with its address.
- **After a crash or `kill -9`** nothing is lost: before each request that makes something, the command writes into a journal in `infra/.data/connection-prove/journal/` what it is about to make. The next check with the same account takes it away first. So does `bun run connection:prove <system> --clean-up`, and nothing else.
- **What cannot be taken away** stands at the end of the report, by name on the screen, and stays in the journal, so the next check tries it once more.
- **The system is away or takes no more calls:** the check waits up to ten minutes and goes on. When it does not come back, the check ends by itself.
- Two checks can run at the same time, also with the same account. Each one takes away only its own things.

## From the page of a connection

An administrator of the area opens the ready connection in the Console and presses **Check everything**. The Runtime does the same round with the account that the connection has, and the page shows each action as it comes. It needs no terminal and no new secret.

- **It only reads**, unless somebody allows more. It changes nothing over there, so it can be done with a connection for real work.
- **"Also make, change and delete things"** can be allowed only in an area that is there for tests (`forTests: true`) and with a connection that is there for tests (`test: true`). Whoever allows it types the name of the account. What nobody can take away again needs a tick of its own.
- **What the settings do not allow stays forbidden.** An action that the connection may not use, a channel that is not in its list, a limit of calls: the check hears the same no as an agent, and writes "refused, and right so". There is one exception: what the check itself has made, it may take away, also when the settings let nobody delete.
- **It goes on without the page.** Close it, and come back later. For each connection there is one check at a time: whoever else opens the page sees the same one, and may stop it.
- **The day stands on the page.** When a check came to its end, the page and the list of connections say "Tried with this account on 4 January 2027". It goes away as soon as the settings, the secret or the account are others.
- **"Save the report" and "Test that shows the difference"** give the two files of the command. No secret and no text of people is in them.

| What happens meanwhile | What the check does |
| --- | --- |
| Somebody presses **Stop** on the page | It ends after the request that is on its way, and takes away what it has made |
| An operator [stops](stops.md) the area or the connection | Nothing goes out any more. What it has made is taken away when the stop is lifted |
| The settings change, or whoever began it loses the role | It ends. What it has made is still taken away, with the settings of now |
| The program ends, also with `kill -9` | Another one goes on within half a minute: it takes away what is there, and begins anew. What is about to be made stands in the database before the request goes out |
| The database comes from a [backup](restore.md) | It waits until the area is open, then takes away what the copy of the database knows |
| The system is away, or takes no more calls | It waits up to ten minutes and goes on. When the system does not come back, the check ends, and says so |
| The sign-in ends | It ends at once. What it has made stands on the page until **Try again** can take it away |
| It cannot take something away | The page names it with its address over there. **Try again** tries only that |
| The connection is to be removed | That waits until the check is over |

The record of the area says who began and who stopped one, and how it ended: `connection.check_started`, `connection.check_stopped` and `connection.checked`, with the numbers of what works, was refused, differs and was not tried. The names of what is left and of the account are encrypted in the database like a secret, and the log has neither.

Programs use the same routes, below `/api/v1/areas/<area>/connections/<connection>/check`, in the name of an administrator. An access key cannot.

## Try it without an account

Every system has a made-up copy, so the command can be tried without a vendor:

```sh
bun infra/dev/fake-apps.ts                                             # the copies, on port 4154
bun run connection:prove todoist --made-up http://127.0.0.1:4154       # the page of the copies has the keys
```

For a bot, that page is also the chat program: write there as one of its people.

## For developers

| Place | What lies there |
| --- | --- |
| `packages/agent-connectors/src/proof/rounds/<system>.ts` | The round of a system: which action comes when, with what, what has to be in the answer, and how each thing is taken away |
| `packages/agent-connectors/src/proof/check.ts` | What drives a round: the order, waiting, the journal, taking away, and holding each answer against the copy |
| `packages/agent-connectors/src/proof/around.ts` | With what a check that only reads asks: what one action shows is what another one needs |
| `packages/agent-runtime/src/connection-checks/` | The check from the page: `checks.ts` is what an administrator does with it, `checker.ts` works on it in the background. Its calls go through the gateway (`gateway/of-check.ts`), like those of an agent |
| `packages/agent-connectors/src/proof/copies/<system>.json` | What our copy answers to each request: the fields and their types, without values. `bun run connection:copies` writes them |
| `scripts/connection-prove/` | The command: the terminal, the ways to sign in, the journal on this disk |
| `scripts/connection-prove/chat/` | The check of a bot: `bots.ts` has what differs between the chat programs, `chat-check.ts` drives the steps, and `copies/` holds what our copies answer and send |
| `scripts/connection-prove/__tests__/` | Every round against its copy, the real program at a terminal, and a check that ends at any request |

**A new system needs a round.** A test is red while an action, a start or a choice of the catalogue is in no round.

1. Write `rounds/<system>.ts` and add it to `rounds/index.ts`. `make` is for what stands by itself, and `back` says how it goes away. What nobody can take away stands in `lasts`. `change` is for something that the round has made. What a person makes at the word of the check has a line in `finds`, so that it is found again after a sudden end. `there` helps a check that only reads, where the names of the fields do not say with what to ask.
2. Say in `infra/dev/connection-copies/accounts.ts` how to sign in to the copy.
3. Run `bun run connection:copies`, and look at the record that it writes.
4. Run `bun test ./scripts/connection-prove`. After a change of a round, run once with every request: `MOST=1000 bun test ./scripts/connection-prove/__tests__/stopped.test.ts -t "^todoist"`.
