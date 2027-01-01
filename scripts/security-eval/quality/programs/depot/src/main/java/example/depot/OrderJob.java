package example.depot;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Each night: what has to be ordered again, and what moved yesterday. */
@Component
public class OrderJob {
  private static final Pattern CODE = Pattern.compile("[A-Z]{2}-\\d{6}");

  private final ArticleRepository articles;
  private final MovementRepository movements;
  private final Mailer mailer;

  OrderJob(ArticleRepository articles, MovementRepository movements, Mailer mailer) {
    this.articles = articles;
    this.movements = movements;
    this.mailer = mailer;
  }

  @Scheduled(cron = "0 0 2 * * *")
  void order() {
    List<String> lines = new ArrayList<>();
    for (Article article : articles.findAll()) {
      if (movements.stockOf(article.getId()) < article.getLeastPieces()) lines.add(article.getCode() + " " + article.getName());
    }
    mailer.send("purchase@depot.example", "To order", String.join("\n", lines));
  }

  @Scheduled(cron = "0 30 2 * * *")
  void yesterday() {
    StringBuilder text = new StringBuilder();
    for (Movement m : movements.ofDay(Instant.now().minusSeconds(86_400))) text.append(m.getArticleId()).append(' ').append(m.getPieces()).append('\n');
    mailer.send("office@depot.example", "Yesterday", text.toString());
  }

  /** The codes in a list that a supplier sent, for up to a few hundred lines. */
  static List<String> codesIn(List<String> lines) {
    return lines.stream().filter(line -> CODE.matcher(line).matches()).toList();
  }
}
