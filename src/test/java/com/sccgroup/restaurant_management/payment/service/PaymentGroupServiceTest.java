package com.sccgroup.restaurant_management.payment.service;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.sccgroup.restaurant_management.common.exception.*;
import com.sccgroup.restaurant_management.common.realtime.RealtimeEventPublisher;
import com.sccgroup.restaurant_management.common.security.AppUserPrincipal;
import com.sccgroup.restaurant_management.domain.entity.billing.*;
import com.sccgroup.restaurant_management.domain.entity.floor.*;
import com.sccgroup.restaurant_management.domain.repository.account.ActivityLogRepository;
import com.sccgroup.restaurant_management.domain.repository.billing.*;
import com.sccgroup.restaurant_management.domain.repository.order.*;
import com.sccgroup.restaurant_management.payment.provider.*;
import com.sccgroup.restaurant_management.pos.service.PosInvoiceService;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.test.util.ReflectionTestUtils;

class PaymentGroupServiceTest {

    final String groupId = "e2c5dc5c-38bb-46e6-b129-ef008deee231";
    final AppUserPrincipal actor = new AppUserPrincipal(
        10L,
        "cashier",
        "",
        "STAFF",
        "RECEPTIONIST"
    );
    final InvoiceRepository invoices = mock(InvoiceRepository.class);
    final PaymentTransactionRepository txs = mock(PaymentTransactionRepository.class);
    final PaymentGroupRepository groups = mock(PaymentGroupRepository.class);
    final PaymentGroupMemberRepository members = mock(PaymentGroupMemberRepository.class);
    final PaymentGroupAllocationRepository allocations = mock(
        PaymentGroupAllocationRepository.class
    );
    final CollectionEntryRepository entries = mock(CollectionEntryRepository.class);
    final CollectionCaseRepository cases = mock(CollectionCaseRepository.class);
    final Map<Long, Invoice> bills = new HashMap<>();
    final Map<String, PaymentTransaction> payments = new LinkedHashMap<>();
    final List<CollectionEntry> receipts = new ArrayList<>();
    final List<CollectionCase> refunds = new ArrayList<>();
    final List<PaymentGroupAllocation> parts = new ArrayList<>();
    PaymentGroup group;
    PaymentGroupService service;
    PaymentService paymentService;
    CollectionService collection;

