package example.depot;

import jakarta.persistence.*;

@Entity
@Table(name = "articles")
public class Article {
  @Id @GeneratedValue(strategy = GenerationType.IDENTITY) private Long id;
  @Column(unique = true, nullable = false) private String code;
  private String name;
  private int hall;
  private int leastPieces;
  @ManyToOne(fetch = FetchType.LAZY) private Supplier supplier;

  public Long getId() { return id; }
  public String getCode() { return code; }
  public String getName() { return name; }
  public int getHall() { return hall; }
  public int getLeastPieces() { return leastPieces; }
  public Supplier getSupplier() { return supplier; }
}
