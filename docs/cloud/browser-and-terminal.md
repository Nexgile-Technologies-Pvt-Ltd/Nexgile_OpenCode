# The terminal and the Browser panel in the web app

A cloud workspace runs its shells and its browser on the workspace's runner, not on your computer. The web app shows
them in the same panels as the desktop app: the terminal under a chat, and the Browser panel beside it. Both buttons are
in the chat's title bar. They show only when the workspace's runner offers them.

## The terminal

- **Open it** with the terminal button in the chat's title bar, or Ctrl+` (Ctrl+` on a Mac too). The shell starts in the
  chat's folder on the runner. Commands run there, in the workspace's sandbox, with the workspace's network rules.
- **Dev servers the agent starts** get their own tab, named "Nexgile: <command>", and the panel opens on it.
- **After a dropped connection**, the page says it is reconnecting. Once it is back, each terminal shows the runner's copy
  of its screen. What was printed meanwhile is there, once. What you typed meanwhile goes to the terminal then, each key
  once; after more than a minute, or when the process is another one by then, it is thrown away and the page says so.
- **Links.** Only `http:` and `https:` links open when you click them. A link to an address inside the workspace
  (`localhost`, `127.0.0.1`, `[::1]` or `0.0.0.0`, such as a dev server's) opens in the chat's Browser panel, because your
  own browser cannot reach the runner. Any other address opens in a new tab of your browser.
- **Output is text.** Whatever a program prints, markup included, shows as written and never runs in the page.
- **Shortcuts your browser keeps.** Your browser keeps Ctrl+W, Ctrl+T and Ctrl+N (Cmd+W, Cmd+T and Cmd+N on a Mac) for
  itself and never passes them to the page, so they cannot reach the shell. While the terminal has the keyboard and its
  shell runs, closing the tab asks first.
- **Copy and paste.** With text selected, Ctrl+C copies it (Cmd+C on a Mac); Ctrl+Shift+C copies too. Ctrl+Shift+V
  pastes (Ctrl+V too on Windows, Cmd+V on a Mac). The page reads your clipboard only when you press that key while the
  terminal has the keyboard. Your browser may ask once whether the page may read the clipboard; if it refuses, the
  terminal says so and pastes nothing.
- **If you can only view the workspace.** A viewer's terminal shows "View only" and the output of the chat's terminal
  as an editor left it, read again every second. You cannot type in it, restart it or end it. Until an editor opens the
  chat's terminal, it says that none is open yet.
- **Turned off for now.** An operator can turn the workspace's terminals off for a while. The terminal then says "The
  terminal is turned off for now" instead of an error, the runner stops its shells, and the terminal button opens
  nothing until it is back (its tooltip says the feature is turned off for now). When it is back, within about a
  minute, the button works again and the terminal starts again, without reloading the page.

## The Browser panel

The Browser panel shows a live picture of the runner's browser. It draws the page as the runner sends it, and sends your
mouse, keys and pastes back to the page when the browser is yours to use.

- **Watching.** A chat's own browser is the agent's. You see what it does, but your clicks and keys do not reach the
  page. The session bar above the page says who drives it.
- **Taking over.** Press Take over in the session bar to use the page yourself, for example to sign in or solve a
  check. The page is laid out for your panel's size, and your mouse, wheel, keys and input method (Japanese, Chinese,
  accents) go to it. The agent's next step waits until you press Give back or send the chat a message. A message from
  somebody else leaves the browser with you. A tab you open yourself in the panel takes your input at once, and its page
  is laid out for your panel's size too.
- **Your own tabs.** They stay when you reload the page. You can have eight open in a workspace; one that nobody used
  for ten minutes closes when you need room for another, otherwise the panel asks you to close one first.
- **Leaving the page with the keyboard.** While the page has the keyboard, it gets every key, Tab included. Press
  Escape twice, quickly, to move the focus back to the panel's tabs.
- **Pasting.** Ctrl+V (Cmd+V on a Mac) pastes your clipboard into the page. Your browser may ask once whether the site
  may read the clipboard; if it refuses, the panel says so and sends nothing. A paste can be at most 10,000 characters.
