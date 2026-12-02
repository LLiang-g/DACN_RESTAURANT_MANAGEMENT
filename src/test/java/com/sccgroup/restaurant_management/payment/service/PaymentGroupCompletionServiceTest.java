package com.sccgroup.restaurant_management.payment.service;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.sccgroup.restaurant_management.common.realtime.RealtimeEventPublisher;
import com.sccgroup.restaurant_management.domain.entity.billing.*;
import com.sccgroup.restaurant_management.domain.repository.billing.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.locks.ReentrantLock;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class PaymentGroupCompletionServiceTest {

    final PaymentGroupRepository groups = mock(PaymentGroupRepository.class);
    final PaymentGroupMemberRepository members = mock(PaymentGroupMemberRepository.class);
    final InvoiceRepository invoices = mock(InvoiceRepository.class);
    final RealtimeEventPublisher events = mock(RealtimeEventPublisher.class);
    final PaymentGroup group = spy(new PaymentGroup("group", 10L));
    final PaymentGroupCompletionService service = new PaymentGroupCompletionService(
        groups,
        members,
        invoices,
        events
    );

    @BeforeEach
    void setup() {
        when(members.activeGroups(anyLong())).thenReturn(List.of("group"));
        when(groups.lock("group")).thenReturn(Optional.of(group));
        when(members.invoiceIds("group")).thenReturn(List.of(1L, 2L));
    }

    @Test
    void leavesGroupOpenWhenAnotherInvoiceIsUnpaid() {
        when(invoices.findStatusById(1L)).thenReturn(Optional.of(InvoiceStatus.PAID));
        when(invoices.findStatusById(2L)).thenReturn(Optional.of(InvoiceStatus.OPEN));
        service.closeIfPaid(1L);
        assertThat(group.getStatus()).isEqualTo("ACTIVE");
        verifyNoInteractions(events);
        verify(invoices, never()).findByIdForUpdate(anyLong());
    }

    @Test
    void closesOnceAfterLockAndPublishesOnlyAfterCommit() {
        when(invoices.findStatusById(anyLong())).thenReturn(Optional.of(InvoiceStatus.PAID));
        service.closeIfPaid(1L);
        service.closeIfPaid(2L);
        assertThat(group.getStatus()).isEqualTo("CLOSED");
        verify(group, times(1)).close();
        var order = inOrder(groups, invoices);
        order.verify(groups).lock("group");
        order.verify(invoices).findStatusById(1L);
        order.verify(invoices).findStatusById(2L);
        verify(events, times(1)).publishAfterCommit(
            "/topic/pos",
            Map.of("type", "PAYMENT_GROUP_CHANGED", "groupId", "group")
        );
        verify(invoices, never()).findByIdForUpdate(anyLong());
    }

    @Test
    void cancellationObservedAfterWaitingForLockIsPreserved() {
        group.cancel();
        service.closeIfPaid(1L);
        assertThat(group.getStatus()).isEqualTo("CANCELLED");
        verifyNoInteractions(invoices, events);
    }

    @Test
    void emptyGroupIsNotMistakenForPaidGroup() {
        when(members.invoiceIds("group")).thenReturn(List.of());
        service.closeIfPaid(1L);
        assertThat(group.getStatus()).isEqualTo("ACTIVE");
        verifyNoInteractions(invoices, events);
    }

    @Test
    void missingMemberInvoiceDoesNotCloseGroup() {
        when(invoices.findStatusById(1L)).thenReturn(Optional.empty());
        service.closeIfPaid(1L);
        assertThat(group.getStatus()).isEqualTo("ACTIVE");
        verifyNoInteractions(events);
    }

    @Test
    void groupsAreLockedInStableOrderEvenWithRepeatedDiscovery() {
        when(members.activeGroups(1L)).thenReturn(List.of("z", "group", "z"));
        var other = new PaymentGroup("z", 10L);
        when(groups.lock("z")).thenReturn(Optional.of(other));
        when(invoices.findStatusById(1L)).thenReturn(Optional.of(InvoiceStatus.OPEN));
        service.closeIfPaid(1L);
        var order = inOrder(groups);
        order.verify(groups).lock("group");
        order.verify(groups).lock("z");
        verify(groups, times(1)).lock("z");
    }

    @Test
    void concurrentReceiptsSerializeOnGroupAndLastReceiptClosesIt() throws Exception {
        // Model READ_COMMITTED visibility and transaction-held group lock; this is not a MySQL integration test.
        var committed = new ConcurrentHashMap<Long, InvoiceStatus>();
        committed.put(1L, InvoiceStatus.OPEN);
        committed.put(2L, InvoiceStatus.OPEN);
        var ownInvoice = new ThreadLocal<Long>();
        var groupLock = new ReentrantLock();
        when(groups.lock("group")).thenAnswer(call -> {
            groupLock.lock();
            return Optional.of(group);
        });
        when(invoices.findStatusById(anyLong())).thenAnswer(call -> {
            Long id = call.getArgument(0);
            return Optional.of(
                id.equals(ownInvoice.get()) ? InvoiceStatus.PAID : committed.get(id)
            );
        });
        var ready = new CountDownLatch(2);
        var start = new CountDownLatch(1);
        var pool = Executors.newFixedThreadPool(2);
        try {
            var jobs = new ArrayList<Future<?>>();
            for (long id = 1; id <= 2; id++) {
                final long current = id;
                jobs.add(
                    pool.submit(() -> {
                        ownInvoice.set(current);
                        ready.countDown();
                        try {
                            if (!start.await(5, TimeUnit.SECONDS)) throw new AssertionError(
                                "Start timeout"
                            );
                            service.closeIfPaid(current);
                            // Commit the invoice before releasing its group lock, as the DB transaction does.
                            committed.put(current, InvoiceStatus.PAID);
                        } catch (InterruptedException ex) {
                            Thread.currentThread().interrupt();
                            throw new RuntimeException(ex);
                        } finally {
                            if (groupLock.isHeldByCurrentThread()) groupLock.unlock();
                            ownInvoice.remove();
                        }
                    })
                );
            }
            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            start.countDown();
            for (var job : jobs) job.get(5, TimeUnit.SECONDS);
            assertThat(group.getStatus()).isEqualTo("CLOSED");
            verify(group, times(1)).close();
            verify(invoices, never()).findByIdForUpdate(anyLong());
        } finally {
            start.countDown();
            pool.shutdownNow();
        }
    }
}
