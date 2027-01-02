# What a workspace runs on

For administrators. A workspace is a computer of its own: with the code, a terminal, a browser and an agent. This page says what else it can have, where you turn it on, what it costs, and who decides. Nothing here has to be used.

Nexgile turns these parts on for one organisation after the other. When you do not see a page or a button that this page names, ask the person who looks after Nexgile for you.

## Where to begin

| You want | Use | Where |
| --- | --- | --- |
| New workspaces that can test at once, without an installation | An environment that is built ahead | **Settings**, **Environments** |
| Tests that start containers, or a `compose.yaml` | Docker in workspaces | **Settings**, **Workspaces**, **Docker and system packages** |
| PostgreSQL, MySQL or Redis, and nothing more | Databases beside the workspace | The settings of a workstream, **Environment** |
| Several agents that build at the same time | A machine for each thread | The settings of a workstream, **Threads** |
| To see a program that is no web page | The screen of the workspace | The panel **Screen** beside a chat |
| To try an app for phones | A phone in the workspace | **Settings**, **Workspaces**, **Phones for the apps you build** |
| Code that never leaves your network, a graphics card, Windows or a Mac | Machines of your own | **Settings**, **Machines** |

Begin with the environment. It saves the most time, costs little, and everything else on this page works without it too.

## Built ahead

A file in the repository, `.nexgile/environment.yaml`, says what the code needs. Nexgile installs it on a machine without people, at night and after each change of that file, and every new workspace starts from the newest result that went well. A `devcontainer.json` that you have already is read as well.

1. Open **Settings**, **Environments** and press **Add an environment**. If the repository has no file yet, **Write it for me** lets an agent write one and try it. It comes as a pull request, which a person merges.
2. Look at the log of the first build. A step that failed is open there, with its reason.
3. Make a new workspace of that repository. Before you press **Create** it says which version it will start from, and how old that is.

- **A build that fails changes nothing.** New workspaces go on with the last good version, and you get a message when two builds in a row fail.
- **The way back:** **Use again** beside an older version. New workspaces start from it until you take the pin out.
- **Secrets:** a build gets one only when it is marked **Also for builds** and the file names it.
- **Cost:** the time of a build counts like the time of a workspace. People go first when there is no room.

## Docker and system packages

Commands, agents and tests use `docker`, Docker Compose, Testcontainers and `apt-get install` as on their own computer. You turn it on for the whole organisation, and say how much memory and disk it may take in each workspace.

- Containers have no rights over the machine. What asks for them, such as `--privileged`, is refused with a sentence.
- They reach what **Network access** allows, and nothing else. One press there allows Docker Hub, the registry of GitHub, the images of Microsoft or the packages of Debian.
- Images and volumes stay on the disk of the workspace when it sleeps.

## Databases

PostgreSQL, MySQL and Redis run beside a workspace without Docker. Editors turn them on in the settings of a workstream, or you name them in the file of the environment, with a file that fills them. Every command finds them through variables such as `DATABASE_URL`.

- Each thread has a database of its own, so two agents that change the same table do not meet.
- The databases are for the workspace. Nobody outside of it reaches them, and their password is worth nothing elsewhere. Do not put real data of customers into them.

## A machine for each thread

Threads of one workstream share the machine of the workspace. When several of them build and test at once, choose **Threads work on** in the settings of the workstream and give each one a machine of its own. It begins as a copy of the workspace, with its own processors, memory and ports, and goes away some hours after the thread is over. The branch, the chat and what was not committed stay.

- **Cost:** each machine counts for as long as it runs. **Settings**, **Usage** lists them under **Machines of threads**.
- **How many at once:** as many as your plan has machines that run, all workspaces together. One more waits in a line.

## Programs with a window

A program that is no web page opens its window on the screen of the workspace: a till in Java, a tool in Qt, an Electron app. Agents use it there, and everybody in the workspace can watch. An editor takes it over with **Take over**, and the agent waits until they give it back.

- It needs a workspace of the size medium or larger.
- A thread with a machine of its own has the screen of that machine, beside its chat. It needs the size medium or larger there.
- An agent asks before it uses a program for the first time. It never sees the computer of a person.

## Phone apps

An app for Android is started on a phone that runs in the workspace. You see it in the panel **Phone**, touch it, and the agent does the same. An Owner or Admin reads and accepts the licence of Google's tools first.

- The phone runs only where a workspace may start a virtual machine of its own. That is a machine of your own with Linux and a processor by Intel or AMD. In our cloud the panel says that it is not possible there.
- An iPhone needs a Mac of your own, with Xcode. The next two sections say how you connect one.

## Your own machines

Workspaces can run on machines in your network. Their code and their disks stay there. The machine calls out to Nexgile; nothing is opened in your firewall.

1. Take a machine with Linux, Docker 24 or later and a disk that nothing else uses. 64 GB of memory hold fifteen medium workspaces.
2. Open **Settings**, **Machines** and press **Pair a machine**. It shows the commands with a key that works once, for an hour: three where this installation has
   the program to download, else the last one of them, and the page says that you bring the program to the machine yourself.
3. Run them on the machine. The page says so as soon as it is there.
4. Choose the machine under **New workspace**, or make a **pool**: a group of machines with a rule, such as "these two repositories run only here".

- **What passes through us:** what is on the screen of somebody who works there, encrypted. What stays with us is the same as for every workspace: names, rights, states, times and the audit log. No code.
- **What an agent asks a model** goes from your machine to the provider that you chose.
- **Only here** has no way around it. Nobody can start such a workspace in our cloud, and no program can either.
- **Environments that are built ahead** are built in our cloud, so workspaces on your machines install what they need themselves.

## Windows, Macs and graphics cards

- **A graphics card:** a workspace of the size **With a graphics card** has one card of a machine of yours for itself. The driver and a list of the cards for Docker have to be there.
- **Windows and macOS:** the page has the commands for each. There is no container on these systems. All workspaces of such a machine work with one account, which has no rights of an administrator, and can read each other's files. So only the people whom you name, and the Owners and Admins, get a workspace there. Use a machine that does nothing else.

## Your network and your cloud account

A workspace in our cloud reaches a system in your network through a small program that you run there: [Systems in your network](/guides/inner-systems). Commands that need your account at Amazon, Google or Microsoft sign in with a token that lasts minutes, so nobody saves a key: [Sign in to a cloud account](/guides/cloud-sign-in).

## Who decides what

| Who | What |
| --- | --- |
| Owners and Admins | Environments, Docker and its limits, the licence for phones, machines and pools, the network |
| Editors of a workspace | Databases, where threads work, the screen and the phone |
| Viewers | They see all of it and change nothing |

Every change of a setting stands in the audit log, with who did it and when.

## Turn it off

- **Docker:** containers in running workspaces end within a minute. Images and volumes stay until somebody deletes them.
- **A machine:** **Empty the machine** stops what runs there and keeps the disks, at once or after the minutes that you give the people there to push. **Remove** ends its connection for good.
- **An environment:** when you delete it, workspaces that began with it stay as they are. New ones start empty.