- **Another member has it.** While another member of the workspace has the browser, the panel says "View only" with
  their name, and your input does not go to the page. The workspace's owner gets "Take it from" to take it over. While
  another member signs in after the agent asked for it, or after a security check, you see no picture until they give it
  back, even when the agent's turn has ended or been stopped meanwhile.
- **If you can only view the workspace.** You watch the chat's browser once the agent or an editor has opened it; until
  then the panel says that none is open yet. The address shows as text, and nothing in the panel changes the page: there
  is no Take over, no new tab, no **Select an element**, Annotate or recording, and the agent's requests show what it asks
  without Done or Skip.
- **Changing the page by hand.** After **Select an element** a small panel changes the element's words, colours, sizes and spaces on
  the page, and the agent writes them into the code when you send them: [Change a page by hand](page-edits.md).
- **When the browser ends by itself.** A heavy page can take the browser down with it. The panel stays, says that the
  browser is no longer open, and **Retry** opens it again. After more than three ends within ten minutes the workspace
  pauses its browser for five minutes, and says so.
- **When you are not looking.** While the page's tab is hidden or the panel is closed, the runner sends it no pictures.
  Shown again, the page is back within about two seconds.
- **Files from a page.** A file that a page downloads, and a page saved as a PDF from its print request, are kept in the
  workspace, not on your computer. While you use the page, a message names the file and opens it; the open file can
  be downloaded. Later it is listed under Steps.
- **A page that asks for a file.** The page's file field opens a card at the top of the panel. "From workspace…" lists the
  files of the chat's folder that the field takes. "Browse…" opens your own computer's file chooser: what you choose is
  copied to the workspace's uploads, and the page gets the copy. A field that wants a whole folder can only be cancelled.
- **A page's lists, questions and calendars.** What a browser would show in a small window of its own is a card at the top
  of the panel. A list, a question (OK, Cancel) and the colours take the keyboard when they open: arrow keys, Home and
  End, the first letter of a choice, Enter to take it, Escape to leave it; the page has the keyboard again afterwards. A
  date is typed in its field as usual, or chosen in the calendar with the mouse or the arrow keys.
