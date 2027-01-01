package com.nexgile.runtime;

import java.io.*;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.MessageDigest;
import java.time.*;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.*;

/**
 * Does with the library what each step of {@code sdks/clients/tests.json} says: one JSON object on each line of the input, one on each line of the
 * output. The other languages have the same program. {@code scripts/agent-clients/run.ts} says what comes and looks at what goes back.
 */
public final class Hand {
    private static final Map<String, Object> KEPT = new ConcurrentHashMap<>();
    private static final Map<Long, Thread> THREADS = new ConcurrentHashMap<>();
    private static final PrintStream OUT = new PrintStream(new FileOutputStream(FileDescriptor.out), true, StandardCharsets.UTF_8);

    private Hand() {}

    interface Does { Object with(Values values) throws Exception; }

    /** What a step says. */
    record Values(Map<String, Object> all) {
        String text(String name) { return (String) all.get(name); }
        Long whole(String name) { return (Long) all.get(name); }
        Map<String, Object> map(String name) { return Json.object(all.get(name)); }
        Map<String, String> texts(String name) { return map(name).entrySet().stream().collect(Collectors.toMap(Map.Entry::getKey, one -> (String) one.getValue())); }
        boolean has(String name) { return all.get(name) != null; }
        Duration limit() { return has("limitMs") ? Duration.ofMillis(whole("limitMs")) : null; }
        @SuppressWarnings("unchecked") <T> T kept(String name) { return (T) KEPT.get(text(name)); }
        <T> T keeps(T one) {
            if (has("as")) KEPT.put(text("as"), one);
            return one;
        }
    }

    /** {@code { "$amount": "1.10" }} and the like, as somebody writes them in this language. */
    static Object nativeOf(Object value) {
        if (value instanceof List<?> list) return list.stream().map(Hand::nativeOf).toList();
        if (!(value instanceof Map<?, ?> map)) return value;
        if (map.get("$amount") instanceof String amount) return new BigDecimal(amount);
        if (map.get("$time") instanceof String time) return OffsetDateTime.parse(time);
        if (map.get("$timeWithoutZone") instanceof String time) return LocalDateTime.parse(time);
        if (map.get("$day") instanceof String day) return LocalDate.parse(day);
        if (map.get("$file") instanceof String file) return KEPT.get(file);
        var all = new LinkedHashMap<String, Object>();
        map.forEach((name, one) -> all.put((String) name, nativeOf(one)));
        return all;
    }

    /** The bytes of a made-up file, the same in every language. */
    static byte[] madeUp(Values what) {
        if (what.has("text")) return what.text("text").getBytes(StandardCharsets.UTF_8);
        if (what.has("base64")) return Base64.getDecoder().decode(what.text("base64"));
        var bytes = new byte[what.whole("size").intValue()];
        for (var index = 0; index < bytes.length; index++) bytes[index] = (byte) ((index * 31 + (index >> 8)) % 251);
        return bytes;
    }

