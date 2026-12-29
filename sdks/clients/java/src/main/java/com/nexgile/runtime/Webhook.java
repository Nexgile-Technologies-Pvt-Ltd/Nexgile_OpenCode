package com.nexgile.runtime;

import java.nio.charset.StandardCharsets;
import java.security.*;
import java.time.*;
import java.util.*;
import java.util.function.Function;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** Is a call from the Runtime? (docs/agents/programs.md, in the form of https://www.standardwebhooks.com) */
public final class Webhook {
    private Webhook() {}

    /** {@link #check(byte[], Function, List, Instant)} with one secret, and the time of now. */
    public static Map<String, Object> check(byte[] body, Function<String, String> header, String secret) { return check(body, header, List.of(secret), Instant.now()); }

    /**
     * What the Runtime says with a call, when it is from the Runtime and not older than five minutes. The same call can come twice: keep its
     * {@code webhook-id} for a day, and do nothing a second time.
     *
     * @param body    the bytes as they came
     * @param header  gives a header by its name: {@code request::getHeader} of a servlet
     * @param secrets one, or two while one takes the place of the other
     */
    public static Map<String, Object> check(byte[] body, Function<String, String> header, List<String> secrets, Instant now) {
        var id = String.valueOf(header.apply("webhook-id"));
        var at = String.valueOf(header.apply("webhook-timestamp"));
        if (!id.matches("[A-Za-z0-9._:~+/=@-]{1,255}") || !at.matches("[0-9]{1,11}")) throw new NexgileException.WrongSignature("This call has no signature of the Runtime.");
        var given = String.valueOf(header.apply("webhook-signature")).split(" ");
        var isRight = false;
        for (var secret : secrets) {
            var wanted = signed(secret, id + "." + at + ".", body);
            for (var one : given.length > 10 ? List.of(given).subList(0, 10) : List.of(given)) {
                if (one.matches("v1,[A-Za-z0-9+/]{43}=")) isRight |= MessageDigest.isEqual(wanted, Base64.getDecoder().decode(one.substring(3)));
            }
        }
        if (!isRight) throw new NexgileException.WrongSignature("The signature of this call is not right.");
        if (Duration.between(Instant.ofEpochSecond(Long.parseLong(at)), now).abs().compareTo(Duration.ofMinutes(5)) > 0) throw new NexgileException.WrongSignature("This call is too old, so it can be a copy that somebody sends again.");
        return Json.object(Json.read(new String(body, StandardCharsets.UTF_8)));
    }

    private static byte[] signed(String secret, String before, byte[] body) {
        var key = secret.startsWith("whsec_") ? Base64.getDecoder().decode(secret.substring(6)) : secret.getBytes(StandardCharsets.UTF_8);
        if (key.length < 24) throw new IllegalArgumentException("The secret of a webhook has at least 24 bytes.");
        try {
            var mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            mac.update(before.getBytes(StandardCharsets.UTF_8));
            return mac.doFinal(body);
        } catch (GeneralSecurityException error) {
            throw new IllegalStateException(error);
        }
    }
}