- **Recording a test and running it again.** Record test (the flask button) writes what you do on a page as a Playwright
  test in the chat's `e2e` folder, and "Rerun in chat" asks the agent to run it. It works in every repository: where the
  project has no `@playwright/test` of its own, the workspace's runs the test, and where the project's Playwright has no
  browser installed, the workspace's Chromium does. The answer says when one of the two was used; in place of a
  project's own browser, the workspace's Chromium makes no video, and a picture can differ from a baseline made
  elsewhere. A rerun reaches the workspace's dev servers at `localhost`, as the panel does, and otherwise the hosts the
  workspace may reach. The answer to a question of the page (OK or Cancel of a `confirm`, the text of a `prompt`, Leave
  or Stay) is a step of its own, also in a recorded workflow, and the test gives the same answer again: without it a
  rerun would answer "no" (#1257).
- **A project's own browser tests.** Playwright, run in the terminal or by the agent, keeps the browsers it installs in
  the workspace's home folder, and the workspace's Chromium is there already for a project with the same Playwright
  version. For another version `npx playwright install chromium` needs the download hosts: an owner or admin adds "Browsers
  for tests" under Settings > Network access, and the workspace gets them when it next starts. The system libraries are
  Chromium's; Firefox and WebKit may ask for more, which needs an administrator that a workspace does not have.
- **The panel's menu** (the "…" button) reloads the page, copies its address, or opens the address in a new tab of your
  own browser. A new tab works only for a public address: one inside the workspace, such as `localhost`, says that it
  opens only in the panel.
- **Kept sign-ins live in the workspace.** After the agent signed in to one of the project's test environments with a test
  account, or after you took over the agent's browser, signed in there and gave it back, the panel asks "Remember this
  sign-in". It does not ask after you sign in by yourself in "Your browsing". With Save the sign-in is kept in the
  workspace's credential store on the runner for 30 days, not on your computer. Every member's browser sessions in this workspace use it. An Owner or Admin can
  press **For the whole organisation** instead: then every workspace that opens the same environment is signed in ([browser sign-ins](browser-sign-ins.md)).
  Nothing is kept for production.
- **A folder's browser file.** `.nexgile/browser.json` in a folder names sites, environments and test accounts for it.
  At the root of a repository it is for the whole repository: a chat in one of its folders uses the nearest file on the
  way up to the root.
  Its blocks apply at once; the rest waits until the workspace's owner approves the file under Settings > Browser >
  Sites. "Review and approve" lists each environment with its address, its other sites and the test accounts typed
  there, because an account's values and a kept sign-in go only to those. A file that changes afterwards is not used
  until this version is approved, so read the addresses again.
  In a workspace with several repositories, **Repository** there lists each of them with the state of its file. Choose
  one to read, approve or create its file; Test accounts and Saved sign-ins above then show those of the same one. Each
  file has an approval of its own.
- **What the web app leaves out.** The runner has no window to open, so there is no Open window, and Settings > Browser
  has no separate-window switches. Your own Chrome and importing cookies from the browsers on your computer are desktop
  features, so Settings > Browser does not show them.
- **Turned off for now.** An operator can turn the workspace's browser off for a while. The Browser panel then says "The
  browser is turned off for now", the runner closes its pages, and the browser button opens nothing until it is back.
  When it is back, within about a minute, the panel shows the chat's browser again, without reloading the page.
- **Shortcuts your browser keeps.** As in the terminal, Ctrl+W, Ctrl+T and Ctrl+N (Cmd+W, Cmd+T and Cmd+N on a Mac)
  stay with your browser and never reach the page.

## Addresses inside the workspace

When a page does not load, a message says why, and the address you tried stays in the address box.

A dev server in the workspace listens on the runner, for example on `http://localhost:3000`. Clicking that address, in
the terminal, in a chat or on a thread app's Open, opens it in the chat's Browser panel, where the runner's browser
reaches the sandbox that runs the server. Where the runner has no Browser panel, a notice says the address is inside the
workspace, and nothing opens.

The runner's browser reaches the dev servers the workspace starts as dev servers (the ones the agent starts, each in
its own terminal tab "Nexgile: <command>", a thread's app and a project's Run) and the servers you start yourself in a
chat's terminal, for example with `npm run dev &`. When two of them use the same port, the agent's browser in a chat
opens its own chat's server first; a tab you open in the Browser panel opens the newest one. Only this workspace's
browser reaches them: not the public network, not another workspace, and not the runner itself. When a port has
nothing listening, the Browser panel says that nothing listens on it.

Within one chat, commands, servers and the terminal reach each other at `localhost`, as on your own computer:

- The agent starts your API and asks it with `curl`, or runs tests against it. A web server that it starts next finds the API,
  for example when it passes `/api` on.
- The agent's commands reach what you started in the chat's terminal, and you reach there what the agent started. They also
  reach the running app of the chat's workstream.
- A port that one of them has is taken for the others. A command or server that wants it says so ("address already in use").
- Each chat is on its own. Ten chats can each have a server on port 3000, and `curl localhost:3000` reaches the one of the same
  chat.
- What you start in a [terminal of your own](personal-secrets.md) stays yours: no command of the agent reaches it. Where the workspace
  has no network, there are no ports either.
- A process that a command leaves in the background ends with that command. The agent starts what others need as a dev server.

People without a place in the workspace, and your own browser, reach such an app at a [preview address](previews.md), where
that is switched on: whoever may change the workspace makes one for the app, and everybody signs in before they see it.

A server you started in the terminal stops with the shell: when you type `exit`, close or restart the terminal or
delete the chat, when an operator turns the terminal off, and when the workspace's runner stops. To keep a server
running after you close the terminal, ask the agent to start it as a dev server.

On the local stack (`NEXGILE_DEV_RUNNERS=provider`), platform-api starts each workspace's runner behind RUN-09's egress
gateway, so the runner's browser reaches these servers, and the sites the gateway allows, as it does in the cloud.
