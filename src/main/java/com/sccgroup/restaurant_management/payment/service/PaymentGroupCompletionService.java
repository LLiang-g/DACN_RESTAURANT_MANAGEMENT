package com.sccgroup.restaurant_management.payment.service;

import com.sccgroup.restaurant_management.common.realtime.RealtimeEventPublisher;
import com.sccgroup.restaurant_management.domain.entity.billing.InvoiceStatus;
import com.sccgroup.restaurant_management.domain.repository.billing.InvoiceRepository;
import com.sccgroup.restaurant_management.domain.repository.billing.PaymentGroupMemberRepository;
import com.sccgroup.restaurant_management.domain.repository.billing.PaymentGroupRepository;
import java.util.Map;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** Completes groups inside the READ_COMMITTED receipt transaction that owns the invoice lock. */
@Service
public class PaymentGroupCompletionService {

    private final PaymentGroupRepository groups;
    private final PaymentGroupMemberRepository members;
    private final InvoiceRepository invoices;
    private final RealtimeEventPublisher events;

    public PaymentGroupCompletionService(
        PaymentGroupRepository groups,
        PaymentGroupMemberRepository members,
        InvoiceRepository invoices,
        RealtimeEventPublisher events
    ) {
        this.groups = groups;
        this.members = members;
        this.invoices = invoices;
        this.events = events;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void closeIfPaid(Long invoiceId) {
        // Scalar discovery does not put stale PaymentGroup entities into the persistence context.
        for (String id : members.activeGroups(invoiceId).stream().distinct().sorted().toList()) {
            var group = groups
                .lock(id)
                .orElseThrow(() -> new IllegalStateException("Missing payment group " + id));
            if (!"ACTIVE".equals(group.getStatus())) continue;
            var ids = members.invoiceIds(id);
            // Never acquire another invoice lock here: simultaneous receipts may own different invoices.
            // READ_COMMITTED + the group lock make the last receipt see earlier committed payments.
            // Scalar queries also flush the current receipt's PAID status before checking membership.
            boolean allPaid =
                !ids.isEmpty() &&
                ids
                    .stream()
                    .allMatch(
                        memberId ->
                            invoices.findStatusById(memberId).orElse(null) == InvoiceStatus.PAID
                    );
            if (allPaid) {
                group.close();
                events.publishAfterCommit(
                    "/topic/pos",
                    Map.of("type", "PAYMENT_GROUP_CHANGED", "groupId", id)
                );
            }
        }
    }
}
