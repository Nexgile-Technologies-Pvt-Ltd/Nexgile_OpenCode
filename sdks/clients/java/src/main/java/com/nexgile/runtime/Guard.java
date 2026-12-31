package com.nexgile.runtime;

import java.time.Duration;
import java.util.*;
import java.util.function.*;

/**
 * Checks before and after a model of your own (docs/agents/checks-for-programs.md): {@code finance.guard("shop")} asks before a text goes to your model, and
 * before its answer goes to a person or a tool.
 *
 * <p>{@code more} is what stands beside a text: {@code talk}, your number of the talk, or {@code map}, what a policy gave to keep it by yourself; the
 * {@code language} of the sentences, {@code en} or {@code de}; {@code yes}, that of a person, with {@code ticket} and {@code by}.
 *
 * @param limit so long an answer is waited for
 * @param whenAway null: when the Runtime does not answer in time, or with a 500, the call throws, and nothing goes on unchecked. With it what was given goes on
 *     as it is, with {@code not_checked} among its {@code gaps}, and this hears why, so that somebody can note it. A no of the Runtime always throws.
 */
public record Guard(Area area, List<String> policies, Duration limit, Consumer<NexgileException> whenAway) {
    public Guard limit(Duration limit) { return new Guard(area, policies, limit, whenAway); }
    public Guard whenAway(Consumer<NexgileException> hears) { return new Guard(area, policies, limit, hears); }

    /** What goes to the model. */
    public Api.GuardAnswer prompt(String text, Map<String, ?> more) { return check(Map.of("kind", "prompt", "text", text), more); }
    /** The same with the messages of the talk: each has {@code role} and {@code text}. */
    public Api.GuardAnswer prompt(List<Map<String, String>> messages, Map<String, ?> more) { return check(Map.of("kind", "prompt", "messages", messages), more); }
    /** What the model wants a tool to do. Call the tool only after {@code go_on} or {@code changed}, and with {@code tool().values()} of the answer. {@code onlyReads}: the tool changes nothing. */
    public Api.GuardAnswer toolCall(String name, Map<String, ?> values, boolean onlyReads, Map<String, ?> more) { return check(Map.of("kind", "tool_call", "tool", Map.of("name", name, "values", values, "onlyReads", onlyReads)), more); }
    /** What a tool has answered, before the model reads it. */
    public Api.GuardAnswer toolAnswer(String name, Object answer, boolean onlyReads, Map<String, ?> more) {
        var tool = new HashMap<String, Object>(Map.of("name", name, "onlyReads", onlyReads));
        tool.put("answer", answer);
        return check(Map.of("kind", "tool_answer", "tool", tool), more);
    }
    /** What the model has written, before a person reads it. The true values are put back. While it is still written, ask with {@code isBeginning}, and show the text of the answer. */
    public Api.GuardAnswer reply(String text, Map<String, ?> more) { return check(Map.of("kind", "reply", "text", text, "restore", true), more); }
    /** Puts the true values back, in a text or in the fields of a value, and looks at nothing. */
    public Api.GuardRestored restore(Object value, Map<String, ?> more) { return ask("guard.restore", Map.of("value", value), more, Api.GuardRestored::of); }

    private Api.GuardAnswer check(Map<String, ?> said, Map<String, ?> more) { return ask("guard.ask", said, more, Api.GuardAnswer::of); }

    private <T> T ask(String operation, Map<String, ?> said, Map<String, ?> more, Function<Object, T> as) {
        var body = new HashMap<String, Object>(said);
        body.put("policies", policies);
        body.putAll(more);
        try {
            return as.apply(area.call(operation, Map.of(), body, Map.of(), new Line.Time(limit)));
        } catch (NexgileException.NotReached | NexgileException.TookTooLong | NexgileException.Refused error) {
            if (whenAway == null || error instanceof NexgileException.Refused refused && refused.status() < 500) throw error;
            whenAway.accept(error);
            body.putAll(Map.of("result", "go_on", "found", List.of(), "gaps", List.of("not_checked"), "notPutBack", List.of(), "policies", List.of(), "call", ""));
            return as.apply(body);
        }
    }
}
