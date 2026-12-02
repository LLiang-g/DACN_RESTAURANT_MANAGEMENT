package com.sccgroup.restaurant_management.domain.repository.billing;

import com.sccgroup.restaurant_management.domain.entity.billing.PaymentGroupMember;
import java.util.*;
import org.springframework.data.jpa.repository.*;

public interface PaymentGroupMemberRepository extends JpaRepository<PaymentGroupMember, Long> {
    @Query(
        "select m.invoice.id from PaymentGroupMember m where m.group.id=:id order by m.invoice.id"
    )
    List<Long> invoiceIds(String id);

    boolean existsByInvoiceId(Long invoiceId);

    @Query(
        "select m.group.id from PaymentGroupMember m where m.invoice.id=:invoiceId and m.group.status='ACTIVE'"
    )
    List<String> activeGroups(Long invoiceId);
}
