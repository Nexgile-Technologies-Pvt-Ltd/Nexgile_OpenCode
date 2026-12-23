/**
 * What happens to an order after it was entered.
 */
public with sharing class OrderService {
    private static final Integer DAYS_TO_CANCEL = 14;

    @AuraEnabled
    public static void cancel(Id orderId) {
        Order__c order = [SELECT Id, CreatedDate, Status__c FROM Order__c WHERE Id = :orderId WITH SECURITY_ENFORCED];
        if (order.CreatedDate.date().daysBetween(Date.today()) > DAYS_TO_CANCEL) {
            throw new OrderException('An order can be cancelled for 14 days only');
        }
        order.Status__c = 'Cancelled';
        update order;
    }

    public class OrderException extends Exception {}
}
