package example.depot;

import jakarta.persistence.*;

@Entity
@Table(name = "suppliers")
public class Supplier {
  @Id @GeneratedValue(strategy = GenerationType.IDENTITY) private Long id;
  private String name;
  private String mail;

  public Long getId() { return id; }
  public String getName() { return name; }
  public String getMail() { return mail; }
}
