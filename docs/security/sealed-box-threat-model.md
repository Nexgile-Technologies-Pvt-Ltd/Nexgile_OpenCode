# The sealed box: what can go wrong, what holds it, what is left

This page belongs to the [sealed box](../agents/sealed-box.md), in which programs of agents and of workflows run. The [threat model of the Runtime](agents-threat-model.md) has the rest of the product. Read on 28 December 2026 against `packages/agent-runtime/src/box` and `infra/agent-runtime/box`.

**What is protected:** the machine that the boxes run on, the network of the company, the Runtime with its database and its secrets, other boxes, and the data of the case that a program works with.

**Who attacks:** a program. It may have been written by a model that read an order hidden in a letter, by a person of the company who means harm, or by nobody with a bad intention, with a loop that never ends. We assume that it knows all of this page and the source.

**Where the lines are:**

```
the Runtime  --(HTTP with a key)-->  the box service  --(Docker or cluster)-->  one box for one call
 cases, rules, record                 no database, no cases                      the program and its files
```

The Runtime decides whether a program may run at all, and writes down that it did. The service makes the box and counts. Nothing in the box decides anything.

## What can go wrong and what holds it

| What a program tries | What holds it | Shown by |
| --- | --- | --- |
| Send data of the case out, or call home | The box has no network: in Docker none at all (`NetworkMode: none`), in a cluster the network rule of the chart and no name service. A box in a cluster takes in no program and no file before it has seen from the inside that its network is closed. Sites that a call names go through a pipe to the service, which looks at the name, the port and the address behind the name each time. Names that are not on the list are not even asked for, because a question to a name server can carry data | 17 attacks in `attacks.ts`, among them the internet over both versions, DNS, ICMP, raw packets, vsock and abstract sockets, and the test in a cluster whose rule comes only after the box |
| Reach the company's systems from the inside | As above. An address in the company's network is refused also when an allowed name leads there, and the address that was looked at is the one that is called | the test of the named sites |
| Get the rights of the machine or the cloud | No address of the metadata service, no rights file of the cluster (`automountServiceAccountToken: false`), no socket of Docker, a user of its own without any capability, `no-new-privileges`, a file system that is only read | attacks on files and rights |
| Break the kernel of the machine | **gVisor:** the program speaks to a kernel of its own, written in a safe language, and that one speaks to the machine with few calls. **Container without rights:** a list of allowed kernel calls that is shorter than Docker's own: no new name spaces, no `bpf`, `io_uring`, `userfaultfd`, `ptrace`, keys or modules. Code of an agent never runs in this second way | attacks on rights, in both ways |
| See another call or another case | One box for one call. Its folder lies in memory and goes with it. Nothing is used twice, also not a warm box | the test that looks for files of the call before |
| Take everything: processors, memory, disk, processes | Limits of the kernel around each box, a clock outside of it, folders with a size, a limit for boxes at the same time, and a line with an end | 19 attacks on limits, two of them with memory that only the limit around the box sees |
| Fill the log or the record | Output and files are counted by the service, and the box ends at the limit. What a program prints is in no log | attacks on limits |
| Lie about its end | Whatever comes out of a box counts as written by the program. Each length is looked at before anything is kept, each name of a file is looked at, and a word that no box says ends the call as lost. The program that starts the others in the box cannot be read or written by them, but nothing relies on it | tests of the keeper, attack on the first program |
| Trick the Runtime with a file that comes out | A name that leads out of the folder, a link, a pipe or a device never comes out. The Runtime treats each file as text from outside | tests of names and files |
| Use the service without the Runtime | A key with at least 32 characters, compared in constant time. The service takes nothing else and gives no list of what ran. The key goes straight to the service, also when the company sends its requests through a proxy. In a cluster only the Runtime reaches its port | tests of the service, of the proxy and of the chart |
| Change the image | The image is named by its digest, signed, and has no shell, no package manager and no compiler. Each Python package is installed by the digest of its files | tests of the image |

**The walls are tried where they stand.** At each start and every day, our own program tries 20 of these ways from the inside, on this machine, before other code runs. One that is open turns all code off, and the service says which one it was.

**What the attacks have found so far.** Every pod gets a folder for memory that programs share, `/dev/shm`, with 64 MB beside its limits. It was open in a cluster and is closed now.

In a cluster of kind on GitHub's machines, three attacks on the network came through ([#2110](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2110)). The network of that cluster writes the list of the pods that it closes at most once a second, and lets every other pod through, so a new box was open for up to a second. Now each box tries to reach the cluster itself and two places of the trial, and is ready only when nothing has come through for two seconds. When its network is still open after 30 seconds, the service runs no code and says why.

No other of the ways was open, in none of the three places: a container without rights, gVisor in Docker, and gVisor in a cluster.

