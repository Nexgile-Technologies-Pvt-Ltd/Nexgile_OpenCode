package com.nexgile.runtime;

import java.io.IOException;
import java.nio.file.*;
import java.security.*;
import java.time.Duration;
import java.util.*;
import java.util.regex.Pattern;
import java.util.stream.*;

/** One area of a Runtime, for whoever holds a key of it: {@code new NexgileRuntime().area("finance")}. */
public final class Area {
    /** So many bytes of a file go in one request. */
    private static final int PIECE = 1024 * 1024;
    private static final Pattern NAME = Pattern.compile("\\{(\\w+)}");
    private static final Map<String, String[]> ROUTES = Api.ROUTES.strip().lines().map(one -> one.strip().split(" ")).collect(Collectors.toMap(one -> one[0], one -> one));

    final Line line;
    final String name;

    Area(Line line, String name) {
        this.line = line;
        this.name = name;
    }

    /**
     * How a run is started, when the workflow and its input do not say it all. What is null is left out. {@code connections}: which one to work with, where an
     * administrator has set up several under one name, as {@code Map.of("supplier", "south")} (docs/agents/connection-choices.md).
     */
    public record Start(String key, String packageName, String trigger, Api.StartRequestWebhook webhook, Map<String, String> headers, Map<String, String> connections) {
        public Start(String key, String packageName, String trigger, Api.StartRequestWebhook webhook, Map<String, String> headers) { this(key, packageName, trigger, webhook, headers, null); }
    }

    /** What {@link #follow} gives: these names, or all with an empty list, behind this event, of one workflow or of everybody. */
    public record Follow(List<String> events, String after, String workflow, String packageName, boolean everybody, Duration limit) {
        public Follow() { this(List.of("run.done", "run.failed"), null, null, null, false, null); }
        public Follow after(String id) { return new Follow(events, id, workflow, packageName, everybody, limit); }
        public Follow events(String... names) { return new Follow(List.of(names), after, workflow, packageName, everybody, limit); }
    }

    record Way(String method, String path, Map<String, Object> query) {}

    /** The method and the address of a route, and what of the values stands in its query. */
    Way way(String operation, Map<String, ?> values) {
        var found = ROUTES.get(operation);
        if (found == null) throw new IllegalArgumentException("There is no route " + operation + " that a program may call.");
        var query = new LinkedHashMap<String, Object>(values);
        var path = NAME.matcher(found[2]).replaceAll(one -> {
            var value = one.group(1).equals("area") ? name : query.remove(one.group(1));
            if (value == null || value.toString().isEmpty()) throw new IllegalArgumentException(operation + " needs " + one.group(1) + ".");
            return Line.escaped(value);
        });
        return new Way(found[1], path, query);
    }

    /** Any route that a program may call (docs/agents/runtime-openapi.json): {@code call("schedules.list", Map.of("search", "month"))}. */
    public Object call(String operation, Map<String, ?> values) { return call(operation, values, null, Map.of()); }

    /** The same with a body, which is written as JSON. A POST is sent again after a line that broke only when it has the header {@code Idempotency-Key}. */
    public Object call(String operation, Map<String, ?> values, Object body, Map<String, String> headers) { return call(operation, values, body, headers, new Line.Time((Duration) null)); }

    Object call(String operation, Map<String, ?> values, Object body, Map<String, String> headers, Line.Time time) {
        var way = way(operation, values);
        return line.open(way.method(), way.path(), new Line.Asked(way.query(), body, headers), time, Line.Answer::json);
    }

    /** Starts a run. The library makes a key for it, so that a line that breaks makes no second run. */
    public Run start(String workflow, Map<String, ?> input) { return start(workflow, input, (String) null); }

    /** The same {@code key} is the same start for 30 days, such as the number of the letter. */
    public Run start(String workflow, Map<String, ?> input, String key) { return start(workflow, input, new Start(key, null, null, null, Map.of())); }

    public Run start(String workflow, Map<String, ?> input, Start how) {
        var body = new LinkedHashMap<String, Object>(Map.of("input", input));
        if (how.packageName() != null) body.put("package", how.packageName());
        if (how.trigger() != null) body.put("trigger", how.trigger());
        if (how.connections() != null) body.put("connections", how.connections());
        if (how.webhook() != null) body.put("webhook", how.webhook().events() == null ? Map.of("address", how.webhook().address()) : Map.of("address", how.webhook().address(), "events", how.webhook().events()));
        var headers = new LinkedHashMap<>(how.headers());
        headers.put("Idempotency-Key", how.key() == null ? UUID.randomUUID().toString() : how.key());
        var started = Api.Started.of(call("runs.start", Map.of("workflow", workflow), body, headers, new Line.Time((Duration) null)));
        return new Run(this, started.runId(), started);
    }

    /** A run that was started before. */
    public Run run(String id) { return new Run(this, id, null); }

