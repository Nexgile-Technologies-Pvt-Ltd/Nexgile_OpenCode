package com.nexgile.runtime;

import java.net.URI;
import java.time.Duration;
import java.util.*;

/**
 * What stands under "They ask ours" in the Console, over the open protocol A2A: for questions, approvals and conversations. It wants the key of a platform
 * that asks our agents, or a token of the sign-in service. In the name of a person, the access key is their token.
 */
public record Agent(Area area, String name, Map<String, String> connections) {
    public Agent(Area area, String name) { this(area, name, Map.of()); }

    /** A file for a field of the input. */
    public record InputFile(String field, String name, byte[] bytes) {}

    /** How something is sent, when what is said does not say it all: the same {@code messageId} is the same request, {@code contextId} goes on with a conversation. */
    public record Send(String messageId, String contextId, List<InputFile> files, Duration limit) {
        public Send() { this(null, null, List.of(), null); }
    }

    /** Hands the fields of the input to the agent, and waits until it is done or asks something. */
    public Task send(Map<String, ?> data) { return send(data, new Send(), null); }

    /** The same with words, for an agent that takes them. */
    public Task send(String text) { return send(text, new Send(), null); }

    public Task send(Map<String, ?> data, Send how) { return send(data, how, null); }

    /** The same without waiting: the task as it is at once. */
    public Task begin(Map<String, ?> data, Send how) { return begin(data, how, null); }

    /**
     * The same, and at each change the Runtime calls the address {@code webhook}, which begins with https and lies at a host that an administrator has allowed.
     * {@link Webhook#check} knows such a call. Null: it calls nobody.
     */
    public Task begin(Map<String, ?> data, Send how, String webhook) { return handIn(data, how, null, webhook, new Line.Time(how.limit())); }

    public Task begin(String text, Send how, String webhook) { return handIn(text, how, null, webhook, new Line.Time(how.limit())); }

    Task send(Object said, Send how, Task task) {
        var time = new Line.Time(how.limit());
        var now = handIn(said, how, task, null, time);
        return now.isSettled() ? now : now.await(time);
    }

    Task handIn(Object said, Send how, Task task, String webhook, Line.Time time) {
        var parts = new ArrayList<Object>(List.of(said instanceof String ? Map.of("text", said) : Map.of("data", said)));
        for (var file : how.files()) parts.add(Map.of("raw", Base64.getEncoder().encodeToString(file.bytes()), "filename", file.name(), "metadata", Map.of("field", file.field())));
        var message = new HashMap<String, Object>(Map.of("messageId", how.messageId() == null ? UUID.randomUUID().toString() : how.messageId(), "role", "ROLE_USER", "parts", parts));
        if (task != null) message.put("taskId", task.id());
        if (how.contextId() != null) message.put("contextId", how.contextId());
        var configuration = new HashMap<String, Object>(Map.of("returnImmediately", true));
        if (webhook != null) configuration.put("taskPushNotificationConfig", Map.of("url", webhook));
        var sent = ask("POST", "/message:send", Map.of("message", message, "configuration", configuration), time, chosen());
        return new Task(this, Json.object(Json.object(sent).get("task")));
    }

    /** A task that was begun before. */
    public Task task(String id) { return new Task(this, Json.object(ask("GET", "/tasks/" + Line.escaped(id), null, new Line.Time((Duration) null)))); }

    /** A conversation. The agent knows what was said in it. */
    public Talk talk() { return talk(null); }

    public Talk talk(String contextId) { return new Talk(contextId); }

    /** The bytes of one of the {@code files} of a task. */
    public byte[] fetchFile(Task.File file) {
        var address = URI.create(file.url());
        var path = address.getRawPath() + (address.getRawQuery() == null ? "" : "?" + address.getRawQuery());
        var below = path.indexOf("/a2a/" + Line.escaped(area.name) + "/");
        if (below < 0 || !String.valueOf(address.getHost()).equals(URI.create(area.line.address).getHost())) throw new IllegalArgumentException("This file does not lie at the Runtime that is asked here, so nobody shows it the key.");
        return area.bytes(path.substring(below), null);
    }

    static Map<String, String> headers(String wanted) { return Map.of("A2A-Version", "1.0", "Accept", wanted, "Idempotency-Key", UUID.randomUUID().toString()); }

    String path(String below) { return "/a2a/" + Line.escaped(area.name) + "/" + Line.escaped(name) + below; }

    Object ask(String method, String below, Object body, Line.Time time) { return ask(method, below, body, time, Map.of()); }

    private Object ask(String method, String below, Object body, Line.Time time, Map<String, String> more) {
        var headers = new HashMap<>(headers("application/json"));
        headers.putAll(more);
        return area.line.open(method, path(below), new Line.Asked(Map.of(), body, headers), time, Line.Answer::json);
    }

    private Map<String, String> chosen() {
        var all = new ArrayList<String>();
        connections.forEach((one, key) -> all.add(one + "=" + key));
        return all.isEmpty() ? Map.of() : Map.of("Nexgile-Connections", String.join(", ", all));
    }

    @Override public String toString() { return "Agent[" + name + "]"; }

    /** A conversation with an agent, in the name of a person. */
    public final class Talk {
        private String contextId;

        private Talk(String contextId) { this.contextId = contextId; }

        /** The number of the conversation, with which it can go on later. */
        public String contextId() { return contextId; }

        /** What the agent answers: {@code talk.say("Where is my parcel?").text()}. */
        public Task say(String text) { return say(text, null); }

        public Task say(String text, Duration limit) {
            var answered = send(text, new Send(null, contextId, List.of(), limit), null);
            contextId = answered.contextId();
            return answered;
        }

        /** The answer while the agent writes it: {@code for (var piece : talk.stream("Where is my parcel?")) System.out.print(piece);} It is sent when the first piece is asked for. */
        public Pieces stream(String text) { return stream(text, List.of(), null); }

        /** The same with files, and for a time at most. */
        public Pieces stream(String text, List<InputFile> files, Duration limit) { return new Pieces(this, text, new Send(UUID.randomUUID().toString(), null, files, limit)); }

        Agent agent() { return Agent.this; }

        Task begun(String text, Send how, Line.Time time) {
            var now = handIn(text, new Send(how.messageId(), contextId, how.files(), how.limit()), null, null, time);
            contextId = now.contextId();
            return now;
        }
    }
}
