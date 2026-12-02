package com.sccgroup.restaurant_management.domain.repository.order;

import com.sccgroup.restaurant_management.domain.entity.order.OrderCombo;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface OrderComboRepository extends JpaRepository<OrderCombo, Long> {
    @Query(
        "select oc from OrderCombo oc join fetch oc.combo join fetch oc.order o where o.invoice.id in :invoiceIds"
    )
    List<OrderCombo> findForInvoiceHistory(
        @Param("invoiceIds") java.util.Collection<Long> invoiceIds
    );

    @Query(
        "select oc from OrderCombo oc join fetch oc.combo where oc.order.invoice.id = :invoiceId"
    )
    List<OrderCombo> findByInvoiceId(@Param("invoiceId") Long invoiceId);

    List<OrderCombo> findByOrderIdIn(List<Long> orderIds);

    @Query("select oc from OrderCombo oc join fetch oc.combo where oc.order.id in :orderIds")
    List<OrderCombo> findByOrderIdInWithCombo(@Param("orderIds") List<Long> orderIds);
}
