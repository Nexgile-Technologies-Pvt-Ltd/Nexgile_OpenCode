# nexgile-runtime for Java

Start runs of a Nexgile Agent Runtime, wait for them and follow them. It needs Java 17 or later, and nothing else.

In the `pom.xml` of your program:

```xml
<dependency>
  <groupId>com.nexgile</groupId>
  <artifactId>nexgile-runtime</artifactId>
  <version>0.0.0</version>
</dependency>
```

With Gradle: `implementation("com.nexgile:nexgile-runtime:0.0.0")`. Then say where your Runtime is:

```sh
export NEXGILE_RUNTIME=https://agents.acme.example NEXGILE_ACCESS_KEY=nxr_…
```

<!-- in the repository -->
It is not on Maven Central yet. Until then, bring it from a checkout of this repository into the packages of your machine: `mvn -f ~/nexgile/sdks/clients/java/pom.xml install`.
<!-- end -->

```java
var finance = new NexgileRuntime().area("finance");
var run = finance.start("refund", LETTER, "letter-104");
run.events().forEach(event -> System.out.println(event.name()));
System.out.println(run.result().output());
```

[The guide](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/program-libraries.md) says what the key is for, what the library does by itself when a line breaks, what can go wrong, and how to try it on your machine. Four programs of [the folder `examples`](examples) run there. [What each one needs](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/program-libraries.md#try-it-on-your-machine):

```sh
java -cp nexgile-runtime-0.0.0.jar Refund.java       # a letter goes in, and what was done about it comes out
java -cp nexgile-runtime-0.0.0.jar More.java         # what went wrong, files, all runs, a call of the Runtime
java -cp nexgile-runtime-0.0.0.jar HelpDesk.java     # a conversation in the name of a person
java -cp nexgile-runtime-0.0.0.jar Remember.java     # what a CRM knows, for the next case
```

One `NexgileRuntime` serves all threads of a program. An interrupt ends what a thread waits for (`NexgileException.Stopped`).

What goes in is a `Map`, with texts, numbers, lists, maps, times and files in it. What a run brings out is the same: `Map`, `List`, `String`, `Long`, `BigDecimal`, `Boolean` or null. An amount comes as a text. If you have a library for JSON of your own, hand it `run.result().output()`.

## What went wrong

```java
try {
    return finance.start("refund", letter, letter.get("letterId")).result(Duration.ofMinutes(10)).output();
} catch (NexgileException.Refused no) {
    System.out.println(no.reason() + " " + no.fields());
} catch (NexgileException.RunFailed run) {
    System.out.println(run.runId() + " " + run.state() + " " + run.code());
} catch (NexgileException.TookTooLong late) {
    System.out.println("It goes on. Ask again later, with the same key.");
}
```

No method declares a checked exception, except where a file of the disk is read.

## Files

```java
var photo = finance.sendFile(file);
System.out.println(photo.id() + " " + photo.info().state());
System.out.println(finance.fetchFile(photo.id()).length + " bytes");
```

`photo` stands in the input of a start as it is: `finance.start("claim", Map.of("photo", photo))`.

A file that is larger than the area takes stays where it is: `finance.linkFile("plans", "Hall 2/measurements.csv")` hands in a link to it, when the area knows that system under the name `plans`.

## What agents remember

An administrator makes an access key of the kind **Program for the memory** for this, which can do nothing else. The same `key` of the same `source` is the same entry, however often you send it.

```java
var sent = finance.memory().put(Remembered.about("customer", "cus-1001").kind("agreement").text("30 days to pay").key("crm-8817").source("CRM"));
System.out.println(sent.is());

// all that has changed since yesterday, also thousands
for (var one : finance.memory().putAll(CRM)) System.out.println(one.key() + " " + one.is() + " " + (one.message() == null ? "" : one.message()));

// what is remembered about a customer
finance.memory().entries(Map.of("customer", "cus-1001"), Map.of()).forEach(entry -> System.out.println(entry.text() + " from " + entry.source()));

// a correction
var found = finance.memory().find("how many days to pay", Map.of("customer", "cus-1001")).entries().get(0);
finance.memory().change(found.id(), found.version(), Memory.Change.text("14 days to pay"));
```

An entry that is not kept is no error: `is()` says `refused`, and `why()` and `message()` say the reason.

## The ends of all your runs

```java
try (var events = finance.follow(what)) {
    events.forEach(event -> System.out.println(event.runId() + " " + event.name() + " " + event.id()));
```

`new Area.Follow()` is the ends of the runs that this key has started, `.after(id)` goes on behind an event, and without a limit it goes on until somebody closes the stream or interrupts the thread.

## A call of the Runtime

```java
static int onCall(byte[] body, Function<String, String> header, String secret) {
    try {
        var said = Webhook.check(body, header, secret);
        System.out.println(said.get("type") + " " + said.get("data"));
        return 204;
    } catch (NexgileException.WrongSignature wrong) {
        return 401;
    }
}
```

`header` gives a header by its name, such as `request::getHeader` of a servlet.

Apache License 2.0.

## Checks for a model of your own

A program with a model of its own can have each text and each call of a tool looked at, before and after, with the rules of your company. An administrator writes the policy and makes the key: [how it works](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/checks-for-programs.md).

```java
var guard = new NexgileRuntime().area("finance").guard("shop");
var asked = guard.prompt(
    "My name is Kim Schneider, IBAN AT61 1904 3002 3457 3201. Where is my money?",
    Map.of("talk", "chat-7"));

if (List.of("go_on", "changed").contains(asked.result())) {
    System.out.println(guard.reply(myModel(asked.text()), Map.of("talk", "chat-7")).text());
} else {
    System.out.println(asked.says() != null ? asked.says() : asked.ask().question());
}
```

`changed` means: go on with what stands in the answer. While the Runtime is away this raises an error, so nothing goes on unchecked, unless you give `guard.whenAway(…)`. The whole talk with a call of a tool is `examples/AskBefore.java`.
