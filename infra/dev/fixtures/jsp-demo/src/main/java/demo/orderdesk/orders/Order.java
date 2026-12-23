package demo.orderdesk.orders;

import java.math.BigDecimal;

public class Order {
    private long id;
    private String requestedBy;
    private BigDecimal total;
    private String status = "OPEN";
    private String comment;

    public long getId() { return id; }
    public String getRequestedBy() { return requestedBy; }
    public BigDecimal getTotal() { return total; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public String getComment() { return comment; }
    public void setComment(String comment) { this.comment = comment; }
}
