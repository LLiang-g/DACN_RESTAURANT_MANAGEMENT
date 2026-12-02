package com.sccgroup.restaurant_management.payment.service;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.sccgroup.restaurant_management.common.exception.ConflictException;
import com.sccgroup.restaurant_management.common.exception.ResourceNotFoundException;
import com.sccgroup.restaurant_management.common.realtime.RealtimeEventPublisher;
import com.sccgroup.restaurant_management.common.security.AppUserPrincipal;
import com.sccgroup.restaurant_management.domain.entity.billing.*;
import com.sccgroup.restaurant_management.domain.entity.floor.*;
import com.sccgroup.restaurant_management.domain.repository.account.ActivityLogRepository;
import com.sccgroup.restaurant_management.domain.repository.billing.*;
import com.sccgroup.restaurant_management.domain.repository.order.*;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.test.util.ReflectionTestUtils;

class CollectionVerificationTest {

    final InvoiceRepository invoices = mock(InvoiceRepository.class);
    final PaymentTransactionRepository transactions = mock(PaymentTransactionRepository.class);
    final CollectionEntryRepository entries = mock(CollectionEntryRepository.class);
    final CollectionCaseRepository cases = mock(CollectionCaseRepository.class);
    final ActivityLogRepository logs = mock(ActivityLogRepository.class);
    final RealtimeEventPublisher events = mock(RealtimeEventPublisher.class);
    final AppUserPrincipal receptionist = new AppUserPrincipal(
        10L,
        "test-pos",
        "",
        "STAFF",
        "RECEPTIONIST"
    );
    final AppUserPrincipal admin = new AppUserPrincipal(11L, "test-admin", "", "STAFF", "ADMIN");
    final List<CollectionEntry> stored = new ArrayList<>();
    final List<CollectionCase> storedCases = new ArrayList<>();
    CollectionService service;
    Invoice invoice;
    CollectionEntry evidence;

    @BeforeEach
    void setup() {
        service = new CollectionService(
            invoices,
            transactions,
            entries,
            cases,
            mock(OrderItemRepository.class),
            mock(OrderComboRepository.class),
            logs,
            events,
            mock(PaymentGroupMemberRepository.class),
            mock(PaymentGroupCompletionService.class)
        );
        RestaurantTable table = new RestaurantTable("1", "B01", TableStatus.SERVING);
        ReflectionTestUtils.setField(table, "id", 1L);
        invoice = new Invoice(table, InvoiceStatus.OPEN, LocalDateTime.now());
        ReflectionTestUtils.setField(invoice, "id", 7L);
        invoice.setCollectionTotal(new BigDecimal("159000"));
        evidence = entry(20L, "BANK", false);
        stored.add(evidence);
        when(invoices.findByIdForUpdate(7L)).thenReturn(Optional.of(invoice));
        when(invoices.findById(7L)).thenReturn(Optional.of(invoice));
        when(entries.findById(20L)).thenReturn(Optional.of(evidence));
        when(entries.findByInvoiceIdOrderByIdAsc(7L)).thenAnswer(x -> stored);
        when(cases.forInvoice(7L)).thenAnswer(x -> storedCases);
        when(cases.save(any(CollectionCase.class))).thenAnswer(x -> {
            CollectionCase c = x.getArgument(0);
            storedCases.add(c);
            return c;
        });
    }

    CollectionEntry entry(long id, String source, boolean verified) {
        CollectionEntry e = new CollectionEntry(
            invoice,
            "TEST:" + id,
            source,
            new BigDecimal("159000"),
            null,
            null,
            "BANK-REF-" + id,
            null,
            "Test receipt",
            10L,
            verified
        );
        ReflectionTestUtils.setField(e, "id", id);
        return e;
    }

    @Test
    void repeatVerificationCountsMoneyAndAuditOnlyOnce() {
        var first = service.verify(7L, 20L, true, false, receptionist);
        LocalDateTime paidAt = invoice.getPaidAt();
        var retry = service.verify(7L, 20L, true, false, receptionist);
        assertThat(first.received()).isEqualByComparingTo("159000");
        assertThat(retry.received()).isEqualByComparingTo("159000");
        assertThat(retry.remaining()).isZero();
        assertThat(invoice.getStatus()).isEqualTo(InvoiceStatus.PAID);
        assertThat(invoice.getPaidAt()).isEqualTo(paidAt);
        verify(invoices, times(2)).findByIdForUpdate(7L);
        verify(logs, times(1)).save(any());
        verify(cases, never()).save(any());
    }

