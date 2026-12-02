package com.sccgroup.restaurant_management.payment.service;

import com.sccgroup.restaurant_management.common.exception.*;
import com.sccgroup.restaurant_management.common.realtime.RealtimeEventPublisher;
import com.sccgroup.restaurant_management.common.security.AppUserPrincipal;
import com.sccgroup.restaurant_management.domain.entity.billing.*;
import com.sccgroup.restaurant_management.domain.repository.billing.*;
import com.sccgroup.restaurant_management.payment.dto.PaymentResponse;
import com.sccgroup.restaurant_management.payment.provider.PaymentProvider;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.*;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;

@Service
@Transactional(isolation = Isolation.READ_COMMITTED)
public class PaymentGroupService {

    private final PaymentGroupRepository groups;
    private final PaymentGroupMemberRepository members;
    private final PaymentGroupAllocationRepository allocations;
    private final InvoiceRepository invoices;
    private final PaymentTransactionRepository transactions;
    private final CollectionService collection;
    private final RealtimeEventPublisher events;
    private final List<PaymentProvider> providers;

    public PaymentGroupService(
        PaymentGroupRepository groups,
        PaymentGroupMemberRepository members,
        PaymentGroupAllocationRepository allocations,
        InvoiceRepository invoices,
        PaymentTransactionRepository transactions,
        CollectionService collection,
        RealtimeEventPublisher events,
        List<PaymentProvider> providers
    ) {
        this.groups = groups;
        this.members = members;
        this.allocations = allocations;
        this.invoices = invoices;
        this.transactions = transactions;
        this.collection = collection;
        this.events = events;
        this.providers = providers;
    }

    public record Create(String requestKey, List<Long> invoiceIds) {}

    public record Cash(String requestKey, BigDecimal tender) {}

    public record Qr(String requestKey) {}

    public record Member(
        Long invoiceId,
        String tableNumber,
        String status,
        BigDecimal total,
        BigDecimal received,
        BigDecimal remaining
    ) {}

    public record View(
        String id,
        String status,
        LocalDateTime createdAt,
        List<Member> invoices,
        BigDecimal remaining,
        BigDecimal cashTender,
        BigDecimal cashChange,
        List<PaymentResponse> payments
    ) {}

    private void staff(AppUserPrincipal a) {
        if (
            a == null ||
            a.getAccountId() == null ||
            !"STAFF".equals(a.getAccountType()) ||
            !Set.of("ADMIN", "RECEPTIONIST").contains(a.getRole())
        ) throw new AccessDeniedException("Receptionist or admin required");
    }

    private String uuid(String value) {
        try {
            if (
                value == null || !UUID.fromString(value).toString().equalsIgnoreCase(value)
            ) throw new IllegalArgumentException();
            return value.toLowerCase(Locale.ROOT);
        } catch (IllegalArgumentException e) {
            throw new BusinessException("INVALID_REQUEST_KEY", "Mã yêu cầu phải là UUID");
        }
    }

    private BigDecimal money(BigDecimal n) {
        if (
            n == null ||
            n.signum() <= 0 ||
            n.scale() > 2 ||
            n.compareTo(new BigDecimal("9999999999.99")) > 0
        ) throw new BusinessException("INVALID_AMOUNT", "Số tiền không hợp lệ");
        return n;
    }

    private List<Long> ids(List<Long> values) {
        if (
            values == null ||
            values.size() < 2 ||
            values.size() > 20 ||
            values.stream().anyMatch(x -> x == null || x <= 0) ||
            values.stream().distinct().count() != values.size()
        ) throw new BusinessException(
            "INVALID_GROUP_INVOICES",
            "Chọn từ 2 đến 20 hóa đơn khác nhau"
        );
        return values.stream().sorted().toList();
    }

    private List<Invoice> lockInvoices(List<Long> ids) {
        return ids
            .stream()
            .map(id ->
                invoices
                    .findByIdForUpdate(id)
                    .orElseThrow(() ->
                        new ResourceNotFoundException("Không tìm thấy hóa đơn #" + id)
                    )
            )
            .toList();
    }

