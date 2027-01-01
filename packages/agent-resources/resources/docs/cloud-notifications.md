# Notifications in Cloud

This page is for Nexgile Cloud and Specs. It says what you are told about, where (in the app, by email, in your
browser), and how to choose.

**Screens on this page:** the bell at the top of the app, the **Inbox**, and **Account settings > Notifications**.

## The bell and the inbox

The bell at the top of every page shows how many notifications you have not read. Open it for the latest ones, or
**Open inbox** for all of them. In the inbox:

- **Show** filters to **Unread** or **All**, and **Organisation** to one of your organisations or all of them.
- A notification links to what it is about, such as a thread or a workspace. Opening it marks it as read. **Mark as
  read**, **Mark all as read** and **Archive** tidy the list by hand.
- Notifications are kept for 90 days.

A notification only says that something happened and links to it. It never holds what an agent wrote, a file or a key.

## What you are told about

| When | Who is told | In the app | By email |
|---|---|---|---|
| You are invited to an organisation | the invited address | | always |
| Someone joins an organisation | owners and admins | on | off |
| The agent needs you in a thread, or stopped with an error | everyone who can open the workspace | on | on |
| The agent finished a thread, or the coordinator posted | everyone who can open the workspace | on | off |
| A workspace failed to start | its owner, and owners and admins | on | on |
| A limit of a scheduled task skipped starts, once a day for each task, or the task switched itself off | the workspace's owner | on | on |
| A workspace has not been opened for 60 and 83 days | its owner | on | always |
| A limit of the plan is at 80% or 100% | owners and admins | on | on |
| An API token expires in 7 days | its owner (for a service token, its creator and the owners and admins) | on | always |
| A payment failed | owners | on | always |
| An organisation is suspended, or is to be deleted | owners | on | always |
| Single sign-on needs attention (a certificate expiring, a domain no longer verified, an owner signing in around it) | owners | on | on |

Specs adds its own, such as a comment that mentions you or an approval waiting for you; they are listed on the same
settings page.

"Always" means the email cannot be turned off: it is about your account's security, your data or a payment. Several
notifications of a batched kind (someone joined, a thread finished) that arrive within 10 minutes come as one email.

## Choosing what reaches you

**Account settings > Notifications** has a row for each kind of notification, with an **In the app** and an **Email**
switch.

- **Settings for** chooses whether you change your setting for all your organisations, or for one of them. A setting
  for one organisation wins over your setting for all of them; **Reset to my default** goes back to it.
- **Browser notifications**: **Turn on browser notifications** lets this browser show a notification while Cloud is
  open in a tab you are not looking at. Your browser asks you first.

- **Pause notifications for** 1 or 4 hours, at the foot of the bell's menu, is for a meeting in which others see your
  screen: nothing pops up in this browser, and the bell is crossed out. New notifications still arrive in the inbox, and
  emails are sent as always. **Resume** ends it earlier.

## Unsubscribing from emails

Every email that can be turned off has links at its foot: one for that kind of email, one for all emails. The page asks
you to confirm. Your email program's own **Unsubscribe** button does the same.

After unsubscribing from all emails, you still get the ones marked "always" above. To get emails again, turn an email
switch back on in **Account settings > Notifications**.

## When something goes wrong

| What you see | What to do |
|---|---|
| An email did not arrive | Look in your spam folder, and check the switch in **Account settings > Notifications**. If it is on and the email is not there, write to support ([Get help with Cloud](./cloud-help.md)) with the kind of email and roughly when. |
| An invitation email did not arrive | The person who invited you can copy the link from **Settings > Members** and send it to you directly. |
| Browser notifications do not show | Your browser or system blocks them for this site. Allow notifications for the site in the browser's settings, then turn them on again. |
| "Could not save the setting. It is back to what it was." | Try again in a moment. |
