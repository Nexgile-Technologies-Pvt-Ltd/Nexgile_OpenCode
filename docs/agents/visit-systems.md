# Google Maps

This page says how an administrator connects Google Maps, one of the [ready connections](ready-connections.md), what a package can do there, and what Google does not say by itself. It was tried with a [made-up copy](made-up-apps.md) only. The checks with a real key are on the list in [#2113](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2113).

## Connect it

Nine actions: places by words and by their number, where an address is and which address a spot has, a way over up to 25 stops with the traffic of its day, a table of up to 625 ways, a picture of a map, heights and time zones. Nothing here changes anything at Google.

```yaml
areas:
  sales:
    features: [connections]
    connections:
      maps:
        kind: app
        settings:
          app: google-maps
          sign_in: key
          fields: { project: acme-maps-2027 }        # the Google Cloud project to which the key belongs
          actions: [find-address, find-way]
        secret: { env: GOOGLE_MAPS_KEY }
```

1. In the [Google Cloud console](https://console.cloud.google.com/google/maps-apis/api-list), switch on the services that the table below names, and only those. Google charges the project, so [billing](https://console.cloud.google.com/billing) has to be on.
2. [Make a key](https://console.cloud.google.com/google/maps-apis/credentials). Hold it to these services (API restrictions), and to the address of the Runtime in the internet (Application restrictions, IP addresses). Google [recommends both](https://developers.google.com/maps/api-security-best-practices).
3. Put a limit on the questions of a day under "Quotas" of each service. When it is used up, the step waits until the next day.

| Service at Google | For |
| --- | --- |
| Places API (New) | Find places, read a place, and the test of the connection |
| Geocoding API | Find where an address is, read the address of a place |
| Routes API | Find a way, make a table of ways |
| Maps Static API | Make a picture of a map |
| Maps Elevation API | Read the height of a place |
| Time Zone API | Read the time zone of a place |

## What to know

- **An address that five towns have** comes five times, each with its town. `exactness` says how good a spot is: `building`, or only `middle_of_it` for a street without a number. An agent compares the towns, and asks when it is not clear.
- **A way** is as long as Google thinks for that hour of that weekday. Without `leaveAt` it is now. With `arriveAt` by car, Google is asked up to three times, because it knows a time of arrival only for trains and buses. `hasFerry` says that a ferry is on the way.
- **The best order** (`bestOrder`) puts the stops into the order that takes the least time. The start and the end stay where they are.
- **A place that is closed for good** can be among the results. Its `state` says so, and `movedTo` names the new place when Google knows it.
- **What it costs** is on the bill of the project. `withoutTraffic: true` makes a way cheaper, and `withToll: true` dearer. A table of 10 starts and 10 ends is one question and counts as 100 ways.
- **Show whose data it is.** Google wants "Google Maps" beside what it gave, and beside some places another source too (`sources`). A picture of a map has it in the picture: show the picture as it is.

## What stays, and what leaves

[The terms of the service](https://cloud.google.com/maps-platform/terms/maps-service-terms) do not allow to keep what Google answers, but for the number of a place. So it [leaves the record after the run](record.md#what-a-system-does-not-allow-to-keep): addresses, ways, spots and pictures go, and `place` stays. With it, a later run asks for the same place again. What an agent wrote for you, such as "leave at 08:10", stays in the result of the run.

Do not copy the answers into a business system or a [value that is kept for the next run](kept-values.md): the terms hold there too, and no program of ours can take them away again.