    private PaymentGroup lock(String id) {
        var ids = members.invoiceIds(id);
        if (ids.isEmpty()) throw new ResourceNotFoundException("Không tìm thấy nhóm thanh toán");
        lockInvoices(ids);
        return groups
            .lock(id)
            .orElseThrow(() -> new ResourceNotFoundException("Không tìm thấy nhóm thanh toán"));
    }

    private void active(PaymentGroup g) {
        if (!"ACTIVE".equals(g.getStatus())) throw new ConflictException(
            "GROUP_CLOSED",
            "Nhóm đã kết thúc; tải lại trước khi thao tác"
        );
    }

    private void changed(String id) {
        events.publishAfterCommit(
            "/topic/pos",
            Map.of("type", "PAYMENT_GROUP_CHANGED", "groupId", id)
        );
    }

    public View create(Create request, AppUserPrincipal actor) {
        staff(actor);
        if (request == null) throw new BusinessException("INVALID_GROUP", "Thiếu yêu cầu");
        String id = uuid(request.requestKey());
        var ids = ids(request.invoiceIds());
        var locked = lockInvoices(ids);
        var existing = groups.findById(id);
        if (existing.isPresent()) {
            if (!members.invoiceIds(id).equals(ids)) throw new ConflictException(
                "GROUP_RETRY_CONFLICT",
                "Mã yêu cầu đã dùng cho danh sách hóa đơn khác"
            );
            return view(existing.get());
        }
        // Invoice locks serialize overlapping groups and single-invoice receipts/provider callbacks.
        for (var i : locked) {
            if (!members.activeGroups(i.getId()).isEmpty()) throw new ConflictException(
                "INVOICE_IN_PAYMENT_GROUP",
                "Hóa đơn #" + i.getId() + " đã thuộc nhóm khác"
            );
            var s = collection.summary(i.getId());
            if (
                s
                    .entries()
                    .stream()
                    .anyMatch(e -> "EVIDENCE".equals(e.status()))
            ) throw new ConflictException(
                "GROUP_PENDING_EVIDENCE",
                "Xác minh hoặc loại minh chứng của hóa đơn #" + i.getId() + " trước khi gộp"
            );
            collection.prepare(i);
        }
        money(
            locked
                .stream()
                .map(i -> collection.summary(i.getId()).remaining())
                .reduce(BigDecimal.ZERO, BigDecimal::add)
        );
        var g = groups.saveAndFlush(new PaymentGroup(id, actor.getAccountId()));
        for (var i : locked) members.save(new PaymentGroupMember(g, i));
        members.flush();
        changed(id);
        return view(g);
    }

    @Transactional(readOnly = true)
    public List<View> list(AppUserPrincipal actor) {
        staff(actor);
        var result = new LinkedHashMap<String, PaymentGroup>();
        for (var g : groups.findByStatusOrderByCreatedAtDesc("ACTIVE")) result.put(g.getId(), g);
        for (var g : groups.findTop50ByOrderByCreatedAtDesc()) result.putIfAbsent(g.getId(), g);
        return result.values().stream().map(this::view).toList();
    }

    @Transactional(readOnly = true)
    public View get(String id, AppUserPrincipal actor) {
        staff(actor);
        return view(
            groups
                .findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Không tìm thấy nhóm thanh toán"))
        );
    }

    private List<Member> balances(PaymentGroup g) {
        return members
            .invoiceIds(g.getId())
            .stream()
            .map(id -> {
                var i = invoices.findById(id).orElseThrow();
                var s = collection.summary(id);
                return new Member(
                    id,
                    i.getTable().getTableNumber(),
                    i.getStatus().name(),
                    s.total(),
                    s.received(),
                    s.remaining()
                );
            })
            .toList();
    }

