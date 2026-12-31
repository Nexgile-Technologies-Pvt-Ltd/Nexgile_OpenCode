package shop.access;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

/** Links that open one document for a while. Only a digest of each token is kept. */
public final class Tokens {
  private record Kept(String document, Instant until) {}

  private static final Duration LIFE = Duration.ofHours(24);
  private final SecureRandom random = new SecureRandom();
  private final Map<String, Kept> kept = new ConcurrentHashMap<>();

  public String make(String document, Instant now) {
    byte[] bytes = new byte[32];
    random.nextBytes(bytes);
    String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    kept.put(digest(token), new Kept(document, now.plus(LIFE)));
    return token;
  }

  /** The document of a token that is still good. */
  public Optional<String> open(String token, Instant now) {
    Kept found = kept.get(digest(token));
    if (found == null || !now.isBefore(found.until())) return Optional.empty();
    return Optional.of(found.document());
  }

  public void takeBack(String token) {
    kept.remove(digest(token));
  }

  /** Forgets what has ended. */
  public int sweep(Instant now) {
    int before = kept.size();
    kept.values().removeIf(k -> !now.isBefore(k.until()));
    return before - kept.size();
  }

  private static String digest(String token) {
    try {
      byte[] bytes = MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8));
      return Base64.getEncoder().encodeToString(bytes);
    } catch (GeneralSecurityException error) {
      throw new IllegalStateException(error);
    }
  }
}
