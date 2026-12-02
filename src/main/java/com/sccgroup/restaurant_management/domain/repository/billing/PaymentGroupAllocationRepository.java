package com.sccgroup.restaurant_management.domain.repository.billing;

import com.sccgroup.restaurant_management.domain.entity.billing.PaymentGroupAllocation;
import java.util.*;
import org.springframework.data.jpa.repository.*;

public interface PaymentGroupAllocationRepository
    extends JpaRepository<PaymentGroupAllocation, Long>
{
    List<PaymentGroupAllocation> findByTransactionIdOrderByInvoiceIdAsc(Long transactionId);
}