    @BeforeEach
    void setup() {
        group = new PaymentGroup(groupId, 10L);
        for (long id = 1; id <= 2; id++) {
            var table = new RestaurantTable("1", "B0" + id, TableStatus.SERVING);
            ReflectionTestUtils.setField(table, "id", id);
            var bill = new Invoice(table, InvoiceStatus.OPEN, LocalDateTime.now());
            ReflectionTestUtils.setField(bill, "id", id);
            bill.setCollectionTotal(new BigDecimal(id == 1 ? "100000" : "200000"));
            bills.put(id, bill);
        }
        when(invoices.findById(anyLong())).thenAnswer(c ->
            Optional.ofNullable(bills.get(c.getArgument(0)))
        );
        when(invoices.findByIdForUpdate(anyLong())).thenAnswer(c ->
            Optional.ofNullable(bills.get(c.getArgument(0)))
        );
        when(invoices.findStatusById(anyLong())).thenAnswer(c ->
            Optional.ofNullable(bills.get(c.getArgument(0))).map(Invoice::getStatus)
        );
        when(invoices.getReferenceById(anyLong())).thenAnswer(c -> bills.get(c.getArgument(0)));
        when(groups.findById(groupId)).thenAnswer(c -> Optional.of(group));
        when(groups.lock(groupId)).thenAnswer(c -> Optional.of(group));
        when(members.invoiceIds(groupId)).thenReturn(List.of(1L, 2L));
        when(members.existsByInvoiceId(anyLong())).thenReturn(true);
        when(members.activeGroups(anyLong())).thenAnswer(c ->
            "ACTIVE".equals(group.getStatus()) ? List.of(groupId) : List.of()
        );
        when(entries.findByInvoiceIdOrderByIdAsc(anyLong())).thenAnswer(c ->
            receipts
                .stream()
                .filter(e -> e.getInvoice().getId().equals(c.getArgument(0)))
                .toList()
        );
        when(entries.findBySourceKey(anyString())).thenAnswer(c ->
            receipts
                .stream()
                .filter(e -> e.getSourceKey().equals(c.getArgument(0)))
                .findFirst()
        );
        when(entries.saveAndFlush(any())).thenAnswer(c -> {
            CollectionEntry e = c.getArgument(0);
            ReflectionTestUtils.setField(e, "id", (long) receipts.size() + 1);
            receipts.add(e);
            return e;
        });
        when(cases.forInvoice(anyLong())).thenAnswer(c ->
            refunds
                .stream()
                .filter(x -> x.getEntry().getInvoice().getId().equals(c.getArgument(0)))
                .toList()
        );
        when(cases.save(any())).thenAnswer(c -> {
            CollectionCase x = c.getArgument(0);
            refunds.add(x);
            return x;
        });
        when(txs.saveAndFlush(any())).thenAnswer(c -> {
            PaymentTransaction t = c.getArgument(0);
            ReflectionTestUtils.setField(t, "id", (long) payments.size() + 1);
            payments.put(t.getTxnRef(), t);
            return t;
        });
        when(txs.findByTxnRefForUpdate(anyString())).thenAnswer(c ->
            Optional.ofNullable(payments.get(c.getArgument(0)))
        );
        when(txs.findGroupIdByTxnRef(anyString())).thenAnswer(c ->
            Optional.ofNullable(payments.get(c.getArgument(0))).map(
                PaymentTransaction::getPaymentGroupId
            )
        );
        when(txs.findInvoiceIdByTxnRef(anyString())).thenAnswer(c ->
            Optional.ofNullable(payments.get(c.getArgument(0))).map(t -> t.getInvoice().getId())
        );
        when(txs.findByGroupRequestKey(anyString())).thenAnswer(c ->
            payments
                .values()
                .stream()
                .filter(t -> Objects.equals(t.getGroupRequestKey(), c.getArgument(0)))
                .findFirst()
        );
        when(txs.findByPaymentGroupIdOrderByIdDesc(groupId)).thenAnswer(c ->
            payments
                .values()
                .stream()
                .filter(t -> groupId.equals(t.getPaymentGroupId()))
                .sorted(Comparator.comparing(PaymentTransaction::getId).reversed())
                .toList()
        );
        when(allocations.save(any())).thenAnswer(c -> {
            PaymentGroupAllocation a = c.getArgument(0);
            parts.add(a);
            return a;
        });
        when(allocations.findByTransactionIdOrderByInvoiceIdAsc(anyLong())).thenAnswer(c ->
            parts
                .stream()
                .filter(a -> {
                    var t = (PaymentTransaction) ReflectionTestUtils.getField(a, "transaction");
                    return t.getId().equals(c.getArgument(0));
                })
                .toList()
        );
        var events = mock(RealtimeEventPublisher.class);
        collection = new CollectionService(
            invoices,
            txs,
            entries,
            cases,
            mock(OrderItemRepository.class),
            mock(OrderComboRepository.class),
            mock(ActivityLogRepository.class),
            events,
            members,
            new PaymentGroupCompletionService(groups, members, invoices, events)
        );
        PaymentProvider provider = mock(PaymentProvider.class);
        when(provider.type()).thenReturn(PaymentProviderType.VNPAY);
        when(provider.initiate(any(), anyString())).thenReturn(
            new PaymentInitResult("https://example.test/pay", LocalDateTime.now().plusSeconds(90))
        );
        service = new PaymentGroupService(
            groups,
            members,
            allocations,
            invoices,
            txs,
            collection,
            events,
            List.of(provider)
        );
        paymentService = new PaymentService(
            mock(PosInvoiceService.class),
            invoices,
            txs,
            List.of(provider),
            collection,
            service
        );
    }

    PaymentTransaction qr() {
        service.qr(
            groupId,
            new PaymentGroupService.Qr(UUID.randomUUID().toString()),
            "127.0.0.1",
            actor
        );
        return payments
            .values()
            .stream()
            .filter(t -> t.getPaymentGroupId() != null)
            .reduce((a, b) -> b)
            .orElseThrow();
    }

    @Test
    void cashAllocatesOnlyRemainingAndReturnsChangeOnce() {
        String key = UUID.randomUUID().toString();
        var result = service.cash(
            groupId,
            new PaymentGroupService.Cash(key, new BigDecimal("500000")),
            actor
        );
        assertThat(result.remaining()).isZero();
        assertThat(result.cashChange()).isEqualByComparingTo("200000");
        assertThat(receipts).hasSize(2);
        assertThat(
            receipts
                .stream()
                .map(CollectionEntry::getTender)
                .reduce(BigDecimal.ZERO, BigDecimal::add)
        ).isEqualByComparingTo("500000");
        service.cash(groupId, new PaymentGroupService.Cash(key, new BigDecimal("500000")), actor);
        assertThat(receipts).hasSize(2);
        assertThat(bills.values()).allMatch(i -> i.getStatus() == InvoiceStatus.PAID);
    }

