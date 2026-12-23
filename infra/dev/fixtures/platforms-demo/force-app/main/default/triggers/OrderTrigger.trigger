trigger OrderTrigger on Order__c (before insert, before update) {
    for (Order__c order : Trigger.new) {
        if (order.Amount__c < 0) order.Amount__c.addError('An order cannot be negative');
    }
}