**What if the service itself is taken over?** Whoever controls it is an administrator of its machine, or can make pods in its name space. That is why it is a program of its own: it has no address of the database, no secret of a system, no case, and the Runtime believes it no more than a box. In a cluster its rights end at the name space of the boxes.

## A machine of another company

An administrator of an area can let its code run in an account at [E2B](../agents/outside-places.md) (APP-4). Code, files and results then leave the network of the customer. That is the one thing that no wall changes, so it needs a yes with a reason, stands in the record, and the settings file or the rules of the organization can forbid it.

| What can go wrong | What holds it | Shown by |
| --- | --- | --- |
| The program looks around in the machine, or leaves something there | One machine for one call. In it the walls of the own box: name spaces of its own for files, processes and network, a system that is only read, a user without capabilities, a list of kernel calls, and limits. No file of the case arrives before they stand | every attack on the own box, in a machine as well |
| It calls home over the network of that company | No network in the box, and the machine itself has none: it is asked for without internet and closed to calls from outside. Sites go through the Runtime | attacks on the network, test of the named sites |
| Personal data leaves with the files | The rules for content look at the program and its files as at everything that goes to another system, before it goes out | tests of the desk |
| The key of the account comes into a machine, a log or the record | It stands in the secrets of the area and goes to the address of the account alone. A setting names it and never has it | tests of the setting and of the routes |
| Somebody leads the code to another address | A change of the address needs a second administrator, and an address in the own network has to be allowed in the settings file | tests of the setting |
| A machine stays open and costs money | Written down before it is asked for, ended after the call, after a stop and by the next copy after a fall, and by E2B itself after its longest time | the test that kills the Runtime 50 times |

**What is left.** The other company sees what runs there: whoever administers its machines can read the memory of one. A mistake in its walls is outside of our hands. Who may not accept that keeps the place forbidden.

## A browser of another company

An administrator of an area can let the browsers of its agents run in an account at [Browserbase](../agents/outside-places.md) (APP-4). The pages, what is written in them and the files that are handed in then lie at that company while the browser is open. No wall changes that, so it needs the same yes, with a reason, and can be forbidden in the same places. The program that drives the browser stays in the network, as a process beside the Runtime that knows no key, no address and no setting.

| What can go wrong | What holds it | Shown by |
| --- | --- | --- |
| A page asks for something at a site that is not on the list | Their own list holds only what a window opens, so it does not count. The browser gets a network that leads nowhere but over an encrypted line to a site of the list, and each request of each page, frame and worker is looked at on the way to it. Both are held on the line between the driver and the browser, so whoever drives it cannot undo them | every attack on our own browser, there as well: 0 requests arrived |
| It is no request, so nobody can look at it: an address that is loaded in advance, a call from browser to browser, WebTransport | The network of the list ends the first. The others are taken out of each page, frame and worker before its first line runs | a page that looks for them in nine places, and a counter for calls: 0 |
| Their browser changes, and the wall does not hold any more | Before each use, a page of our own tries eight ways past the wall. One that is open ends the browser, and the step says why | tests with a browser that knows no such wall, and one that does not answer |
| A site that the organization forbids stands under a wider one that is allowed | The network of the browser knows only what is allowed, so such a list is refused there | test |
| A password of the vault is read over there | It is never written into such a browser, and neither is what a site remembers after a sign-in from the vault. A person signs in with their own hands | the runs of an agent with a sign-in, in both places; a search through the database, the log and what the model has heard |
| The line to the browser is the right to it. Somebody reads it | It stands in no log, no message and no record. What copies of the Runtime tell each other about a browser goes through the database encrypted | tests |
| A browser stays open and costs money | As with a machine. Browserbase also ends it when its line is closed | the test that kills the Runtime 100 times |

**What is left.** Whoever controls that company, or the browser there, reads the pages that are open in it and could press what the agent may press. Take the own service for sites where that must not be.

## The box with a browser

