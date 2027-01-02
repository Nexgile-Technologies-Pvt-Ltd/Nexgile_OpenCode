# Phone apps in a workspace

Code: the runner's part `apps/cloud-runner/src/phone/`, the channels in `packages/server-core/src/handlers/rpc/phone.ts`,
what both sides share in `packages/protocol/src/phone.ts`, the licence in `apps/platform-api/src/phones/`, the panel
`packages/app-ui/src/renderer/components/screen/PhonePanel.tsx`. Behind the switch `cloud.phone_emulator` (MCH-8, #2333),
which is off until the owner opens it.

An Android app that is built in a workspace is started there on a phone that the workspace runs itself: Google's emulator.
People see and touch it in the panel **Phone** beside the Browser and the Screen panel, agents use it with their tool
`phone_tool`, and the project's own tests find it as they find a phone at a cable.

1. [Where one can run](#where-one-can-run)
2. [The licence](#the-licence)
3. [Starting one](#starting-one)
4. [Who drives it](#who-drives-it)
5. [What an agent does with it](#what-an-agent-does-with-it)
6. [Builds and tests](#builds-and-tests)
7. [iPhones](#iphones)
8. [What a command can reach](#what-a-command-can-reach)
9. [Operating it](#operating-it)

## Where one can run

A phone is a small virtual machine. It is quick only where the workspace may use the processor's virtualisation, which Linux
gives as `/dev/kvm`. Without it the same phone takes ten minutes to start and seconds for each touch, so none is offered
there: the button is grey and the panel says why. The state of December 2026:

| Where the workspace runs | A phone | Why |
| --- | --- | --- |
| [A machine of your own](own-machines.md) with a processor by Intel or AMD | **Yes**, with `"phones": true` in its settings | Its Docker passes `/dev/kvm` on to workspaces from the size `large` on. The machine is a real one, or a virtual one whose host passes virtualisation on ([which ones](#a-machine-for-it)). |
| The same with `"isolation": "microvm"` | No | Each workspace is a virtual machine itself, and its kernel has no virtualisation to pass on. |
| [A Mac of your own](own-machines-windows-macos.md#an-iphone-in-the-phone-panel) | **An iPhone**, with Xcode | No Android phone: the workspace runs without a container there, and the emulator needs one. |
| [A Windows computer of your own](own-machines-windows-macos.md) | No | It has neither: Apple allows its simulator on a Mac only, and the emulator needs a container. |
| Docker on a developer's computer (Linux) | **Yes**, with `RUNNER_DOCKER_KVM=on` | As above. |
| Fly.io | No | Its Machines are virtual machines without virtualisation inside: ["we currently don't support nested virtualisation"](https://community.fly.io/t/nested-virtualization-on-fly-io/11778). |
| Google Kubernetes Engine | No | The nodes can have it ([nested virtualisation](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/nested-virtualization)), but each workspace there is a virtual machine of its own (GKE Sandbox), which has none inside. |
| Amazon EKS | No | The same with Nitro Sandbox. The nodes can have it since February 2026 on [C8i, M8i and R8i](https://aws.amazon.com/about-aws/whats-new/2026/02/amazon-ec2-nested-virtualization-on-virtual). |
| Azure Kubernetes Service | No | The same with Pod Sandboxing. [Nodes such as Standard_D4s_v5](https://blog.aks.azure.com/2026/02/06/kubevirt-on-aks) can have it. |
| Oracle Kubernetes Engine | No | The same with Kata Containers, on real machines ([runner-hosting.md](runner-hosting.md)). |
| Any machine with an ARM processor | No | [Google gives no emulator](https://developer.android.com/studio/run/emulator-acceleration) for Linux on ARM. |

We do not give a workspace in the four clouds the node's own `/dev/kvm`: that would mean to run it on the node's kernel
instead of in its own virtual machine. Whoever needs phones there connects a machine of their own; the other workspaces stay
where they are.

An agent in a workspace without a phone knows it. It still builds the app and runs what needs none (`lint`,
`testDebugUnitTest`), and says in its summary that the app did not run on a phone.

### A machine for it

- **A real machine:** virtualisation (Intel VT-x, AMD-V) is switched on in its firmware, and `ls -l /dev/kvm` shows the device.
- **A virtual one:** its host has to pass virtualisation on. Google Compute Engine:
  [`--enable-nested-virtualization`](https://docs.cloud.google.com/compute/docs/instances/nested-virtualization/enabling), Amazon
  EC2: the C8i, M8i and R8i families, or a `.metal` size; Azure: the v5 sizes without the security type "Trusted launch".
- **Memory:** a workspace with a phone has the size `large` (4 processors, 8 GB) or more.
- **Its group:** `/dev/kvm` belongs to a group of its own (`kvm`) or is open to everybody. When it is for root alone, `nexgile-machine check`
  says so.

Then write `"phones": true` into `/etc/nexgile-machine/settings.json`, start the program again and look with
`nexgile-machine check`. A workspace gets it at its next start.

## The licence

Emulator, platform tools and systems are Google's. Each workspace fetches them from Google itself, about 1.1 GB, when its
first phone starts, checked by their SHA-256 (`version.ts`). They are no part of the runner's image, and we do not hand them on.

The organisation accepts [Google's licence for the Android SDK](https://developer.android.com/studio/terms) once: an owner or
admin, under **Settings**, **Workspaces**, **Phones for the apps you build**, where it is called "The licence of Google's Android
tools". Until then no phone starts, `adb` is not there, and no build in a workspace finds the licence accepted. Who accepted it
and when stands there and in the audit log (`org.phone_licence_accepted`), and the same people can withdraw it
(`org.phone_licence_withdrawn`): the phones that run end.
When Google changes the licence, the new text is accepted again (`ANDROID_LICENCE` in
`packages/platform-client/src/schemas/phones.ts`).

The systems are those of the Android project, without Google's own apps, the Play Store and its services, which come under
other terms. An app that needs Google Play services says so on them.

## Starting one

**Phone** in the workspace's side panel, then **Start**, or an agent asked for one. The choice is Android 15 (API 35) and
Android 11 (API 30). The first start in a workspace fetches the tools and shows how far it is; later ones take 30 to 60
seconds.

- **Two at once** in one workspace, with 3.2 GB of free memory for each start.
- **720 × 1280.** The buttons beside the picture: back, home, the open apps, turn, dark theme, network off, language, and a
  place on the map.
- **Another language** is for the whole phone. Android reads it while its services start, so they start again: what was open
  closes, and the app that was in front opens again from its beginning.
- **What is kept.** The apps, their data and the language are there again at the next start. An agent's `reset` makes a new phone.
  They lie in the hidden folder `.phones` of the workspace's volume, up to 8 GB for each, not in the workspace's files.
- **The end.** Ten minutes after its last use it ends, and at once when the workspace sleeps. Use is somebody who looks at it,
  a touch, an agent's step and a film. A phone that stopped answering for a minute is ended, and the panel says so.

## Who drives it

The rules are the [screen's](screen.md#who-drives-it): everybody in the workspace sees the picture, an editor takes it over
with **Take over** and gives it back, one person or one agent at a time, a person goes first, viewers only watch. After a
person had it, the agent looks for the part again that it wants to touch, and touches no place that it saw before. Each phone is
taken over for itself.

## What an agent does with it

`phone_tool` has the words of `browser_tool` where they mean the same: `start`, `install app.apk`, `open com.acme.notes`,
`snapshot` (the parts of the screen, each with a ref such as `@e5`), `click @e5`, `fill @e3 Anna`, `wait text "Saved"`,
`screenshot`, `console` (the phone's log), and besides `back`, `home`, `turn`, `language de-DE`, `place 52.52 13.40`,
`network-state offline`. Its `help` lists them all.

- **Where it is allowed.** As a command is: it runs the project's own app. **Plan** refuses it, **Manual** asks the person first,
  and in **Auto** the reviewer decides. An app comes only from a file that the agent may read.
- **Each chat has a phone of its own** while there is one free, so two threads do not touch the same app. A third waits or is told so.
- **The film.** `start-film` and `stop-film` keep what the phone shows as a WebM film with a picture for each step, as on the
  [screen](screen.md). It stands under the answer.
- **The line on the panel** says what was installed last and how many of the agent's steps since then did what they were to do.
- Passwords from the workspace's vault are not filled in on a phone.

## Builds and tests

`ANDROID_HOME`, `adb` and the accepted licence are there for every command as soon as the organisation accepted it.

- **Gradle** fetches the platform and the build tools of the project itself, from `dl.google.com` and `maven.google.com`: both are
  in the network preset **Android builds** ([Network access](organisation-settings.md#network-access)). A JDK is not in the image; the project's
  [setup](environments.md) installs it, or an agent.
- `./gradlew connectedDebugAndroidTest` runs the project's instrumentation tests on the phone that runs. Other
  tools that speak with a phone through `adb`, which a repository may bring, were not tried here.
- **A server in the workspace.** An app finds a dev server that listens in the workspace at `10.0.2.2:<port>`, as with an
  emulator on a computer, and at `localhost:<port>` after `adb reverse tcp:<port> tcp:<port>`.
- **Its network.** Android 15 has no mobile network here, and does not join its Wi-Fi (`AndroidWifi`) by itself after each start. The runner tells it to with each
  start, after another language and when flight mode goes off. After a command that turned the Wi-Fi off: `adb shell cmd wifi connect-network AndroidWifi open`.
- Everything else the phone reaches goes through the workspace's [network rules](organisation-settings.md#network-access), as everything in the workspace does.

## iPhones

Apple allows its simulator only on a Mac. No Mac of ours exists, so there are no iPhones in the cloud. They run on
[a Mac that you connect yourself](own-machines-windows-macos.md#an-iphone-in-the-phone-panel), with the same panel and the same tool.

## What a command can reach

- The phone's program runs in a sandbox of its own: it alone gets `/dev/kvm`, it has the Android tools read-only, writes only the phones'
  folder, and does not see the workspace's files or secrets. A command of a thread or a terminal does not see `/dev/kvm`.
- A command reaches the phone by `adb`, as a developer does, and `adb` may do everything on it: see its screen, touch it, read what the
  apps keep and what is typed. That goes on while a person or another thread has the phone: **Take over** holds up the agents' own tool,
  not a command. So type nothing on a phone that the members of the workspace may not know.
- The emulator's control channel (gRPC) is not among the ports that commands get. Whoever goes round through the phone, where the
  emulator's own computer is `10.0.2.2`, finds it there, and can do no more with it than with `adb`.
- Commands write in `~/.android` too. The runner follows no link there, and when a command put something else in the place of the folder of the
  tools, they stay as they are: the log has `phone.tools_refused` with the reason. An app is installed from the file that was looked at, whatever takes its place meanwhile.
- An app on the phone is a program that the workspace wrote, and reaches what the workspace reaches, no more.
- **For whoever runs the machine:** with `/dev/kvm` a workspace's container reaches one more part of the machine's kernel. That is
  why it is off until its administrator turns it on, and why smaller workspaces never get it.

## Operating it

The runner's log has `phone.started` (`system`, `ms`) and `phone.ended` (`system`, `result`: `unused`, `stopped`, `failed`,
`hung`, `not_started`, and `reason`), never what was typed. When the emulator ended by itself, `phone.program_ended` holds the
last lines that it wrote; with `how` `SIGKILL` the machine's memory ran out, and the page says so. How to turn it off:
[kill-switches.md](../runbooks/kill-switches.md#cloudphone_emulator).

**Other versions.** `apps/cloud-runner/src/phone/version.ts` names the archives with their SHA-256 and what is left out of them.
After a change, start both systems on a machine with `/dev/kvm`: the workflow **Phone apps** does it on GitHub's Linux machines,
measures the start and walks through the app of `infra/dev/fixtures/android-notes`. `infra/runner/phone-smoke.ts` is what it runs; its first
lines say how to run it on another machine, also on one without virtualisation or without a way out.

**Without a machine for it.** In development, `RUNNER_PHONES_ON_TRIAL=made-up` gives workspaces a made-up phone
(`infra/dev/fake-android/`: small programs that answer as Google's do) for work on the panel and the tool, and
`without-kvm` starts the real one, in minutes. The browser tests use the made-up one: `apps/web/e2e/phone-panel.e2e.ts`,
`phone-recovery.e2e.ts` and `phone-real.nightly.e2e.ts` (a real model finds a wrong word, repairs it and shows the film). More: [local-stack.md](local-stack.md#made-up-android-phones).