    @Test
    void insufficientCashAndDifferentRetryDoNotCollect() {
        assertThatThrownBy(() ->
            service.cash(
                groupId,
                new PaymentGroupService.Cash(UUID.randomUUID().toString(), BigDecimal.ONE),
                actor
            )
        ).isInstanceOf(BusinessException.class);
        assertThat(receipts).isEmpty();
        String key = UUID.randomUUID().toString();
        service.cash(groupId, new PaymentGroupService.Cash(key, new BigDecimal("300000")), actor);
        assertThatThrownBy(() ->
            service.cash(
                groupId,
                new PaymentGroupService.Cash(key, new BigDecimal("400000")),
                actor
            )
        ).isInstanceOf(ConflictException.class);
        assertThat(receipts).hasSize(2);
    }

    @Test
    void duplicateProviderResultAllocatesExactlyOnceAndLocksAscending() {
        var tx = qr();
        clearInvocations(invoices);
        paymentService.applyResult(tx.getTxnRef(), tx.getAmount(), true, "VN-1");
        var order = inOrder(invoices);
        order.verify(invoices).findByIdForUpdate(1L);
        order.verify(invoices).findByIdForUpdate(2L);
        paymentService.applyResult(tx.getTxnRef(), tx.getAmount(), true, "VN-1");
        assertThat(receipts).hasSize(2);
        assertThat(refunds).isEmpty();
        assertThat(group.getStatus()).isEqualTo("CLOSED");
    }

    @Test
    void wrongAmountCannotSettleAnyInvoice() {
        var tx = qr();
        assertThatThrownBy(() ->
            paymentService.applyResult(tx.getTxnRef(), BigDecimal.ONE, true, "VN-1")
        ).isInstanceOf(BusinessException.class);
        assertThat(receipts).isEmpty();
        assertThat(tx.getStatus()).isEqualTo(PaymentTransactionStatus.PENDING);
    }

    @Test
    void oldIndividualQrAfterGroupCashCreatesRefundWithoutChangingPaidAt() {
        service.cash(
            groupId,
            new PaymentGroupService.Cash(UUID.randomUUID().toString(), new BigDecimal("300000")),
            actor
        );
        var paid = bills.get(1L).getPaidAt();
        var old = new PaymentTransaction(
            bills.get(1L),
            PaymentProviderType.VNPAY,
            "OLD-QR",
            new BigDecimal("100000")
        );
        payments.put(old.getTxnRef(), old);
        paymentService.applyResult(old.getTxnRef(), old.getAmount(), true, "VN-OLD");
        assertThat(refunds).hasSize(1);
        assertThat(refunds.getFirst().getAmount()).isEqualByComparingTo("100000");
        assertThat(bills.get(1L).getPaidAt()).isEqualTo(paid);
        paymentService.applyResult(old.getTxnRef(), old.getAmount(), true, "VN-OLD");
        assertThat(refunds).hasSize(1);
    }

    @Test
    void groupQrAfterCashCreatesRefundForEveryAllocation() {
        var tx = qr();
        service.cash(
            groupId,
            new PaymentGroupService.Cash(UUID.randomUUID().toString(), new BigDecimal("300000")),
            actor
        );
        paymentService.applyResult(tx.getTxnRef(), tx.getAmount(), true, "VN-LATE");
        assertThat(refunds).hasSize(2);
        assertThat(
            refunds.stream().map(CollectionCase::getAmount).reduce(BigDecimal.ZERO, BigDecimal::add)
        ).isEqualByComparingTo("300000");
        assertThat(receipts).hasSize(4);
    }

    @Test
    void cancelDoesNotDiscardIssuedQr() {
        var tx = qr();
        service.cancel(groupId, actor);
        paymentService.applyResult(tx.getTxnRef(), tx.getAmount(), true, "VN-AFTER-CANCEL");
        assertThat(receipts).hasSize(2);
        assertThat(bills.values()).allMatch(i -> i.getStatus() == InvoiceStatus.PAID);
    }

    @Test
    void activeGroupBlocksSingleInvoiceReceiptsAndSecondGroup() {
        assertThatThrownBy(() -> collection.prepare(bills.get(1L))).isInstanceOf(
            ConflictException.class
        );
        assertThatThrownBy(() ->
            service.create(
                new PaymentGroupService.Create(UUID.randomUUID().toString(), List.of(2L, 1L)),
                actor
            )
        ).isInstanceOf(ConflictException.class);
        assertThat(receipts).isEmpty();
    }

    @Test
    void qrRetryResumesExistingUrlWithoutNewTransaction() {
        String key = UUID.randomUUID().toString();
        service.qr(groupId, new PaymentGroupService.Qr(key), "127.0.0.1", actor);
        service.qr(groupId, new PaymentGroupService.Qr(key), "127.0.0.1", actor);
        assertThatThrownBy(() ->
            service.qr(
                groupId,
                new PaymentGroupService.Qr(UUID.randomUUID().toString()),
                "127.0.0.1",
                actor
            )
        ).isInstanceOf(ConflictException.class);
        assertThat(payments).hasSize(1);
        assertThat(parts).hasSize(2);
    }

