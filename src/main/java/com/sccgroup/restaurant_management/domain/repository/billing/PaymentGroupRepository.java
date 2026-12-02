package com.sccgroup.restaurant_management.domain.repository.billing;

import com.sccgroup.restaurant_management.domain.entity.billing.PaymentGroup;
import jakarta.persistence.LockModeType;
import java.util.*;
import org.springframework.data.jpa.repository.*;

public interface PaymentGroupRepository extends JpaRepository<PaymentGroup, String> {
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select g from PaymentGroup g where g.id=:id")
    Optional<PaymentGroup> lock(String id);

    List<PaymentGroup> findTop50ByOrderByCreatedAtDesc();
    List<PaymentGroup> findByStatusOrderByCreatedAtDesc(String status);
}
