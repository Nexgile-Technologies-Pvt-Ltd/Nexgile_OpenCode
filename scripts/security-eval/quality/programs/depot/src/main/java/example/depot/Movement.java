package example.depot;

import jakarta.persistence.*;
import java.time.Instant;

/** Pieces that came in (more than 0) or went out (less than 0). */
@Entity
@Table(name = "movements")
public class Movement {
  @Id @GeneratedValue(strategy = GenerationType.IDENTITY) private Long id;
  @Column(name = "article_id") private Long articleId;
  private int pieces;
  private Instant movedAt;
  private String scanner;

  protected Movement() {}

  public Movement(Long articleId, int pieces, Instant movedAt, String scanner) {
    this.articleId = articleId;
    this.pieces = pieces;
    this.movedAt = movedAt;
    this.scanner = scanner;
  }

  public Long getArticleId() { return articleId; }
  public int getPieces() { return pieces; }
  public Instant getMovedAt() { return movedAt; }
  public String getScanner() { return scanner; }
}
