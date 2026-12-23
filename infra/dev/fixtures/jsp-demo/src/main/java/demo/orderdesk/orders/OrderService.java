package demo.orderdesk.orders;

import java.util.List;

public class OrderService {
    private final OrderStore store;
    private final Mails mails;

    public OrderService(OrderStore store, Mails mails) {
        this.store = store;
        this.mails = mails;
    }

    public List<Order> find(String text) {
        return store.find(text == null ? "" : text.trim());
    }

    public Order get(long id) {
        return store.get(id);
    }

    /** Sets the order to approved and tells the person who asked for it. */
    public void approve(long id, String comment) {
        Order order = store.get(id);
        order.setStatus("APPROVED");
        order.setComment(comment);
        store.save(order);
        mails.send(order.getRequestedBy(), "mail/order-approved.ftl", order);
    }
}
