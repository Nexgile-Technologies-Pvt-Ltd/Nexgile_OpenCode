package example.parcels;

import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;

@Entity
public class Parcel {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    public Long id;
    public String sender;
    public String receiver;
    public String address;
    public String town;
    public int grams;
    public int priceCents;
    public boolean paid;
    public String status = "created";
    public String note;
}
