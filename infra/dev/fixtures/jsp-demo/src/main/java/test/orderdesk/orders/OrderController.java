package test.orderdesk.orders;

import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.RequestParam;

@Controller
@RequestMapping("/orders")
public class OrderController {
    private final OrderService orders;

    public OrderController(OrderService orders) {
        this.orders = orders;
    }

    @RequestMapping(method = RequestMethod.GET)
    public String list(@RequestParam(required = false) String text, Model model) {
        model.addAttribute("orders", orders.find(text));
        return "orders/list";
    }

    @RequestMapping(value = "/{id}/approve", method = RequestMethod.GET)
    public String review(@PathVariable long id, Model model) {
        model.addAttribute("order", orders.get(id));
        return "orders/approve";
    }

    @RequestMapping(value = "/{id}/approve", method = RequestMethod.POST)
    public String approve(@PathVariable long id, @RequestParam String comment) {
        orders.approve(id, comment);
        return "redirect:/orders";
    }
}
