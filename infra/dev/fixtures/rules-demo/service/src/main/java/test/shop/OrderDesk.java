package test.shop;

/** Starts the approval of an order; what happens in it stands in processes/order-approval.bpmn. */
public class OrderDesk {
    private final ProcessEngine engine;
    private final DecisionService decisions;

    public OrderDesk(ProcessEngine engine, DecisionService decisions) {
        this.engine = engine;
        this.decisions = decisions;
    }

    public void place(Order order) {
        order.setDiscount(decisions.evaluate("discount", order));
        engine.start("orderApproval", order);
    }
}
