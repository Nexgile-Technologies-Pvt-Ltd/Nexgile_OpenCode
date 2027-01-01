# LST-6: all 74 gaps, walked again (#2406)

> Working page for LST-6 (part of the plan #2293, epic LST #2305). It mirrors the plan's "Every gap and its task"
> table ([that comment](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2293#issuecomment-8236465993))
> and fills in, for each of the 74 gaps, whether a person who has only the app and the guides can do it now. This page is
> begun early, as the plan asks, and each gap is walked within a day after its last task is closed; the final result goes
> back as a 74-line comment on the plan.

## How each gap is walked

1. Wait until every task in **Closed by** is closed. Until then the line stays `waits`.
2. Open the running app as one of the seeded test people (`owner@acme.test` … ; never a real person, only the `acme-dev`/`globex-dev` test organisations), with the gap's guide open beside it. Turn on the gap's switch for the test organisation only.
3. Do the thing the gap names, the whole way through, as a person would — not "a page exists", but the way walked.
4. Record the result: **closed** (the way works as written), **closed in part** (what is missing, named), or **open** (why), each with a picture.
5. What is missing becomes a task of this plan for whoever built it, or a small repair at once. The number is written on the line.

**Status key:** `waits` its tasks are not all closed yet · `ready` its tasks are closed, walk pending · `closed` · `part` closed in part · `open`.

## The 74 gaps

| Nr. | Gap | Closed by | Was | Walk result |
|---|---|---|---|---|
| 1 | Start and steer work from Slack | DOR-4 (#2309), DOR-5 (#2310) | missing | `waits` |
| 2 | Start and steer work from Microsoft Teams | DOR-4 (#2309), DOR-6 (#2311) | missing | `waits` |
| 3 | Start work inside Jira | DOR-7 (#2312) | in part | `waits` |
| 4 | Start work inside Linear | DOR-8 (#2313) | missing | `waits` |
| 5 | A command in any pull request comment | DOR-9 (#2314) | in part | `waits` |
| 6 | Reach the agent on a phone | EVR-1 (#2395), EVR-2 (#2396) | in part | `waits` |
| 7 | A spoken conversation | EVR-3 (#2397), EVR-4 (#2398) | in part | `waits` |
| 8 | A machine of its own for each session | MCH-1 (#2326), MCH-2 (#2327) | in part | `waits` |
| 9 | An environment that is built ahead | MCH-3 (#2328), MCH-4 (#2329) | in part | `waits` |
| 10 | Docker, databases and system packages | MCH-5 (#2330), MCH-6 (#2331) | missing | `waits` |
| 11 | Control of a whole desktop | MCH-7 (#2332) | in part | `waits` |
| 12 | Windows and macOS machines | MCH-11 (#2336) | missing | `waits` |
| 13 | Phone apps on an emulator | MCH-8 (#2333), MCH-11 (#2336) | missing | `waits` |
| 14 | Machines with a graphics card | MCH-10 (#2335) | missing | `waits` |
| 15 | Run on the customer’s own machines | MCH-9 (#2334), MCH-10 (#2335) | missing | `waits` |
| 16 | Reach systems in the company’s network | MCH-12 (#2337) | in part | `waits` |
| 17 | Short-lived sign-in to a cloud account | MCH-13 (#2338) | missing | `waits` |
| 18 | Sign-ins of the browser for everybody | SHW-9 (#2347) | in part | `closed` A sign-in to a test environment is shared once, and two other workspaces open the environment signed in; ended, both are signed out within a minute. Guide: [browser-sign-ins.md](../cloud/browser-sign-ins.md). [`browser-sign-ins`](../../apps/web/e2e/browser-sign-ins.e2e.ts), [picture](https://raw.githubusercontent.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/251cd2738d9f1f17b0e57a3d84586bfc109101b3/gap-18.webp) |
| 19 | A preview link for teammates | SHW-1 (#2339), SHW-2 (#2340) | in part | `closed` A running app gets an address, one person and then the organisation open it behind our sign-in, and what they write on it comes into the chat. Guide: [show-others.md](../cloud/show-others.md). [`previews-share`](../../apps/web/e2e/previews-share.e2e.ts), [`shown-to-others`](../../apps/web/e2e/shown-to-others.e2e.ts), [picture](https://raw.githubusercontent.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/251cd2738d9f1f17b0e57a3d84586bfc109101b3/gap-19.webp) |
| 20 | Small apps that stay online | SHW-3 (#2341) | in part | `closed` A creation is published from its Export menu, a colleague reads it and writes a note, also when the workspace is gone; a new version, the one before and the end. Guide: [published-creations.md](../cloud/published-creations.md). [`published-creations`](../../apps/web/e2e/published-creations.e2e.ts), [picture](https://raw.githubusercontent.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/251cd2738d9f1f17b0e57a3d84586bfc109101b3/gap-20.webp) |
| 21 | Share one session | SHW-4 (#2342) | in part | `closed` A chat is shared to read, without the steps that were left out, and to write; whoever reads sees it live, and the end closes the page. Guide: [share-a-chat.md](../cloud/share-a-chat.md). [`shared-chats`](../../apps/web/e2e/shared-chats.e2e.ts), [picture](https://raw.githubusercontent.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/251cd2738d9f1f17b0e57a3d84586bfc109101b3/gap-21.webp) |
| 22 | Change a page by hand in the preview | SHW-5 (#2343) | in part | `closed` An element of the running page is changed by hand, shows it at once, and the agent writes it into the code the way the project does. Guide: [page-edits.md](../cloud/page-edits.md). [`page-edits`](../../apps/web/e2e/page-edits.e2e.ts), [picture](https://raw.githubusercontent.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/251cd2738d9f1f17b0e57a3d84586bfc109101b3/gap-22.webp) |
| 23 | Editor in the browser | SHW-6 (#2344), SHW-7 (#2345) | in part | `closed` The full editor opens in the browser at the line, with an extension, a change and a commit, and all of it again in the next workspace; words are suggested while typing. Guides: [web-editor.md](../cloud/web-editor.md), [code-completion.md](../cloud/code-completion.md). [`web-editor`](../../apps/web/e2e/web-editor.e2e.ts), [`code-completion`](../../apps/web/e2e/code-completion.e2e.ts), [picture](https://raw.githubusercontent.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/251cd2738d9f1f17b0e57a3d84586bfc109101b3/gap-23.webp), [suggestion](https://raw.githubusercontent.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/251cd2738d9f1f17b0e57a3d84586bfc109101b3/gap-23-suggestion.webp) |
| 24 | Very large files and 3D models | SHW-8 (#2346) | in part | `closed` Large files go into a folder by the button or dropped, byte for byte, and a 300 MB file comes back with its checksum; a 3D model is turned, zoomed and sent to the chat. Guide: [files-in-the-browser.md](../cloud/files-in-the-browser.md). [`explorer-uploads`](../../apps/web/e2e/explorer-uploads.e2e.ts), [`large-files`](../../apps/web/e2e/large-files.e2e.ts), [`model-viewer`](../../apps/web/e2e/model-viewer.e2e.ts), [picture](https://raw.githubusercontent.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/251cd2738d9f1f17b0e57a3d84586bfc109101b3/gap-24.webp), [model](https://raw.githubusercontent.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/251cd2738d9f1f17b0e57a3d84586bfc109101b3/gap-24-model.webp) |
| 25 | Automatic review of each pull request | PRQ-1 (#2315), PRQ-2 (#2316), PRQ-3 (#2317) | in part | `waits` |
| 26 | A page to read a pull request | PRQ-4 (#2318), PRQ-5 (#2319) | in part | `waits` |
| 27 | Pull requests in the name of the person | PRQ-6 (#2320) | missing | `waits` |
| 28 | Signed commits | PRQ-7 (#2321) | missing | `waits` |
| 29 | Logs of failed checks outside GitHub | PRQ-8 (#2322) | in part | `waits` |
| 30 | Approve small pull requests by rule | PRQ-9 (#2323) | missing | `waits` |
| 31 | A large change as a stack of pull requests | PRQ-10 (#2324) | missing | `waits` |
| 32 | The team’s pull request template | PRQ-11 (#2325) | in part | `waits` |
| 33 | Triggers from the tools of a team | AUT-2 (#2349) | in part | `waits` |
| 34 | An address that starts a task | AUT-1 (#2348) | in part | `waits` |
| 35 | Events of GitLab, Bitbucket and Azure DevOps | AUT-3 (#2350) | in part | `waits` |
| 36 | A check before a run begins | AUT-4 (#2351) | missing | `waits` |
| 37 | Limits for one automation | AUT-5 (#2352) | in part | `waits` |
| 38 | An agent for alerts and incidents | AUT-6 (#2353) | in part | `waits` |
| 39 | A standing agent that owns a goal | AUT-7 (#2354), AUT-8 (#2355) | in part | `waits` |
| 40 | A security scan of whole repositories | SCN-1 (#2356), SCN-2 (#2357) | in part | `ready` |
| 41 | Findings of other scanners | SCN-3 (#2358) | missing | `ready` |
| 42 | Check for a newly known weakness | SCN-4 (#2359) | in part | `waits` |
| 43 | Scans for speed, dead code and missing tests | SCN-5 (#2360) | in part | `waits` |
| 44 | Attack tests on a running app | SCN-6 (#2361) | missing | `waits` |
| 45 | Block copies of public code | SCN-7 (#2362) | missing | `waits` |
| 46 | A wiki for each repository | WIS-3 (#2365) | in part | `waits` |
| 47 | Ask about code without a machine | WIS-1 (#2363), WIS-2 (#2364) | in part | `waits` |
| 48 | An agent for company data | WIS-4 (#2366), WIS-5 (#2367) | in part | `waits` |
| 49 | A look back at each session | WIS-6 (#2368) | in part | `waits` |
| 50 | Memory that is tidied by itself | WIS-7 (#2369) | in part | `waits` |
| 51 | Hand a session to the cloud | CLI-5 (#2374), CLI-6 (#2375) | missing | `closed` A chat with 400 steps, two commits that were not pushed, three changed files and 20 MB goes to the cloud in 5 s, and the agent goes on with it; it comes back in the same way. Guide: [move-a-chat.md](../cloud/move-a-chat.md). [`chat-moves`](../../apps/web/e2e/chat-moves.e2e.ts), [picture](https://raw.githubusercontent.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/251cd2738d9f1f17b0e57a3d84586bfc109101b3/gap-51.webp) |
| 52 | An API for sessions | DOR-1 (#2306), DOR-2 (#2307) | missing | `closed` The three programs of the guide ran word for word (shell, TypeScript, Python), with a real model: three mistakes repaired, three pull requests, 65 to 71 s each. Guide: [api-threads.md](../cloud/api-threads.md). [`api-threads`](../../apps/web/e2e/api-threads.e2e.ts) |
| 53 | Let other AI tools use the agent | DOR-3 (#2308) | missing | `waits` |
| 54 | A program for the terminal | CLI-1 (#2370), CLI-2 (#2371) | missing | `closed` With a real model: a thread started from a folder with work that is not committed, followed, its changes looked at, tried and taken over, and the test is green here. Guide: [cloud.md](../terminal/cloud.md). [`terminal-cloud`](../../apps/web/e2e/terminal-cloud.e2e.ts). Repaired on the way: there was no way to say that it opens no pull request (`--no-pull-request`) |
| 55 | The agent in JetBrains, Xcode and Zed | CLI-3 (#2372) | missing | `waits` |
| 56 | SSH into the machine | CLI-4 (#2373) | missing | `closed` Every command of the guide: a shell, a command, `scp`, `rsync`, `tmux`, a port that comes here, and a workspace that sleeps (awake after 13 s). Guide: [ssh.md](../cloud/ssh.md). [`ssh-into-a-workspace`](../../apps/web/e2e/ssh-into-a-workspace.e2e.ts), [picture](https://raw.githubusercontent.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/251cd2738d9f1f17b0e57a3d84586bfc109101b3/gap-56.webp). Repaired on the way: for up to 30 s after SSH was switched on, a running workspace said that it was off |
| 57 | The cloud agent on your own computer | CLI-7 (#2376) | missing | `closed` From a phone a cloud chat looks, reads, writes and runs a command in a folder of the own computer, each after a yes, and Stop ends it. Guide: [share-a-folder.md](../desktop/share-a-folder.md). [`chat-own-computer`](../../apps/web/e2e/chat-own-computer.e2e.ts), [picture](https://raw.githubusercontent.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/251cd2738d9f1f17b0e57a3d84586bfc109101b3/gap-57.webp). Seen on Linux; the run on Windows and macOS waits in GitHub's queue (#2376) |
| 58 | Local and cloud agents in one list | CLI-8 (#2377) | in part | `closed` A thread of the computer and a chat of the cloud stand in one list, both are answered from it, and only the answer wakes a workspace. Guide: [all-work.md](../cloud/all-work.md). [`all-work-runner`](../../apps/web/e2e/all-work-runner.e2e.ts), [picture](https://raw.githubusercontent.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/251cd2738d9f1f17b0e57a3d84586bfc109101b3/gap-58.webp) |
| 59 | Bring your setup into the cloud | CLI-9 (#2378) | in part | `closed` The setup of other tools is found in the repository and in a home folder that is picked, and taken over without its keys; what runs something stays off until it is switched on. Guide: [bring-your-setup.md](../desktop/bring-your-setup.md). [`bring-setup`](../../apps/web/e2e/bring-setup.e2e.ts), [picture](https://raw.githubusercontent.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/251cd2738d9f1f17b0e57a3d84586bfc109101b3/gap-59.webp) |
| 60 | Settings as code | CLI-10 (#2379), CLI-11 (#2380) | missing | `waits` |
| 61 | Budgets for people and teams | CTL-1 (#2381), CTL-2 (#2382) | in part | `waits` |
| 62 | Roles that a company defines | CTL-3 (#2383) | missing | `waits` |
| 63 | Access only from company addresses | CTL-4 (#2384) | missing | `waits` |
| 64 | Repositories only for those who may see them | CTL-5 (#2385) | in part | `waits` |
| 65 | Rule sets for sessions and automations | CTL-6 (#2386) | in part | `waits` |
| 66 | Own sign-ins and secrets for each person | CTL-7 (#2387), CTL-8 (#2388) | in part | `waits` |
| 67 | Own encryption key | CTL-9 (#2389) | in part | `waits` |
| 68 | An installation for one customer | CTL-10 (#2390) | in part | `waits` |
| 69 | Numbers that show the benefit | CTL-11 (#2391) | in part | `waits` |
| 70 | Everybody sees their own use | CTL-12 (#2392) | missing | `waits` |
| 71 | Check what people write to the agent | CTL-13 (#2393) | in part | `waits` |
| 72 | Required and forbidden plugins | CTL-14 (#2394) | in part | `waits` |
| 73 | The app in other languages | EVR-5 (#2399) | missing | `waits` |
| 74 | Hints for a better prompt | EVR-6 (#2400) | missing | `waits` |

## What else LST-6 owns (begun as the gaps close)

- **One guide index** — [`docs/cloud/README.md`](../cloud/README.md) leads to all 136 cloud guides, grouped by area, plus `docs/cloud-features.md` and the switch list. _Done._
- **The list of switches** with a proposal: which to turn on first, for whom, and what to watch.
- **The Cowork start page** — does a person find the new things? A short tour that can be closed.
- **The final comment on #2293** — 74 lines, the numbers of the walks, and what needs the owner.

---
_Generated by [Claude Code](https://claude.ai/code)_
