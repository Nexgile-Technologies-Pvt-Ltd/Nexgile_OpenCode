package example.depot;

import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface ArticleRepository extends JpaRepository<Article, Long> {
  Optional<Article> findByCode(String code);

  List<Article> findTop200ByHallOrderByCode(int hall);

  @Query("select a from Article a join fetch a.supplier where a.hall = :hall and a.code > :after order by a.code limit 100")
  List<Article> pageWithSupplier(int hall, String after);
}
