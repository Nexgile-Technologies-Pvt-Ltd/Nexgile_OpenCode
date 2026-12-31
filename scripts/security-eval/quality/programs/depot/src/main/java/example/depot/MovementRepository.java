package example.depot;

import java.time.Instant;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface MovementRepository extends JpaRepository<Movement, Long> {
  List<Movement> findByArticleId(Long articleId);

  @Query("select coalesce(sum(m.pieces), 0) from Movement m where m.articleId = :articleId")
  long stockOf(Long articleId);

  @Query("select m.articleId as articleId, sum(m.pieces) as pieces from Movement m where m.articleId in :ids group by m.articleId")
  List<Stock> stockOfAll(List<Long> ids);

  @Query(value = "select * from movements where date(moved_at) = date(:day) order by id limit 500", nativeQuery = true)
  List<Movement> ofDay(Instant day);

  interface Stock {
    Long getArticleId();
    long getPieces();
  }
}
