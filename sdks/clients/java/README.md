# nexgile-runtime for Java

Start runs of a Nexgile Agent Runtime, wait for them and follow them. It needs Java 17 or later, and nothing else.

```sh
mvn -f ~/nexgile/sdks/clients/java/pom.xml install     # where your checkout is
export NEXGILE_RUNTIME=https://agents.acme.example NEXGILE_ACCESS_KEY=nxr_…
```

```xml
<dependency>
  <groupId>com.nexgile</groupId>
  <artifactId>nexgile-runtime</artifactId>
  <version>0.0.0</version>
</dependency>
```

```java
var finance = new NexgileRuntime().area("finance");
var run = finance.start("refund", LETTER, "letter-104");
run.events().forEach(event -> System.out.println(event.name()));
System.out.println(run.result().output());
```

[The guide](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/program-libraries.md) says what the key is for, what the library does by itself when a line breaks, what can go wrong, and how to try it on your machine. The three programs of the folder `examples` run there:

```sh
java -cp target/nexgile-runtime-0.0.0.jar examples/Refund.java       # a letter goes in, and what was done about it comes out
java -cp target/nexgile-runtime-0.0.0.jar examples/More.java         # what went wrong, files, all runs, a call of the Runtime
java -cp target/nexgile-runtime-0.0.0.jar examples/HelpDesk.java     # a conversation in the name of a person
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