    @Test
    void repeatDiscardDoesNotReceiveMoneyAndCannotBeVerifiedLater() {
        service.verify(7L, 20L, false, true, receptionist);
        var retry = service.verify(7L, 20L, false, true, receptionist);
        assertThat(retry.received()).isZero();
        assertThat(evidence.getStatus()).isEqualTo("VOID");
        assertThatThrownBy(() -> service.verify(7L, 20L, true, false, receptionist)).isInstanceOf(
            ConflictException.class
        );
        verify(logs, times(1)).save(any());
    }

    @Test
    void receivedMoneyCannotBeDiscarded() {
        service.verify(7L, 20L, true, false, receptionist);
        assertThatThrownBy(() -> service.verify(7L, 20L, false, true, receptionist)).isInstanceOf(
            ConflictException.class
        );
        assertThat(evidence.getStatus()).isEqualTo("VERIFIED");
    }

    @Test
    void lateEvidenceAfterSettlementCreatesOnlyOneRefundCase() {
        stored.add(entry(21L, "BANK", true));
        invoice.setStatus(InvoiceStatus.PAID);
        invoice.setPaidAt(LocalDateTime.of(2026, 1, 1, 12, 0));
        service.verify(7L, 20L, true, false, receptionist);
        var retry = service.verify(7L, 20L, true, false, receptionist);
        assertThat(retry.received()).isEqualByComparingTo("318000");
        assertThat(retry.remaining()).isZero();
        assertThat(retry.excess()).isEqualByComparingTo("159000");
        assertThat(invoice.getPaidAt()).isEqualTo(LocalDateTime.of(2026, 1, 1, 12, 0));
        verify(cases, times(1)).save(any());
    }

    @Test
    void cannotVerifyAnEntryFromAnotherInvoice() {
        Invoice other = new Invoice(invoice.getTable(), InvoiceStatus.OPEN, LocalDateTime.now());
        ReflectionTestUtils.setField(other, "id", 8L);
        ReflectionTestUtils.setField(evidence, "invoice", other);
        assertThatThrownBy(() -> service.verify(7L, 20L, true, false, receptionist)).isInstanceOf(
            ResourceNotFoundException.class
        );
        assertThat(evidence.getStatus()).isEqualTo("EVIDENCE");
    }

    @Test
    void anonymousAndKitchenCannotVerifyOrListEvidence() {
        AppUserPrincipal kitchen = new AppUserPrincipal(12L, "kitchen", "", "KITCHEN", "KITCHEN");
        assertThatThrownBy(() -> service.verify(7L, 20L, true, false, null)).isInstanceOf(
            AccessDeniedException.class
        );
        assertThatThrownBy(() -> service.verify(7L, 20L, true, false, kitchen)).isInstanceOf(
            AccessDeniedException.class
        );
        assertThatThrownBy(() -> service.pendingEvidence(kitchen, 0)).isInstanceOf(
            AccessDeniedException.class
        );
        verify(invoices, never()).findByIdForUpdate(anyLong());
    }

    @Test
    void receptionistCannotInvokeAnyRefundOrReviewAction() {
        for (String action : List.of("match", "additional", "start", "complete")) {
            assertThatThrownBy(() ->
                service.caseAction(
                    30L,
                    action,
                    new CollectionService.CaseAction("REF-1", "Checked receipt", true),
                    receptionist
                )
            ).isInstanceOf(AccessDeniedException.class);
        }
        verify(invoices, never()).findByIdForUpdate(anyLong());
    }

    @Test
    void completedRefundCanBeListedAndRepeatedWithoutChangingMoney() {
        CollectionCase c = new CollectionCase(
            evidence,
            new BigDecimal("159000"),
            false,
            "Excess receipt"
        );
        ReflectionTestUtils.setField(c, "id", 30L);
        when(cases.invoiceId(30L)).thenReturn(Optional.of(7L));
        when(cases.findById(30L)).thenReturn(Optional.of(c));
        service.caseAction(30L, "start", null, admin);
        var request = new CollectionService.CaseAction("REFUND-30", "Returned to customer", true);
        service.caseAction(30L, "complete", request, admin);
        service.caseAction(30L, "complete", request, admin);
        when(cases.byStatuses(eq(List.of("RESOLVED", "COMPLETED")), any())).thenReturn(List.of(c));
        var history = service.caseList(receptionist, 0, "closed");
        assertThat(history).hasSize(1);
        assertThat(history.getFirst().status()).isEqualTo("COMPLETED");
        assertThat(history.getFirst().refundReference()).isEqualTo("REFUND-30");
        assertThat(history.getFirst().completionNote()).isEqualTo("Returned to customer");
        assertThat(service.summary(7L).received()).isZero();
        verify(logs, times(2)).save(any());
        assertThatThrownBy(() ->
            service.caseAction(
                30L,
                "complete",
                new CollectionService.CaseAction("DIFFERENT", "Other receipt", true),
                admin
            )
        ).isInstanceOf(ConflictException.class);
    }
}
