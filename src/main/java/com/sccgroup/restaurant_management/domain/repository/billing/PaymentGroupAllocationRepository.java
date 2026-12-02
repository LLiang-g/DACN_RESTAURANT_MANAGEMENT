package com.sccgroup.restaurant_management.domain.repository.billing;
import com.sccgroup.restaurant_management.domain.entity.billing.PaymentGroupAllocation;
import org.springframework.data.jpa.repository.*;
import java.util.*;
public interface PaymentGroupAllocationRepository extends JpaRepository<PaymentGroupAllocation,Long>{
 List<PaymentGroupAllocation> findByTransactionIdOrderByInvoiceIdAsc(Long transactionId);
}
