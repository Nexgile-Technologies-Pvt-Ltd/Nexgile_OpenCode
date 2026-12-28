package life.harbour.portal;

import java.util.List;

/** Who gets the money. */
public class BeneficiaryRules {

    public void check(Contract contract, List<Beneficiary> wanted) {
        int total = 0;
        for (Beneficiary one : wanted) {
            total += one.getShare();
        }
        if (total != 100) {
            throw new RefusedException("The shares have to be 100 percent together.");
        }
        if (wanted.size() > 5) {
            throw new RefusedException("At most five people can be named.");
        }
        if (contract.getBeneficiary().isFixed() && !contract.getBeneficiary().hasAgreed()) {
            throw new RefusedException("The person named today has to agree in writing.");
        }
    }

    boolean needsSignature(Beneficiary one, Customer customer) {
        return !one.isMarriedTo(customer) && one.getShare() > 50;
    }

    /** Without anybody named: the wife or husband, then the children, then the parents. */
    Heir nextInLine(Customer customer) {
        if (customer.getSpouse() != null) return customer.getSpouse();
        if (!customer.getChildren().isEmpty()) return Heir.inEqualParts(customer.getChildren());
        return Heir.inEqualParts(customer.getParents());
    }
}