    private BigDecimal remaining(List<Member> rows) {
        return rows.stream().map(Member::remaining).reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    private boolean payable(PaymentGroup g, PaymentTransaction tx, List<Member> rows) {
        if (
            !"ACTIVE".equals(g.getStatus()) ||
            tx.getStatus() != PaymentTransactionStatus.PENDING ||
            tx.getExpiresAt() == null ||
            !tx.getExpiresAt().isAfter(LocalDateTime.now())
        ) return false;
        var parts = allocations.findByTransactionIdOrderByInvoiceIdAsc(tx.getId());
        return (
            !parts.isEmpty() &&
            parts
                .stream()
                .allMatch(a ->
                    rows
                        .stream()
                        .anyMatch(
                            m ->
                                m.invoiceId().equals(a.getInvoice().getId()) &&
                                "OPEN".equals(m.status()) &&
                                m.remaining().compareTo(a.getAmount()) == 0
                        )
                ) &&
            parts
                .stream()
                .map(PaymentGroupAllocation::getAmount)
                .reduce(BigDecimal.ZERO, BigDecimal::add)
                .compareTo(remaining(rows)) == 0
        );
    }

    private PaymentResponse response(PaymentGroup g, PaymentTransaction tx, List<Member> rows) {
        return new PaymentResponse(
            tx.getTxnRef(),
            tx.getProvider(),
            tx.getAmount(),
            tx.getStatus(),
            payable(g, tx, rows) ? tx.getPayUrl() : null,
            tx.getExpiresAt() == null
                ? null
                : tx
                      .getExpiresAt()
                      .atZone(ZoneId.of("Asia/Ho_Chi_Minh"))
                      .toOffsetDateTime()
                      .toString()
        );
    }

    private View view(PaymentGroup g) {
        var rows = balances(g);
        var due = remaining(rows);
        var status = "ACTIVE".equals(g.getStatus()) && due.signum() == 0 ? "CLOSED" : g.getStatus();
        var cashChange = members
            .invoiceIds(g.getId())
            .stream()
            .flatMap(id -> collection.summary(id).entries().stream())
            .filter(e -> ("GROUP:" + g.getId()).equals(e.reference()) && "CASH".equals(e.source()))
            .map(e -> e.changeDue() == null ? BigDecimal.ZERO : e.changeDue())
            .reduce(BigDecimal.ZERO, BigDecimal::add);
        return new View(
            g.getId(),
            status,
            g.getCreatedAt(),
            rows,
            due,
            g.getCashTender(),
            cashChange,
            transactions
                .findByPaymentGroupIdOrderByIdDesc(g.getId())
                .stream()
                .map(tx -> response(g, tx, rows))
                .toList()
        );
    }

    private void ready(PaymentGroup g) {
        active(g);
        for (var id : members.invoiceIds(g.getId()))
            if (
                collection
                    .summary(id)
                    .cases()
                    .stream()
                    .anyMatch(c -> "REVIEW".equals(c.status()))
            ) throw new ConflictException(
                "COLLECTION_REVIEW_REQUIRED",
                "Có hồ sơ cần đối chiếu; xử lý trước khi thu thêm"
            );
    }

    public View cash(String id, Cash request, AppUserPrincipal actor) {
        staff(actor);
        if (request == null) throw new BusinessException("INVALID_GROUP_CASH", "Thiếu yêu cầu");
        String key = uuid(request.requestKey());
        BigDecimal tender = money(request.tender());
        var g = lock(id);
        if (g.getCashRequestKey() != null) {
            if (
                !key.equals(g.getCashRequestKey()) || tender.compareTo(g.getCashTender()) != 0
            ) throw new ConflictException(
                "GROUP_CASH_ALREADY_RECEIVED",
                "Nhóm đã thu tiền mặt bằng yêu cầu khác"
            );
            return view(g);
        }
        ready(g);
        var rows = balances(g);
        var due = remaining(rows);
        if (due.signum() <= 0) throw new ConflictException(
            "NO_BALANCE_DUE",
            "Không còn số tiền cần thu"
        );
        if (tender.compareTo(due) < 0) throw new BusinessException(
            "GROUP_CASH_NOT_ENOUGH",
            "Bản đầu chỉ hỗ trợ thu đủ số còn thiếu của nhóm"
        );
        var change = tender.subtract(due);
        boolean first = true;
        for (var row : rows) {
            if (row.remaining().signum() == 0) continue;
            var i = invoices.findById(row.invoiceId()).orElseThrow();
            var back = first ? change : BigDecimal.ZERO;
            collection.receiveGroup(
                i,
                "GROUPCASH:" + id + ":" + i.getId(),
                "CASH",
                row.remaining(),
                row.remaining().add(back),
                back,
                "GROUP:" + id,
                null,
                actor
            );
            first = false;
        }
        g.cash(key, tender);
        changed(id);
        return view(g);
    }

    public View qr(String id, Qr request, String clientIp, AppUserPrincipal actor) {
        staff(actor);
        if (request == null) throw new BusinessException("INVALID_GROUP_QR", "Thiếu yêu cầu");
        String key = uuid(request.requestKey());
        var g = lock(id);
        var retry = transactions.findByGroupRequestKey(key);
        if (retry.isPresent()) {
            if (!id.equals(retry.get().getPaymentGroupId())) throw new ConflictException(
                "GROUP_RETRY_CONFLICT",
                "Mã yêu cầu đã dùng cho nhóm khác"
            );
            return view(g);
        }
        ready(g);
        var rows = balances(g);
        var due = remaining(rows);
        money(due);
        var prior = transactions.findByPaymentGroupIdOrderByIdDesc(id);
        if (prior.stream().anyMatch(t -> payable(g, t, rows))) throw new ConflictException(
            "GROUP_QR_EXISTS",
            "Đã có QR chung còn hiệu lực; tải lại nhóm để mở đúng mã"
        );
        var provider = providers
            .stream()
            .filter(p -> p.type() == PaymentProviderType.VNPAY)
            .findFirst()
            .orElseThrow(() ->
                new BusinessException("PAYMENT_PROVIDER_UNSUPPORTED", "VNPay chưa được bật")
            );
        var tx = new PaymentTransaction(
            invoices.getReferenceById(rows.getFirst().invoiceId()),
            PaymentProviderType.VNPAY,
            "GRP" + UUID.randomUUID().toString().replace("-", ""),
            due
        );
        tx.bindGroup(id, key);
        transactions.saveAndFlush(tx);
        for (var row : rows)
            if (row.remaining().signum() > 0) allocations.save(
                new PaymentGroupAllocation(
                    tx,
                    invoices.getReferenceById(row.invoiceId()),
                    row.remaining()
                )
            );
        allocations.flush();
        var init = provider.initiate(tx, clientIp);
        tx.setPaymentLink(init.payUrl(), init.expiresAt());
        changed(id);
        return view(g);
    }

    public View cancel(String id, AppUserPrincipal actor) {
        staff(actor);
        var g = lock(id);
        if ("ACTIVE".equals(g.getStatus())) {
            g.cancel();
            changed(id);
        }
        return view(g);
    }

    /** Used before any transaction lock, including QueryDR. Group membership is immutable. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void lockResultInvoices(String ref) {
        var group = transactions.findGroupIdByTxnRef(ref);
        if (group.isPresent()) {
            var ids = members.invoiceIds(group.get());
            if (ids.isEmpty()) throw new IllegalStateException("Missing payment group members");
            lockInvoices(ids);
        } else {
            Long id = transactions
                .findInvoiceIdByTxnRef(ref)
                .orElseThrow(() -> new ResourceNotFoundException("Không tìm thấy giao dịch"));
            lockInvoices(List.of(id));
        }
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void providerSuccess(PaymentTransaction tx, String no) {
        var parts = allocations.findByTransactionIdOrderByInvoiceIdAsc(tx.getId());
        if (
            parts.isEmpty() ||
            parts
                .stream()
                .map(PaymentGroupAllocation::getAmount)
                .reduce(BigDecimal.ZERO, BigDecimal::add)
                .compareTo(tx.getAmount()) != 0
        ) throw new IllegalStateException("Payment group allocation mismatch");
        for (var a : parts)
            collection.receiveGroup(
                a.getInvoice(),
                "VNPAY:" + tx.getTxnRef() + ":I" + a.getInvoice().getId(),
                "VNPAY",
                a.getAmount(),
                null,
                null,
                tx.getTxnRef(),
                no,
                null
            );
        var g = groups.findById(tx.getPaymentGroupId()).orElseThrow();
        if (remaining(balances(g)).signum() == 0 && "ACTIVE".equals(g.getStatus())) g.close();
        changed(g.getId());
    }
}