    /** The runs of the area, the newest first: {@code runs(Map.of("state", "failed", "workflow", "refund"))}. */
    public Stream<Api.RunRow> runs(Map<String, ?> filters) {
        return Stream.iterate(page(filters, null), page -> page != null, page -> page.next() == null ? null : page(filters, page.next())).flatMap(page -> page.runs().stream());
    }

    private Api.RunPage page(Map<String, ?> filters, String before) {
        var all = new LinkedHashMap<String, Object>(filters);
        if (before != null) all.put("before", before);
        return Api.RunPage.of(call("runs.list", all));
    }

    /** What can be started in the area. */
    public Api.Starts starts() { return Api.Starts.of(call("starts.list", Map.of())); }

    /** What happens in all runs that this key has started. It does not end by itself: close the stream. Keep the {@code id} of the last event, and go on behind it with {@code after}. */
    public Stream<RunEvent> follow(Follow what) {
        var query = new LinkedHashMap<String, Object>();
        query.put("events", what.events().isEmpty() ? null : String.join(",", what.events()));
        query.put("workflow", what.workflow());
        query.put("package", what.packageName());
        query.put("of", what.everybody() ? "all" : null);
        return new Lines(line, way("events.follow", query), null, what.after(), new Line.Time(what.limit())).stream();
    }

    /** Brings an event to the runs that wait for it, and says how many did. 0: nobody keeps it, so bring it again later. */
    public long tell(String event, String key, Map<String, ?> value) { return tell(event, key, value, UUID.randomUUID().toString()); }

    public long tell(String event, String key, Map<String, ?> value, String idempotencyKey) {
        return Api.Told.of(call("events.tell", Map.of(), Map.of("event", event, "key", key, "value", value), Map.of("Idempotency-Key", idempotencyKey), new Line.Time((Duration) null))).heard().longValue();
    }

    // ── files ──

    public SentFile sendFile(Path file) throws IOException { return sendFile(file.getFileName().toString(), Files.readAllBytes(file), Duration.ofMinutes(10)); }

    /** Hands in a file in pieces, goes on after a break, and waits until somebody has looked into it. {@link NexgileException.FileRefused} when nobody gets it. */
    public SentFile sendFile(String name, byte[] bytes, Duration limit) {
        var time = new Line.Time(limit);
        var info = Api.FileInfo.of(call("files.begin", Map.of("name", name, "size", bytes.length, "digest", digest(bytes)), new byte[0], Map.of("Idempotency-Key", UUID.randomUUID().toString()), time));
        var file = Map.of("file", info.id());
        while (info.state().equals("coming") && info.received() < bytes.length) {
            var from = info.received().intValue();
            try {
                info = Api.FileInfo.of(call("files.go_on", Map.of("file", info.id(), "from", from), Arrays.copyOfRange(bytes, from, Math.min(bytes.length, from + PIECE)), Map.of(), time));
            } catch (NexgileException.Refused error) {
                // more of it is there than we have heard
                if (!"other_place".equals(error.reason())) throw error;
                info = Api.FileInfo.of(call("files.get", file, null, Map.of(), time));
            }
        }
        while (info.state().equals("coming") || info.state().equals("waiting")) {
            time.sleep(Duration.ofSeconds(1));
            info = Api.FileInfo.of(call("files.get", file, null, Map.of(), time));
        }
        if (info.state().equals("refused")) throw new NexgileException.FileRefused(name, info.problem());
        return new SentFile(info.id(), info);
    }

    /** The bytes of a file. */
    public byte[] fetchFile(String id) { return bytes(way("files.content", Map.of("file", id)).path(), Api.FileInfo.of(call("files.get", Map.of("file", id))).digest()); }

    byte[] bytes(String path, String digest) {
        return line.open("GET", path, new Line.Asked(Map.of(), null, Map.of("Accept", "*/*")), new Line.Time((Duration) null), answer -> {
            var bytes = answer.bytes();
            // as when the line had broken: it is fetched once more
            if (digest != null && !digest.equals(digest(bytes))) throw new IOException("the file did not come whole");
            return bytes;
        });
    }

    private static String digest(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }

    /** A workflow or an agent that an administrator has opened for other platforms (docs/agents/asked-by-others.md): for questions, approvals and conversations. */
    public Agent agent(String name) { return new Agent(this, name); }

    /** The same, and everything that is begun with it works with these connections, as {@code Map.of("supplier", "south")} (docs/agents/connection-choices.md). */
    public Agent agent(String name, Map<String, String> connections) { return new Agent(this, name, connections); }

    /** What agents remember about a customer, a person, a case or the area. */
    public Memory memory() { return new Memory(this); }

    /** Checks for a program with a model of its own (docs/agents/checks-for-programs.md), by one or several policies of the area. An answer is waited for ten seconds at most. */
    public Guard guard(String... policies) { return new Guard(this, List.of(policies), Duration.ofSeconds(10), null); }

    @Override public String toString() { return "Area[" + name + " of " + line.address + "]"; }
}