    @Test
    void priorPartialReceiptOnlyCollectsRemaining() {
        var partial = new CollectionEntry(
            bills.get(1L),
            "PARTIAL",
            "CASH",
            new BigDecimal("40000"),
            new BigDecimal("40000"),
            BigDecimal.ZERO,
            "PRIOR",
            null,
            "Prior receipt",
            10L,
            true
        );
        receipts.add(partial);
        var tx = qr();
        assertThat(tx.getAmount()).isEqualByComparingTo("260000");
        assertThat(parts.getFirst().getAmount()).isEqualByComparingTo("60000");
        paymentService.applyResult(tx.getTxnRef(), tx.getAmount(), true, "VN-PART");
        assertThat(refunds).isEmpty();
        assertThat(bills.values()).allMatch(i -> i.getStatus() == InvoiceStatus.PAID);
    }

    @Test
    void individualQrArrivingBeforeGroupQrDoesNotMoveItsOverpaymentToOtherBill() {
        var tx = qr();
        var old = new PaymentTransaction(
            bills.get(1L),
            PaymentProviderType.VNPAY,
            "INDIVIDUAL",
            new BigDecimal("100000")
        );
        payments.put(old.getTxnRef(), old);
        paymentService.applyResult(old.getTxnRef(), old.getAmount(), true, "VN-OLD");
        paymentService.applyResult(tx.getTxnRef(), tx.getAmount(), true, "VN-GROUP");
        assertThat(refunds).hasSize(1);
        assertThat(refunds.getFirst().getEntry().getInvoice().getId()).isEqualTo(1L);
        assertThat(refunds.getFirst().getAmount()).isEqualByComparingTo("100000");
        assertThat(collection.summary(2L).received()).isEqualByComparingTo("200000");
    }

    @Test
    void expiredQrCanBeReplacedButBothSuccessesAreRecorded() {
        var first = qr();
        first.setPaymentLink(first.getPayUrl(), LocalDateTime.now().minusSeconds(1));
        var second = qr();
        assertThat(payments).hasSize(2);
        paymentService.applyResult(second.getTxnRef(), second.getAmount(), true, "VN-NEW");
        paymentService.applyResult(first.getTxnRef(), first.getAmount(), true, "VN-OLD");
        assertThat(refunds).hasSize(2);
        assertThat(receipts).hasSize(4);
    }

    @Test
    void separateQrReceiptsCloseStoredGroupOnlyWhenEveryInvoiceIsPaid() {
        var first = new PaymentTransaction(
            bills.get(1L),
            PaymentProviderType.VNPAY,
            "SEPARATE-1",
            new BigDecimal("100000")
        );
        var second = new PaymentTransaction(
            bills.get(2L),
            PaymentProviderType.VNPAY,
            "SEPARATE-2",
            new BigDecimal("200000")
        );
        payments.put(first.getTxnRef(), first);
        payments.put(second.getTxnRef(), second);
        paymentService.applyResult(first.getTxnRef(), first.getAmount(), true, "VN-1");
        assertThat(bills.get(1L).getStatus()).isEqualTo(InvoiceStatus.PAID);
        assertThat(group.getStatus()).isEqualTo("ACTIVE");
        paymentService.applyResult(second.getTxnRef(), second.getAmount(), true, "VN-2");
        assertThat(group.getStatus()).isEqualTo("CLOSED");
        assertThat(collection.summary(1L).activeGroupId()).isNull();
        assertThat(collection.summary(2L).activeGroupId()).isNull();
        paymentService.applyResult(second.getTxnRef(), second.getAmount(), true, "VN-2");
        assertThat(receipts).hasSize(2);
        assertThat(refunds).isEmpty();
    }

    @Test
    void separateQrReceiptsNeverReopenACancelledGroup() {
        group.cancel();
        for (long id = 1; id <= 2; id++) {
            var tx = new PaymentTransaction(
                bills.get(id),
                PaymentProviderType.VNPAY,
                "CANCELLED-SEPARATE-" + id,
                bills.get(id).getCollectionTotal()
            );
            payments.put(tx.getTxnRef(), tx);
            paymentService.applyResult(tx.getTxnRef(), tx.getAmount(), true, "VN-" + id);
        }
        assertThat(bills.values()).allMatch(i -> i.getStatus() == InvoiceStatus.PAID);
        assertThat(group.getStatus()).isEqualTo("CANCELLED");
    }
}