An agent can open pages of allowed sites in a browser ([web.md](../agents/web.md#a-page-in-a-browser)). Its box has the walls of this page and an image of its own. Read on 29 December 2026 against `infra/agent-runtime/browser`.

**Who attacks:** the page. It may have been written to break a browser, to give orders to the model that reads it, or to get hold of what was filled in.

| What a page tries | What holds it | Shown by |
| --- | --- | --- |
| Ask for something at another site: with its program, a frame, a picture, a worker, a form, a window, a head line, or by moving on | The browser looks at each request before it leaves. Behind it the service opens a line only to a host on the list of the call, at port 443, and looks at the name itself | 35 written pages, and the made-up web counts what arrived outside of the list: nothing |
| Open a line that stays open, or speak past the proxy (WebSocket, WebRTC, WebTransport) | The box has no network. Such lines are led to an address where nobody listens | the same pages |
| Reach this machine, the door of the box, or a file of the box | Only hosts on the list are asked for, never an address in numbers. `file:`, `chrome:` and the like open nothing | the same pages |
| Break out of the browser | The box around it: gVisor, a user without rights, a file system that is only read. The walls that Chromium has inside of itself need rights that a box does not have, so each page is alone in its box in place of that. Without gVisor no page is opened | the trial at each start |
| See what another page or another call has left | One box for one call | the test with the cookie notice |
| Get a password, a card or an account | The browser writes none into such a field, and presses no button that signs in or pays. The [content checks](../agents/content-checks.md) have looked at each text that is filled in before it starts | tests of each, and of what must not leave |
| Take what was filled in to another site of the list | Only a site in `forms` gets it. To others go no forms, and no address that has it | the page that tries it |
| Take everything: memory, processors, time, windows, questions without an end | The limits around the box, a clock outside of it, and a limit for each step. The answer says in words that the page needs too much or does not answer | the pages without an end |
| Give an order to the model | Its text counts as from outside, a hidden order is marked in the record, and the next change waits for a person | the test of the record |

**What is left.** A mistake in gVisor and in Chromium at the same time can open the box. Chromium comes from Debian with its security updates, so take each release. A site on the list learns which pages are opened and what is filled in on `forms`, also with a picture or an address that it makes up itself: name only sites that may know. A button that costs money and does not say so is not known as one. There is no sign-in and no card behind it, so nobody can be charged.

## The browser that reads websites for a knowledge base

A source of a knowledge base can open the pages of a website in a browser ([knowledge-bases.md](../agents/knowledge-bases.md#websites-that-need-their-scripts)). It is the same browser in the same box. It stays open for many pages of one source, and its box has less than the others: no line out at all. Whatever a page asks for is told to the Runtime, and the Runtime fetches it. Read on 30 December 2026 against `infra/agent-runtime/browser/read.ts`, `packages/agent-runtime/src/box/readers.ts` and `packages/agent-runtime/src/knowledge-sources/site.ts`.

**Who attacks:** the page of the website, or somebody who can write on it: in a comment, a forum, an advertisement.

| What a page tries | What holds it | Shown by |
| --- | --- | --- |
| Reach the network of the company through the Runtime, which can reach more than the box | The Runtime fetches only from the hosts of the source and those that its owner has named. A name that leads into the own network counts only for the website itself, and the metadata address of a cloud for nobody. Each new address of a redirect is held to the same rule | pages that ask for other hosts, numbers, ports and names that lead inside, and a made-up site that counts what arrived |
| Change something at the website with the sign-in of the source | Only `GET` and a question in GraphQL are sent. A form, a beacon and every other method are not | the page that tries each of them |
| Read the sign-in | The Runtime adds it after the box has asked, and it is in no answer to the box. A cookie that the site sets with its answer is in the browser of this one page, as in every browser, and gone with it | the test with a page behind a sign-in |
| Send out what stands on another page, in the address of a picture or a script | Only to the hosts of the source and those that its owner has named, and `robots.txt` holds there too | the same pages |
| Leave something for the next page | Each page has a context of its own, without cookies and storage of the one before. Scripts are kept for the next page only as the site has given them | the page that counts its visits |
| Take all the memory, never come to an end, open windows, ask for a place, a camera or a file | A limit for each page. One that breaks ends its own browser, and the page beside it goes on in the other one | pages that try each of them |
| Give an order to the model that reads it later, in words that a person does not see | Hidden words do not become text. What looks like an order is marked in the report, and the content checks of the area look at it when an agent finds it | the page with white words and words beside the screen |

**What is left.** A host that the owner has named under **Scripts may come from here too** can change the text of the pages: name only those that the website itself trusts. Whoever sets a source of the area can also try a page, and so make the Runtime ask a public website for something. It is held to the same pace, two at a time, and stands in the record (`base.source_tried`).

## The computer that stays open

An agent can work on [a computer of its own](../agents/computer.md): the same browser in the same box, open for the time of a step, with a sign-in and with acts that change something at a site. Everything of the part before holds for it too. Read on 29 December 2026 against `infra/agent-runtime/browser/computer.ts` and `packages/agent-runtime/src/box/computers.ts`.

**Who attacks:** the page, and a model that a page has talked into something.

| What is tried | What holds it | Shown by |
| --- | --- | --- |
| Order, send, delete or accept something without a person | The box itself presses nothing of the kind without the seal of an answer that a person has seen. It tells it from the words, the form and the request | tests of each, with a portal that counts |
| Call the button something harmless, or send it with a program | A request that is no question is held back until a person has said yes to this act, or the project has named the control as free | the page with "Remember this list" |
| Show the person one thing and send another | The seal holds the address, the form with every field, the words around it and what the page asks itself. With another amount it is another seal, and nothing is pressed | the test that changes the amount after the yes |
| Get the password: a form on another site of the list, a page that prints it, a model that asks for it | It goes to the host that it belongs to alone, over https. It is black in each picture and `•••` in each text. The program in the box takes none from a model | the site that says "Enter your password again", the page that shows it |
| Do an act twice by ending a program in the middle | Each act has a key, and the service does it once | the tests with a caller that goes away |
| Give an order in words that nobody sees | They are left out, and the agent hears that there were some | the page with white text |
| Leave something for the next agent | One box for one step. What is saved for the next box of the same step is encrypted and deleted with its end | the test with the second computer |

**What is left.** Whoever is signed in can do with a mere address what the site allows with one. Addresses with words such as `delete` or `cancel` are asked about, others are not known. A page can have other pages of the list fetched ahead (speculation rules), and Chromium asks nobody in the browser about it: only the list at the service holds these, so no other site gets one. A page can guess that a program works on it. A text inside of a picture of a page is not read, so nothing hides it from the people who watch.

## The workbench

An agent can work on [a workbench](../agents/workbench.md): a box with a shell that stays open for the time of a step, in which it may install packages and start what it has written. Read on 30 December 2026 against `infra/agent-runtime/workbench`, `packages/agent-runtime/src/box/benches.ts` and `packages.ts`.

**Who attacks:** a command. A model may have been talked into it by a file or a page, and a package from outside may bring a program that starts while it is installed.

| What is tried | What holds it | Shown by |
| --- | --- | --- |
| Send the folder somewhere: to a site that is not on the list, by a question to a name server, by an address in numbers | The box has no network. A door inside of it asks the service for each line, and the service opens only an allowed name, at port 443, to an address outside of the company, and hears which name the program says when it begins to encrypt | 21 ways in `attacks.ts`, and the made-up web counts what arrived outside of the list: nothing |
| Hide another host behind an allowed one | A line whose name inside is another one, is missing, or is hidden (ECH) is refused | three of these ways |
| Bring data out in the name of a package | The mirror hears only names of packages on the list and of what they need. A file of a package is asked for only when the mirror has named it itself | the ways about packages, and the made-up mirror counts the names that it heard |
| Load a package that nobody has allowed, also by its address or from another place | Only the door leads to the mirror, and it looks at each name. A file that a mirror keeps at another host needs this host on the list | the same ways |
| Get the login of the mirror | Only the service has it. It is in no variable, no file and no process of the box | the way that looks for it |
| Get rights, or break the kernel | As above, and gVisor alone. The kernel of gVisor lets a program do more than in the other boxes, such as giving a file another owner and sharing memory, because package managers need it. The kernel of the machine is asked for nothing more | the ways about rights |
| Change the program that looks after the commands | It lies in the image, which is only read, and its memory is closed to the commands. What it says is believed for the text of an output, and for nothing else: what was reached and loaded, the service writes down itself | the ways about others and lies |
| Take everything, or go on after the end of a command | Limits for memory, processes, disk and time, each with its own word in the answer. What a command leaves running without having said so ends with it | seven ways about limits |
| See what another agent has left | One box for one step. A folder that goes on in another box is kept by the Runtime, encrypted | the neighbour that attacks |

**What is left.** A mistake in gVisor can open the box. An allowed site hears everything that a command sends it, and the service does not read it: allow only what may hear the data of the case. A package of the list can do harm inside of the folder, and can come out in what is handed out: the list is the decision which packages you trust. For a package of Maven that is allowed, the versions and the names of files that a program asks for reach the log of the mirror, so a few letters can leave in them. Whoever has the mirror can answer with another package.

## What is left

- **A mistake in gVisor or in the kernel of the machine** can open the box. Keep both up to date. Run boxes on machines that do nothing else.
- **Without gVisor**, one mistake in the kernel of the machine is enough. That way is for code of your own people. `boxes state` says which way is in use.
- **A network that opens again.** A box in a cluster looks at its network before it takes a program, and not while the program runs. A network that lets packets through when it has too much to do, or that starts again without its rules, opens a box that is at work. Where that matters, take the way with Docker: there a box has no network.
- **Side channels.** Two boxes on one processor can learn something about each other by measuring time. We do not hold that. Who needs more gives the boxes a machine of their own, or runs one at a time (`most: 1`).
- **What a named site does with what it gets.** A program that may reach `prices.example.com` can send it everything that it has. Name only sites that may hear the data of the case.
- **The result can be wrong.** The box holds a program back. It does not check that the program calculates what somebody wanted. Rules, limits and approvals stand behind it, as behind every other step.
- **An administrator of the machine** sees what is in a box while it works.
- **The key between the Runtime and the service** opens the service. Over `http` it can be read in the network, so that is only for a closed one, and has to be asked for.
