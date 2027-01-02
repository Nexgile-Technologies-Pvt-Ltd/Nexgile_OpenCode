# Windows and macOS machines of your own

.NET Framework and Apple apps cannot be built on Linux. An organisation that builds for them connects a Windows computer or a Mac of its own, and workspaces for that system run on it
(MCH-11, [#2336](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2336)). It is a part of [machines of your own](own-machines.md), behind the same switch `cloud.own_machines`, and
everything there holds here too, except what this page says. It is off by default.

> **State, 2 January 2027.** GitHub's rented Windows Server and macOS 26 run the tests for computers with these systems (`.github/workflows/machine-systems.yml`): pairing, a thread that builds, tests and opens its pull request, a program
> that is killed at random moments, and removing it. The iPhone in the panel was tried with a made-up Xcode. Nobody has used it on a computer of a company yet, with Windows 11, in a domain or behind a VPN. The steps for that stand
> [on #2294](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2294#issuecomment-8303859854).

1. [Read this first: there is no container](#read-this-first-there-is-no-container)
2. [What the machine needs](#what-the-machine-needs)
3. [Set up a Windows computer](#set-up-a-windows-computer)
4. [Set up a Mac](#set-up-a-mac)
5. [Workspaces there](#workspaces-there)
6. [The Screen panel](#the-screen-panel)
7. [An iPhone in the Phone panel](#an-iphone-in-the-phone-panel)
8. [What does not work there](#what-does-not-work-there)
9. [When something is wrong](#when-something-is-wrong)
10. [Take everything off](#take-everything-off)

## Read this first: there is no container

On Linux each workspace runs in a container of its own, with a wall around it. Windows and macOS have nothing like that for desktop programs, so a workspace there is a program like any other, and the page asks for
a yes before it shows the commands.

**What keeps it apart from the rest of the machine:**

- **An account of its own**, `nexgile-agent` on Windows and `nexgile` on a Mac. The program makes it when it is paired. It is no administrator, and the program refuses to work when somebody made it one. So the agent cannot read
  the files of the people of the machine, install anything for the whole machine, or read the key and the certificates of the program.
- **The firewall of the system.** That account reaches nothing outside of the machine by itself. Each workspace has a small gateway, which lets through what your organisation allows for it, as on Linux.
  Some connections Windows makes itself, for every program that asks: to the folders and the printers that other computers share. The firewall cannot tell for whom, so while the program is installed **nobody on
  that computer reaches shared folders and printers of other computers, or can `ping` them**, but for the addresses that `network.windows` names ([settings](#the-settings-of-both)). On a Mac nobody can `ping` another computer, for the same reason, and **nobody reaches
  the shared folders of other computers** at their usual ports (SMB, AFP and NFS), but at the addresses that `network.macos` names.
- **Certificates on Windows.** Windows itself fetches the lists of called-back certificates, past that gateway, and gets none. So that `curl`, Git, Cargo and NuGet do not stop there, each workspace has a `.curlrc` in its home folder (`ssl-revoke-best-effort`) and the same for the others. A `.curlrc` of your own, `CARGO_HTTP_CHECK_REVOKE` and `NUGET_CERT_REVOCATION_MODE` stay as you set them.
- **Every copy of a workspace is made by that account too**: a snapshot, and the files that come back from one. So no link and no second name of a file leads the program, which may do everything, to a file of somebody
  else. What the account may not read is not in the snapshot, and the log of the program says how many files that were (`snapshot.files_left_out`).
- **On a Mac the sandbox of the system besides**, which our desktop app uses too: a command of the agent writes only to the folders of its workspace. It opens no folder
  of another computer, at any port, and starts nothing outside of its sandbox, so `open` and `launchctl` are refused; an app starts with the file inside of it, `Name.app/Contents/MacOS/Name`.
  Windows has none that programs such as MSBuild work in, so there the account alone is the wall.
- **Nothing of a repository runs because it is opened.** Windows takes a program of the folder that one works in before the one that is installed. So that a `git.exe` in a repository does not run in the place of Git, the program of the
  machine turns that off for everything it does by itself. In the terminal and in the agent's commands it stays as it is everywhere on Windows.

**What nothing keeps apart:**

- **Workspaces from each other.** All workspaces of the machine work as the same account. A program in one can read the files of another, and reaches the servers that another started at `localhost`.
- **The machine's strength.** A build can take all processors, all memory and the whole disk.
- **Names.** Both systems ask for the address of a name through a service of their own. A program in a workspace can ask for a name that it made up, and whoever answers for that name learns it.
- **An app in Apple's simulator, or one that a person opens on the screen of a Mac.** It has the firewall and not the sandbox, so it could open a shared folder at a port that is not the usual one.
- **Services of the system that fetch something for whoever asks.** Windows and macOS have many, and new versions bring more: one that downloads in the background, for example, works for every program of a person who
  is signed in. The ways that are known to take much out are closed, and tests on a real Windows and a real Mac look for packets that leave. That is less than the wall of a container. Where it matters, put a wall outside of
  the machine, too: let the firewall of your network give this machine nothing but the address of Nexgile, what your organisation allows for workspaces, and the updates of the system.

So use a machine that does nothing else, and give it only to people whom you trust. The platform holds to that: on such a machine **only the people whom an Admin names, and the Owners and Admins, get workspaces**, and this
cannot be switched off.

## What the machine needs

| | Windows | macOS |
| --- | --- | --- |
| System | Windows 11, or Windows Server 2022 and later, x86-64 | macOS 14 or later, Apple or Intel processor |
| Needed | [Git for Windows](https://git-scm.com/downloads/win) for everybody on the machine; .NET Framework 4.8, which these systems have; the firewall of Windows switched on | The command line tools: `sudo xcode-select --install` |
| For what you build | For example the Build Tools for Visual Studio, and .NET SDKs, for everybody on the machine | For example Xcode, opened once so that its licence is accepted |
| Not needed | Docker, WSL, Node.js | Docker, Homebrew, Node.js |

Node.js, Bun and gh come with the program. Memory, processors and disk are counted [as on Linux](own-machines.md#what-the-machine-needs), without room for an image of 20 GB: the programs of the workspaces take about 2 GB.

## Set up a Windows computer

An Owner or Admin opens **Settings, Machines**, presses **Pair a machine**, chooses **Windows**, and says yes to the sentence about trusted people. Then somebody runs the lines that the page shows, in PowerShell **as an
administrator**:

```powershell
Invoke-WebRequest "https://app.nexgileaidynamics.com/api/v1/machines/programs/nexgile-machine-windows-x86_64.exe" -OutFile nexgile-machine.exe
.\nexgile-machine.exe pair NXM-…
```

`pair` says once more what it means that there is no container, and waits for `yes` (`--yes` says it beforehand; where nobody can type, it gives up after a minute and changes nothing). It makes the account, closes the folder `C:\ProgramData\Nexgile` for everybody but administrators, puts the program to
`C:\Program Files\Nexgile`, and starts it as a service of Windows that comes with the computer.

- **The program has no signature of Microsoft's yet**, so Windows may warn. The signature that counts is checked by the program itself: every release is signed with our key.
- **Paths** may be longer than 260 characters in Git, Node.js and .NET. Some old programs of a build cannot do that. Workspaces have short folders for that reason, `C:\ProgramData\Nexgile\machine\w\…`.
- **A virus scanner** that looks at each file makes builds slow, and may hold files while they are replaced. Leave out `C:\ProgramData\Nexgile\machine` if the rules of your company allow it.

## Set up a Mac

The same page, with **macOS**. In the Terminal, as an administrator of the Mac:

```sh
curl -fsSLo nexgile-machine "https://app.nexgileaidynamics.com/api/v1/machines/programs/nexgile-machine-macos-$(uname -m)"
chmod +x nexgile-machine
sudo ./nexgile-machine pair NXM-…
```

It puts the program to `/usr/local/bin` and starts it as a background program of the system (`/Library/LaunchDaemons`). The settings are in `/etc/nexgile-machine/settings.json`, the workspaces in `/opt/nexgile-machine`.

A Mac that sleeps takes its workspaces along: System Settings, Energy, *Prevent automatic sleeping when the display is off*.

### The settings of both

They are [those of Linux](own-machines.md#the-settings), on Windows in `C:\ProgramData\Nexgile\settings.json`, with these differences:

- `isolation`, `runtime`, `graphics` and `phones` are only for Linux, and the program refuses a file with one of them.
- `"folder": "D:\\Nexgile"` (on a Mac `"/Volumes/Work/nexgile"`) puts everything, the workspaces too, on **another disk**. Write the file before you pair: `{ "server": "https://app.nexgileaidynamics.com", "folder": "D:\\Nexgile" }`. The
  folder must be new or empty, its path has at most 45 letters and no spaces, and the disk has to keep the rights of files (NTFS or ReFS; on a Mac not one that ignores ownership).
- `"network": { "windows": ["10.20.0.5/32"] }` is for Windows alone: the private addresses that Windows itself may still reach, for a shared folder, a printer, a disk in the network (iSCSI), a VPN that is a driver of
  Windows, the file that says which proxy to take (PAC), or the domain controllers, when the computer is in a domain and should get its rules. A workspace can ask Windows for the same addresses, so name single ones, and nothing that everybody may write to.
- `"network": { "macos": ["10.20.0.5/32"] }` is the same for a Mac, which closes less: the private addresses whose shared folders (SMB, AFP, NFS) the Mac may still open.
- Only administrators read the file, whoever wrote it: the service sees to that each time it starts. So `nexgile-machine status` needs `sudo`, or a terminal that runs as administrator.
- A change counts after the service started again: on Windows `Restart-Service NexgileMachine`, on a Mac `sudo launchctl kickstart -k system/com.nexgileaidynamics.machine`.

## Workspaces there

**New workspace** asks for the **system** as soon as the organisation has such a machine, and then shows only the places that fit. The system belongs to the workspace like its repository and cannot be changed later: a workspace for
Windows never starts on Linux, and the other way round. The same holds for pools: a pool may have machines of several systems, and a workspace only gets one of its own.

- **Commands** run in Git Bash on Windows and in zsh on a Mac. The agent is told which system it is on, how to call a program that expects `cmd.exe` or PowerShell, and how to find MSBuild and Xcode.
- **Line endings** are left as they are in the repository.
- **The terminal** is Git Bash on Windows and Bash on a Mac, as the agent's account.
- **Programs**: the Node.js, `gh` and uv of the workspace come before those that are installed on the computer, and everything else that is installed there for everybody can be used. On a Mac, `git`, `make` and `python3` are those of Homebrew where they are installed, and else those of the Xcode that `xcode-select -p` names.
- **Updates** of the program leave workspaces alone, as on Linux. When the computer itself restarts, workspaces start again when somebody opens them, or a thread needs them.

## The Screen panel

On Linux a workspace has a screen of its own that nobody else sees. Here the panel shows **the screen of the computer**, and only while the account of the workspaces is signed in there. Everything else works without it.

**Windows.** Give the account a password that you know, and sign in with it at the computer. The program gives the account a new password whenever it starts, so this is needed once more after a restart of the computer. Signed in, it stays so.

```powershell
net user nexgile-agent *
```

**macOS.** The account has no password and is not shown at the sign-in, until an administrator changes both:

```sh
sudo dscl . -create /Users/nexgile IsHidden 0
sudo dscl . -passwd /Users/nexgile
```

Sign in with it. macOS then asks for two consents, which only a person at the Mac can give: **System Settings, Privacy & Security, Screen & System Audio Recording**, and **Accessibility**, both for *nexgile-machine*. The page of the machine says which one
is missing.

Then stop the workspace and start it again. The panel has the size of the computer's own screen. Whoever may open the workspace sees everything on it, so leave nothing else open there. When the screen is locked, or another person uses the computer,
the panel says so, and comes back by itself.

Several workspaces on one machine share that screen, and its one mouse. Let only one at a time use it.

## An iPhone in the Phone panel

With Xcode on the Mac, and the switch `cloud.phone_emulator` on, workspaces there have **iPhones**: Apple's own simulator, in the same panel as the [Android phones](phone-apps.md) on Linux. A person starts one, touches it and types, and the agents use it with the same
`phone_tool`: install the app that they built, open it, read what is on the screen, fill fields, take pictures and films. Apple allows its simulator on Apple's computers only, and there only to test apps.

It needs what the Screen panel needs, because Apple gives no other way to touch the simulator: the account signed in, and both consents. An app is the folder `.app` of a build for the simulator
(`-sdk iphonesimulator`); one built for a real iPhone is refused with that reason.

| | iPhone here | Android phone on Linux |
| --- | --- | --- |
| Turn, Home, open apps, dark colours, language, place on the map | yes | yes |
| Back | no: an iPhone has no such key | yes |
| Without a network | no: the simulator uses that of its Mac | yes |
| What an app reaches | the servers of the workspace at `localhost`, and nothing beyond the Mac | everything that the workspace may reach |
| Two at once | yes, and they share the mouse, so what they do goes one after the other | yes |

`xcodebuild test` works without all of this. It makes its own simulators and shows nothing.

## What does not work there

The app shows each of these in grey, with the reason.

| What | Why, and what to do instead |
| --- | --- |
| Docker, and databases beside the workspace | They need Linux. Use a service that runs on the machine for everybody, or a workspace on Linux. |
| Android phones | The emulator runs in workspaces on Linux. |
| System packages (apt) | An administrator installs what is missing for the whole machine. |
| The editor in the browser, and SSH into the workspace | Each person would need a sandbox of their own. Use the files, the changes and the terminal of the workspace. |
| A copy of the workspace for each thread | Threads of Cowork work in the one workspace. The platform gives them a working tree of Git each, as where copies are switched off. |
| Commits and pull requests in a person's own name, a person's own secrets, and sign-ins at cloud accounts | Nothing would keep the keys of one person from the programs of another. Commits stand in the name of the app. |
| Programs that go on after their workspace stopped, on a Mac | What stands in the folder of the workspace, or was started with its environment, ends at once. A program of macOS itself that an agent started in another folder (`cd / && nohup sleep 3000 &`) ends when the last workspace of the Mac stops, and nobody has to do anything for it. Then everything of the account `nexgile` ends, unless somebody is signed in as it. |
| Limits of processors, memory and disk for one workspace | See [above](#read-this-first-there-is-no-container). |
| Snapshots of a workspace that runs, on Windows | A file that a program holds open cannot be copied. A snapshot is made when the workspace stops. |

## When something is wrong

`nexgile-machine status` and `nexgile-machine check` say what is wrong, as on Linux. What happened is in `C:\ProgramData\Nexgile\machine\host\machine.log`, and on a Mac in `/Library/Logs/nexgile-machine.log`.

| What it says | What to do |
| --- | --- |
| *Git for Windows is not installed* | Install it for all people of the computer, then start the service again. |
| *… has other files in it* | The folder that the settings name is not new or empty. `remove` would take those files away too, so the program wants one of its own. |
| *The firewall of this Windows is switched off* | Switch it on. Without it a workspace could reach every address of your network, so none starts. |
| A shared folder, a printer or the rules of the domain do not reach this Windows any more | The program closes that way, because Windows opens it for workspaces too. Name the address in [`network.windows`](#the-settings-of-both) and start the service again. |
| A shared folder does not open any more on this Mac | The same: name its address in [`network.macos`](#the-settings-of-both) and start the service again. |
| `open` says that it may not, in a command of a workspace | It would start a program outside of the sandbox. Start the file inside of the app, `Name.app/Contents/MacOS/Name`. |
| *The account … is one of its administrators* | Take it out of that group. |
| *Nobody is signed in as …* | Only the Screen panel and programs with a window need it. [See above](#the-screen-panel). |
| *Xcode on this Mac has not answered yet* | Nothing: after a start of the Mac, or with a new Xcode, its first answer takes a few minutes. Then the phones come by themselves. |
| *This Mac has no Xcode with a simulator* | Install Xcode, open it once, and take *iOS* under Settings, Components. |
| A build fails with *cannot access the file* | Something holds it: a virus scanner, or a program that the build started before. Stop the workspace; that ends everything it started. |

## Take everything off

```powershell
nexgile-machine remove          # Windows, as an administrator; on a Mac with sudo
```

It asks once, and then takes away the service, the workspaces with their disks, the snapshots, the account with its home folder, and the rules in the firewall. **What was not pushed is lost.** It names the two files that are left,
the settings and the program itself, which you delete by hand. When Windows still holds the home folder of the account, it names that one too: it goes with the next start of the computer. Remove the machine on the page as well.