    static String digest(byte[] bytes) throws Exception { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)); }

    static Map<String, Object> of(Object... pairs) {
        var all = new LinkedHashMap<String, Object>();
        for (var at = 0; at < pairs.length; at += 2) all.put((String) pairs[at], pairs[at + 1]);
        return all;
    }

    /** A record as a map, with all that stands in it. */
    static Object plain(Object value) throws Exception {
        var all = new LinkedHashMap<String, Object>();
        if (value instanceof List<?> list) {
            var some = new ArrayList<Object>();
            for (var one : list) some.add(plain(one));
            return some;
        }
        if (!(value instanceof Record)) return value;
        for (var part : value.getClass().getRecordComponents()) if (part.getAccessor().invoke(value) != null) all.put(part.getName(), plain(part.getAccessor().invoke(value)));
        return all;
    }

    static List<Object> told(Stream<RunEvent> events, Long most) {
        try (var all = most == null ? events : events.limit(most)) {
            return all.map(one -> (Object) of("name", one.name(), "runId", one.runId(), "number", one.number(), "id", one.id(), "data", one.data())).toList();
        }
    }

    static Object taskOf(Task task) {
        return of("id", task.id(), "contextId", task.contextId(), "state", task.state(), "text", task.text(), "data", task.data(), "question", task.question(), "approval", task.approval(),
            "files", task.files().stream().map(one -> of("name", one.name(), "type", one.type(), "url", one.url())).toList());
    }

    static Object shown(Api.MemoryResult one) {
        return of("is", one.is(), "key", one.key(), "entry", one.entry() == null ? null : of("id", one.entry().id(), "version", one.entry().version()), "hidden", one.hidden(), "why", one.why(), "message", one.message());
    }

    static Remembered remembered(Map<String, Object> given) {
        var said = Json.object(nativeOf(given));
        var owner = Json.object(said.get("owner"));
        var kind = owner.keySet().iterator().next();
        var one = (kind.equals("area") ? Remembered.aboutArea() : Remembered.about(kind, (String) owner.get(kind))).kind((String) said.get("kind")).text((String) said.get("text")).key((String) said.get("key")).source((String) said.get("source"));
        return one.at((OffsetDateTime) said.get("at")).until((OffsetDateTime) said.get("until"));
    }

    static final Map<String, Does> DOES = new HashMap<>();
    static {
        DOES.put("open", w -> {
            var builder = NexgileRuntime.with();
            if (w.has("address")) builder.address(w.text("address"));
            if (w.all().get("keys") instanceof List<?> keys) {
                var left = new ArrayDeque<Object>(keys);
                builder.accessKey(() -> (String) (left.size() > 1 ? left.poll() : left.peek()));
            } else if (w.has("accessKey")) builder.accessKey(() -> w.text("accessKey"));
            if (w.has("patienceMs")) builder.patience(Duration.ofMillis(w.whole("patienceMs")));
            if (w.has("proxy")) builder.proxy(w.text("proxy"));
            var file = w.has("ca") ? Files.writeString(Files.createTempFile("ca", ".pem"), w.text("ca")) : null;
            if (file != null) builder.certificates(file);
            w.keeps(builder.build().area(w.text("area")));
            if (file != null) Files.delete(file);
            return null;
        });
        DOES.put("start", w -> {
            Area area = w.kept("on");
            var input = Json.object(nativeOf(w.map("input")));
            var run = w.keeps(w.has("webhook") || w.has("headers") || w.has("package") || w.has("connections") ? area.start(w.text("workflow"), input, new Area.Start(w.text("key"), w.text("package"), w.text("trigger"), null, w.texts("headers"), w.texts("connections")))
                : w.has("key") ? area.start(w.text("workflow"), input, w.text("key")) : area.start(w.text("workflow"), input));
            return of("run", run.id(), "isNew", run.isNew());
        });
        DOES.put("run", w -> { w.keeps(w.<Area>kept("on").run(w.text("id"))); return null; });
        DOES.put("info", w -> {
            var info = w.<Run>kept("of").info();
            return of("id", info.id(), "state", info.state(), "workflow", info.workflow(), "endedAt", info.endedAt(), "connections", info.connections() == null ? null : info.connections().stream().map(one -> of("name", one.name(), "key", one.key(), "title", one.title())).toList());
        });
        DOES.put("result", w -> {
            var result = w.<Run>kept("of").result(w.limit());
            return of("runId", result.runId(), "output", result.output(), "costUsd", result.costUsd(), "values", result.values());
        });
        DOES.put("events", w -> told(w.has("after") || w.has("limitMs") ? w.<Run>kept("of").events(w.has("after") ? w.text("after") : "0", w.limit()) : w.<Run>kept("of").events(), w.whole("most")));
        DOES.put("files", w -> w.<Run>kept("of").files().stream().map(one -> of("id", one.id(), "name", one.name())).toList());
        DOES.put("follow", w -> told(w.<Area>kept("on").follow(new Area.Follow(new Area.Follow().events(), w.text("after"), w.text("workflow"), null, false, w.limit())), w.whole("most")));
        DOES.put("tell", w -> w.<Area>kept("on").tell(w.text("event"), w.text("key"), w.map("value")));
        DOES.put("runs", w -> w.<Area>kept("on").runs(w.map("filters")).limit(w.whole("most")).map(one -> of("id", one.id(), "state", one.state())).toList());
        DOES.put("starts", w -> of("starts", w.<Area>kept("on").starts().starts().stream().map(one -> of("workflow", one.workflow())).toList()));
        DOES.put("call", w -> w.has("body") ? w.<Area>kept("on").call(w.text("operation"), w.map("values"), nativeOf(w.map("body")), w.texts("headers")) : w.<Area>kept("on").call(w.text("operation"), w.map("values")));
        DOES.put("sendFile", w -> {
            var far = new ArrayList<Long>();
            var how = new Area.Sending().onPiece(one -> far.add(one.sent()));
            var sent = w.keeps(w.<Area>kept("on").sendFile(w.text("name"), madeUp(w), w.has("goesOnWith") ? how.goesOnWith(w.text("goesOnWith")) : how));
            return of("id", sent.id(), "name", sent.info().name(), "state", sent.info().state(), "far", far);
        });
        DOES.put("linkFile", w -> {
            var sent = w.keeps(w.<Area>kept("on").linkFile(w.text("place"), w.text("path"), w.limit()));
            var linked = sent.info().linked();
            return of("id", sent.id(), "name", sent.info().name(), "size", sent.info().size(), "state", sent.info().state(), "linked", of("place", linked.place(), "path", linked.path(), "stays", linked.stays()));
        });
        DOES.put("fetchFile", w -> {
            var bytes = w.<Area>kept("on").fetchFile(w.has("id") ? w.text("id") : w.<SentFile>kept("file").id());
            return of("size", bytes.length, "digest", digest(bytes));
        });
        DOES.put("digest", w -> digest(madeUp(w)));
        DOES.put("send", w -> {
            var files = w.map("files").entrySet().stream().map(one -> new Agent.InputFile(one.getKey(), (String) Json.object(one.getValue()).get("name"), madeUp(new Values(Json.object(one.getValue()))))).toList();
            var agent = w.has("connections") ? w.<Area>kept("on").agent(w.text("agent"), w.texts("connections")) : w.<Area>kept("on").agent(w.text("agent"));
            return taskOf(w.keeps(w.has("text") ? agent.send(w.text("text")) : agent.send(Json.object(nativeOf(w.map("data"))), new Agent.Send(w.text("messageId"), w.text("contextId"), files, w.limit()))));
        });
        DOES.put("begin", w -> {
            var agent = w.<Area>kept("on").agent(w.text("agent"));
            var how = new Agent.Send(null, w.text("contextId"), List.of(), w.limit());
            return taskOf(w.keeps(w.has("text") ? agent.begin(w.text("text"), how, w.text("webhook")) : agent.begin(Json.object(nativeOf(w.map("data"))), how, w.text("webhook"))));
        });
        DOES.put("task", w -> taskOf(w.keeps(w.<Area>kept("on").agent(w.text("agent")).task(w.text("id")))));
        DOES.put("answer", w -> taskOf(w.keeps(w.<Task>kept("of").answer(w.map("data")))));
        DOES.put("approve", w -> taskOf(w.keeps(w.<Task>kept("of").approve())));
        DOES.put("refuse", w -> taskOf(w.keeps(w.<Task>kept("of").refuse(w.text("reason")))));
        DOES.put("cancel", w -> taskOf(w.keeps(w.<Task>kept("of").cancel())));
        DOES.put("wait", w -> taskOf(w.keeps(w.<Task>kept("of").await(w.limit()))));
        DOES.put("taskFile", w -> new String(w.<Area>kept("on").agent(w.text("agent")).fetchFile(w.has("url") ? new Task.File("x", null, w.text("url")) : w.<Task>kept("of").files().get(0)), StandardCharsets.UTF_8));
        DOES.put("talk", w -> { w.keeps(w.<Area>kept("on").agent(w.text("agent")).talk(w.text("contextId"))); return null; });
        DOES.put("say", w -> taskOf(w.keeps(w.<Agent.Talk>kept("of").say(w.text("text"), w.limit()))));
        DOES.put("stream", w -> {
            // an answer in pieces: how many came, what they are together, and what counts at the end
            var answer = w.<Agent.Talk>kept("of").stream(w.text("text"), List.of(), w.limit());
            var pieces = new ArrayList<String>();
            for (var piece : answer) pieces.add(piece);
            return of("count", pieces.size(), "together", String.join("", pieces), "text", answer.text(), "task", taskOf(w.keeps(answer.task())));
        });
        DOES.put("remember", w -> shown(w.<Area>kept("on").memory().put(remembered(w.map("entry")))));
        DOES.put("rememberAll", w -> w.<Area>kept("on").memory().putAll(((List<?>) w.all().get("entries")).stream().map(one -> remembered(Json.object(one))).toList()).stream().map(Hand::shown).toList());
        DOES.put("entries", w -> {
            var all = w.<Area>kept("on").memory().entries(w.map("owner"), w.map("filters"));
            return (w.has("most") ? all.limit(w.whole("most")) : all).map(one -> (Object) of("id", one.id(), "version", one.version(), "owner", one.owner(), "text", one.text(), "kind", one.kind(), "source", one.source(), "key", one.key(), "at", one.at(), "by", one.by(),
                "agent", one.agent() == null ? null : of("package", one.agent().package_(), "agent", one.agent().agent()))).toList();
        });
        DOES.put("find", w -> {
            var found = w.has("filters") ? w.<Area>kept("on").memory().find(w.text("search"), w.map("owner"), w.map("filters")) : w.<Area>kept("on").memory().find(w.text("search"), w.map("owner"));
            return of("entries", found.entries().stream().map(one -> of("id", one.id(), "text", one.text(), "found", one.found(), "source", one.source())).toList(), "more", found.more(), "without", found.without());
        });
        DOES.put("entry", w -> {
            var one = w.<Area>kept("on").memory().get(w.text("id"));
            return of("id", one.id(), "version", one.version(), "text", one.text(), "versions", one.versions().stream().map(before -> of("version", before.version(), "text", before.text(), "by", before.by(), "program", before.program())).toList());
        });
        DOES.put("change", w -> {
            var to = Json.object(nativeOf(w.map("to")));
            var entry = w.map("entry");
            var change = to.size() == 1 && to.containsKey("text") ? Memory.Change.text((String) to.get("text")) : new Memory.Change((String) to.get("text"), (String) to.get("kind"), (OffsetDateTime) to.get("at"));
            return shown(w.<Area>kept("on").memory().change((String) entry.get("id"), (Long) entry.get("version"), change));
        });
        DOES.put("forget", w -> { w.<Area>kept("on").memory().delete(w.text("id")); return null; });
        DOES.put("webhook", w -> {
            var headers = new TreeMap<String, String>(String.CASE_INSENSITIVE_ORDER);
            headers.putAll(w.texts("headers"));
            return Webhook.check(w.text("body").getBytes(StandardCharsets.UTF_8), headers::get, ((List<?>) w.all().get("secrets")).stream().map(String.class::cast).toList(), Instant.ofEpochSecond(w.whole("now")));
        });
        // checks for a model of one's own. With goesOn the program goes on without them, and what it heard then is kept
        DOES.put("guard", w -> {
            var guard = w.<Area>kept("on").guard(((List<?>) w.all().get("policies")).toArray(String[]::new));
            if (w.has("limitMs")) guard = guard.limit(w.limit());
            var heard = Collections.synchronizedList(new ArrayList<Object>());
            KEPT.put("heard-" + w.text("as"), heard);
            w.keeps(w.has("goesOn") ? guard.whenAway(error -> heard.add(error.getClass().getSimpleName())) : guard);
            return null;
        });
        DOES.put("heard", w -> KEPT.get("heard-" + w.text("of")));
        DOES.put("check", w -> {
            Guard guard = w.kept("of");
            var more = new HashMap<>(w.map("more"));
            var onlyReads = Boolean.TRUE.equals(more.remove("onlyReads"));
            @SuppressWarnings("unchecked") var messages = (List<Map<String, String>>) w.all().get("messages");
            return plain(switch (w.text("what")) {
                case "prompt" -> messages == null ? guard.prompt(w.text("text"), more) : guard.prompt(messages, more);
                case "toolCall" -> guard.toolCall(w.text("name"), Json.object(nativeOf(w.map("values"))), onlyReads, more);
                case "toolAnswer" -> guard.toolAnswer(w.text("name"), w.all().get("answer"), onlyReads, more);
                case "reply" -> guard.reply(w.text("text"), more);
                default -> guard.restore(w.all().get("value"), more);
            });
        });
        // everything that somebody could write into a log
        DOES.put("show", w -> ((List<?>) w.all().get("of")).stream().map(name -> KEPT.get((String) name).toString()).collect(Collectors.joining("\n")));
        DOES.put("stop", w -> { THREADS.get(w.whole("number")).interrupt(); return null; });
    }

    static Object failed(Throwable error) {
        var trace = new StringWriter();
        error.printStackTrace(new PrintWriter(trace));
        var all = of("kind", error instanceof NexgileException ? error.getClass().getSimpleName().replace("NexgileException", "NexgileError") : error instanceof IllegalArgumentException || error instanceof IllegalStateException ? "WrongUse" : "Unknown", "message", String.valueOf(error.getMessage()), "text", trace.toString());
        if (error instanceof NexgileException ours) all.put("code", ours.code());
        if (error instanceof NexgileException.Refused no) {
            all.putAll(of("status", no.status(), "reason", no.reason(), "say", no.say(), "requestId", no.requestId(), "retryAfterMs", no.retryAfter() == null ? null : no.retryAfter().toMillis(),
                "fields", no.fields().stream().map(one -> of("field", one.field(), "message", one.message(), "code", one.code())).toList()));
        }
        if (error instanceof NexgileException.RunFailed no) all.putAll(of("state", no.state(), "runId", no.runId()));
        return all;
    }

    public static void main(String[] args) throws IOException {
        var in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        for (String line; (line = in.readLine()) != null; ) {
            var step = Json.object(Json.read(line));
            var number = (Long) step.get("n");
            var thread = new Thread(() -> {
                Map<String, Object> answer;
                try {
                    answer = of("n", number, "gives", DOES.get((String) step.get("do")).with(new Values(Json.object(step.get("with")))));
                } catch (Throwable error) {
                    answer = of("n", number, "fails", failed(error));
                }
                OUT.println(Json.write(answer));
            });
            thread.setDaemon(true);
            THREADS.put(number, thread);
            thread.start();
        }
    }
}
