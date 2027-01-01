# Offer Runtimes for trials

This page is for whoever runs an installation of Nexgile. It says how you offer [Runtimes for trials](trial-runtime.md), what each of them costs, and how you stop it. For trials you host agents
of other companies on your own bill, so read [before you begin](#before-you-begin) first.

**It is built and tested, and switched on nowhere.** Two things must both be there: a place where the machines run (`STUDIO_TRIALS_PROVIDER` and the settings beside it), and the switch `studio.gaps.hst` for an
organisation. Without the place the switch does nothing.

What was tried: every step of a trial's life with the platform's fake of a place, with the made-up Machines API of Fly.io, and with the real program and the real image on one computer. **Nobody has run a trial on Fly.io or on a
Kubernetes cluster yet.** Do the [first trial](#the-first-trial) yourself before you offer one.

## Before you begin

These are decisions that no setting makes for you:

- **Terms.** Who may ask for a trial, that it is for made-up data only, that it ends and nothing of it is kept, and that nobody promises that it is there.
- **Data protection.** People write into a trial, and somebody will write something real into it although the page says not to. Put the trials, the place where they run and the maker of the models into your record of processing and
  your list of processors. The content rules hide what they know of a person before a model reads it. They do not find everything.
- **An account of its own at the maker of the models**, with a limit of money there. The platform holds each trial to its limit; the limit there holds if the platform is wrong.
- **An app or a namespace of its own for the machines.** The platform refuses the place of the workspaces, because each of the two removes the machines that it does not know.
- **A domain of its own** for the addresses, such as `trials-example.com`, and not a part of the platform's domain. What people build runs in the pages below it, and a page there must never be able to set or read a cookie of the platform. The platform
  refuses its own address and those above it. That the domain is another one is for you to see to.

## What a trial costs

| | |
| --- | --- |
| Its models | At most `STUDIO_TRIALS_LIMIT_USD`, 20 US dollars unless you say otherwise. One call can begin before the limit and end behind it |
| Its machine | One shared processor and 2 GB while it is awake, and a small one of 256 MB for the way out. On Fly.io about 0.02 US dollars an hour, so at most 7 for 14 days in which it never sleeps |
| Its storage | A volume of 10 GB from the first minute to the end, asleep or not. On Fly.io about 0.70 US dollars for 14 days |

So one trial costs less than 30 US dollars with the usual settings, and `STUDIO_TRIALS_MOST` (20) trials at once less than 600. Prices change: put the one of your place into `STUDIO_TRIALS_HOUR_USD`, which the numbers of the
[operators' page](#who-sees-all-trials) are made with.

## The steps

1. **Build the image** and push it to the registry of the place. It holds the Runtime, PostgreSQL and the made-up systems. The commands are at the top of [`infra/trial/Dockerfile`](../../infra/trial/Dockerfile): first the image of the Runtime, then two files,
   for the gateway and for the made-up systems, then the image itself. Test it before you push it:

   ```sh
   NEXGILE_IMAGE_TESTS=1 NEXGILE_IMAGE_TRIAL=<image> bun test ./infra/tests/trial-image.test.ts
   ```

2. **Make the place.** On Fly.io two apps with their network policies, a certificate authority and two tokens, as for the workspaces ([fly.md](../cloud/fly.md#setting-it-up)), on the same private network as the platform. On Kubernetes a
   namespace with what [runner-hosting.md](../cloud/runner-hosting.md) says. A name of its own for each.
3. **Point the addresses at the platform.** A DNS entry for `*.<your domain for trials>`, a certificate for the same, and whatever stands before the platform:
   - passes the header `Host` on as it came. The platform knows a trial by it.
   - sends `X-Nexgile-Edge-Secret` with these requests too, where [`PLATFORM_EDGE_SECRET`](../cloud/platform-api.md) is set.
   - keeps no answer, and does not cut off a connection that stays open (the Console listens for news).
4. **Set the variables** below, for every process of the platform: those that answer requests hold the door, and those with `worker` in `PLATFORM_ROLE` make the machines. The program does not start with a wrong one, and says which.
5. **Do the [first trial](#the-first-trial)**, then offer it to one organisation after the other:

   ```sh
   bun run admin flags set studio.gaps.hst --enabled true --allow-org <slug> --reason "<text>" --operator <email>
   ```

| Variable | Usual | What it is |
| --- | --- | --- |
| `STUDIO_TRIALS_PROVIDER` | `none` | `fly-machines` or `kubernetes`. `made-up` runs them as programs of this computer, for development and tests only |
| `STUDIO_TRIALS_ADDRESS` | needed | Below which address each trial has its own: `https://trials-example.com` |
| `STUDIO_TRIALS_PLACE` | needed | Where the machines are, in words that people read before they ask for one: `Europe (Frankfurt)` |
| `STUDIO_TRIALS_IMAGE` | needed | The image of step 1, by its digest (`…@sha256:<64 hex>`) |
| `STUDIO_TRIALS_RUNNER_…` | as `RUNNER_…` | The settings of the place. Each variable `RUNNER_…` of [platform-api.md](../cloud/platform-api.md) counts here with `STUDIO_TRIALS_` before it: `STUDIO_TRIALS_RUNNER_FLY_APP`, `STUDIO_TRIALS_RUNNER_K8S_NAMESPACE`, `STUDIO_TRIALS_RUNNER_TLS_CA_FILE`. Those of the workspaces do not count for a trial |
| `STUDIO_TRIALS_MODEL_KEY` | needed | The key of the account at the maker of the models. Also as `STUDIO_TRIALS_MODEL_KEY_FILE`. It never goes to a machine of a trial, and is in no log |
| `STUDIO_TRIALS_MODEL_ADDRESS` | `https://api.anthropic.com` | A maker that speaks the Messages API |
| `STUDIO_TRIALS_MODELS` | main, reserve and small | `<role>=<model>:<US dollars for a million tokens in>:<and out>`, separated by commas. `main` is needed. A trial is counted with these prices, so write today's |
| `STUDIO_TRIALS_DAYS` | `14` | 1 to 90 |
| `STUDIO_TRIALS_LIMIT_USD` | `20` | 0.01 to 1,000, for the models of one trial |
| `STUDIO_TRIALS_IDLE_MINUTES` | `30` | 5 to 1,440: after so long without a person it sleeps |
| `STUDIO_TRIALS_MOST` | `20` | 1 to 10,000 trials at once, of all organisations |
| `STUDIO_TRIALS_HOUR_USD` | `0.03` | What an hour of a machine costs you |
| `STUDIO_TRIALS_OPERATORS` | nobody | Who sees and ends the trials of all organisations: email addresses, separated by commas |

Each trial keeps the days and the limit that it began with. A new image and other models reach a trial the next time that it wakes up.

## The first trial

1. Offer it to an organisation of your own, ask for one, and take the time until **Ready**. A minute and a half is normal for the first one, as the place loads the image; after that less than a minute.
2. Open it, and ask an agent something. Then look at the maker's account: the call is there, and its price is the one on the page.
3. Try to get in without a pass: the address of the trial in a private window. It must say the same as an address that nobody has.
4. End it. Then look at the place itself, not only at the page: no machine, no gateway, no volume and no snapshot of one.
5. Ask for a second one, and restart the platform while it is made. It goes on.

## Who sees all trials

The people in `STUDIO_TRIALS_OPERATORS` see a second card on the page **Try it hosted by Nexgile**, in any organisation in which they may read Studio, whether its switch is on or not: every trial that is there, whose it is, since when it is as it is, what it has cost, what is
wrong with it, and what all of them cost this month. They can end one or give it more days, each with a reason. That stays in the audit log of the organisation it belongs to, and the organisation reads the reason. Operators see no
content: they cannot open a trial of somebody else.

## Switch it off

- **For one organisation:** take away the switch. Its trial closes for everybody within seconds. The machine sleeps, and ends on its day.
- **For all:** `kill studio.gaps.hst` ([kill switches](../runbooks/kill-switches.md)). The same, for each.
- **For good:** end every trial on the operators' card first, wait until each says what was deleted, and only then take away `STUDIO_TRIALS_PROVIDER`. **Without a provider nobody deletes the machines that are still there.** If it happened, set the provider again: what was to be ended is ended then.

## When something is wrong

| What you see | What to do |
| --- | --- |
| `studio_trial_step_failed` in the log, and **The place does not answer** on the page | The place, its token or its network policy. The line says which call failed. The platform tries again by itself, and after ten minutes gives the trial up and deletes what there is |
| **The place where trials run is full** | A limit of your account at the place |
| `studio_trial_stranger` | A machine that no trial knows was found and deleted. Once is what a stopped program leaves. Often means that two platforms share the place: give each its own |
| Every trial says that its limit is reached at once | `STUDIO_TRIALS_MODELS` has a price for a thousand tokens instead of a million |
| Nobody gets in, and each address says the same | What stands before the platform does not pass `Host` on, or the domain is not the one of `STUDIO_TRIALS_ADDRESS` |
| The agents answer nothing, and the machine runs | The key or the account at the maker of the models. The log has the maker's answer without the text |

## What is not built

- A way to pay for more. Whoever wants more than a trial [installs a Runtime of their own](install.md), or orders [one that Nexgile runs for them](hosted-runtime.md).
- A backup, a second machine, or a move to another place.
- Taking the content of a trial into another Runtime. The projects and releases are in Studio, and go to every Runtime from there.
