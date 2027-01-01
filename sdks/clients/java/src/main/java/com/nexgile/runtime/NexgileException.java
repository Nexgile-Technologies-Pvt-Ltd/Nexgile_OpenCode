package com.nexgile.runtime;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

/** What can go wrong. Whoever wants to catch all of it catches this one. No error holds the access key. */
public class NexgileException extends RuntimeException {
    private final transient Map<String, Object> details;

    NexgileException(String message) { this(message, Map.of()); }

    NexgileException(String message, Map<String, Object> details) {
        super(message);
        this.details = details;
    }

    /** What the Runtime says of it. */
    public Map<String, Object> details() { return details; }
    /** A word for programs, or null: {@code invalid}; of a run {@code no_answer}; of a file {@code virus}, {@code two_kinds}, {@code changed}, … */
    public String code() { return details.get("code") == null ? null : details.get("code").toString(); }

    /** What is wrong in one field of the input. {@code code} can be null. */
    public record WrongField(String field, String message, String code) {}

    /** The Runtime has answered, and it is a no. {@code reason} is the word to look at, such as {@code input_wrong} (docs/agents/starts.md). */
    public static final class Refused extends NexgileException {
        private final int status;
        private final Duration retryAfter;

        Refused(int status, Map<String, Object> details, Duration retryAfter) {
            super(status + " " + (reasonIn(details) == null ? details.getOrDefault("code", "") : reasonIn(details)) + ": " + details.getOrDefault("message", "The Runtime has answered " + status + ".")
                // mostly only the text of an error gets into a log
                + (status >= 500 && details.get("requestId") != null ? " (request " + details.get("requestId") + ")" : "")
                + fieldsIn(details).stream().map(one -> "\n  " + one.field() + ": " + one.message()).collect(Collectors.joining()), details);
            this.status = status;
            this.retryAfter = retryAfter;
        }

        public int status() { return status; }
        /** Null: the code says it all. */
        public String reason() { return reasonIn(details()); }
        public List<WrongField> fields() { return fieldsIn(details()); }
        /** The words of the area for whoever has written the text, or null. */
        public String say() { return (String) details().get("say"); }
        /** The number of the request, or null. The log of the Runtime has its line under it, so give it to whoever runs the Runtime. */
        public String requestId() { return (String) details().get("requestId"); }
        /** When it can be sent again, or null. */
        public Duration retryAfter() { return retryAfter; }

        private static String reasonIn(Map<String, Object> details) {
            // over A2A the word stands one level deeper
            var deeper = details.get("details") instanceof List<?> all && !all.isEmpty() ? Json.object(all.get(0)) : details;
            return (String) details.getOrDefault("reason", deeper.get("reason"));
        }

        private static List<WrongField> fieldsIn(Map<String, Object> details) {
            return details.get("fields") instanceof List<?> all ? all.stream().map(Json::object).map(one -> new WrongField((String) one.get("field"), (String) one.get("message"), (String) one.get("code"))).toList() : List.of();
        }
    }

    /** There was no answer, also not after some time of trying. */
    public static final class NotReached extends NexgileException { NotReached(String message) { super(message); } }

    /** The time that the caller gave is over. A run goes on all the same. */
    public static final class TookTooLong extends NexgileException {
        TookTooLong() { super("It was not done in the time that was given."); }
    }

    /** The thread was interrupted. A run goes on all the same. */
    public static final class Stopped extends NexgileException {
        Stopped() {
            super("It was stopped.");
            // whoever looks at the thread later sees it too
            Thread.currentThread().interrupt();
        }
    }

    /** The run is over without a result: it has failed, was canceled, or was not done in its time. */
    public static final class RunFailed extends NexgileException {
        private final String runId, state;

        RunFailed(String runId, String state, Map<String, Object> problem) {
            super("The run " + runId + " is over with " + state + (problem.get("code") == null ? "" : ": " + problem.get("code")) + ".", problem);
            this.runId = runId;
            this.state = state;
        }

        public String runId() { return runId; }
        /** {@code failed}, {@code canceled} or {@code overdue}. */
        public String state() { return state; }
    }

    /** Somebody has looked into the file, and nobody gets it. */
    public static final class FileRefused extends NexgileException {
        FileRefused(String name, Api.FileInfoProblem problem) { super("The file " + name + " was refused: " + problem.message(), Map.of("code", problem.code(), "message", problem.message())); }
    }

    /** A call that is not from the Runtime, or an old one. */
    public static final class WrongSignature extends NexgileException { WrongSignature(String message) { super(message); } }
}
