package com.sccgroup.restaurant_management.pos.service;

import com.sccgroup.restaurant_management.common.exception.BusinessException;
import com.sccgroup.restaurant_management.common.exception.ConflictException;
import com.sccgroup.restaurant_management.common.exception.ResourceNotFoundException;
import com.sccgroup.restaurant_management.common.realtime.InvoiceStatusEvent;
import com.sccgroup.restaurant_management.common.realtime.RealtimeEventPublisher;
import com.sccgroup.restaurant_management.domain.entity.billing.Invoice;
import com.sccgroup.restaurant_management.domain.entity.billing.InvoiceStatus;
import com.sccgroup.restaurant_management.domain.entity.billing.PaymentMethod;
import com.sccgroup.restaurant_management.domain.entity.billing.PaymentTransactionStatus;
import com.sccgroup.restaurant_management.domain.entity.floor.RestaurantTable;
import com.sccgroup.restaurant_management.domain.entity.order.Order;
import com.sccgroup.restaurant_management.domain.entity.order.OrderCombo;
import com.sccgroup.restaurant_management.domain.entity.order.OrderItem;
import com.sccgroup.restaurant_management.domain.entity.order.OrderItemStatus;
import com.sccgroup.restaurant_management.domain.repository.billing.InvoiceRepository;
import com.sccgroup.restaurant_management.domain.repository.billing.PaymentTransactionRepository;
import com.sccgroup.restaurant_management.domain.repository.order.OrderComboRepository;
import com.sccgroup.restaurant_management.domain.repository.order.OrderItemRepository;
import com.sccgroup.restaurant_management.domain.repository.order.OrderRepository;
import com.sccgroup.restaurant_management.domain.service.InvoiceTotalCalculator;
import com.sccgroup.restaurant_management.pos.dto.*;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class PosInvoiceService {

    private final com.sccgroup.restaurant_management.payment.service.CollectionService collection;
    private final com.sccgroup.restaurant_management.payment.service.InvoiceMutationGuard mutationGuard;
    private final InvoiceRepository invoiceRepository;
    private final PaymentTransactionRepository paymentTransactionRepository;
    private final OrderRepository orderRepository;
    private final OrderItemRepository orderItemRepository;
    private final RealtimeEventPublisher realtimeEventPublisher;
    private final TableReleaseService tableReleaseService;
    private final OrderComboRepository orderComboRepository;
    private static final String INVOICE_CANCEL_NOTE = "Hóa đơn bị hủy";

    public PosInvoiceService(
        InvoiceRepository invoiceRepository,
        OrderRepository orderRepository,
        OrderItemRepository orderItemRepository,
        OrderComboRepository orderComboRepository,
        RealtimeEventPublisher realtimeEventPublisher,
        TableReleaseService tableReleaseService,
        PaymentTransactionRepository paymentTransactionRepository,
        com.sccgroup.restaurant_management.payment.service.CollectionService collection,
        com.sccgroup.restaurant_management.payment.service.InvoiceMutationGuard mutationGuard
    ) {
        this.collection = collection;
        this.mutationGuard = mutationGuard;
        this.invoiceRepository = invoiceRepository;
        this.paymentTransactionRepository = paymentTransactionRepository;
        this.orderRepository = orderRepository;
        this.orderItemRepository = orderItemRepository;
        this.orderComboRepository = orderComboRepository;
        this.realtimeEventPublisher = realtimeEventPublisher;
        this.tableReleaseService = tableReleaseService;
    }

    @Transactional(readOnly = true)
    public InvoiceDetailResponse getInvoiceDetail(Long invoiceId) {
        Invoice invoice = invoiceRepository
            .findByIdWithTable(invoiceId)
            .orElseThrow(() ->
                new ResourceNotFoundException("Không tìm thấy hóa đơn với id = " + invoiceId)
            );

        List<OrderItem> items = loadInvoiceItems(invoiceId);
        List<OrderCombo> combos = loadInvoiceCombos(invoiceId);
        Map<Long, List<OrderItem>> childrenByComboId = groupByComboId(items);

        List<InvoiceItemResponse> itemDtos = items
            .stream()
            .filter(oi -> oi.getOrderCombo() == null) // chỉ món lẻ, món trong combo nằm trong 'combos'
            .map(oi ->
                new InvoiceItemResponse(
                    oi.getId(),
                    oi.getFood().getName(),
                    oi.getQuantity(),
                    oi.getUnitPrice(),
                    oi.getUnitPrice().multiply(BigDecimal.valueOf(oi.getQuantity())),
                    oi.getStatus().name()
                )
            )
            .toList();

        List<InvoiceComboResponse> comboDtos = combos
            .stream()
            .map(combo ->
                toComboResponse(combo, childrenByComboId.getOrDefault(combo.getId(), List.of()))
            )
            .toList();

        RestaurantTable table = invoice.getTable();

        return new InvoiceDetailResponse(
            invoice.getId(),
            table.getId(),
            table.getTableNumber(),
            table.getFloor(),
            invoice.getStatus().name(),
            itemDtos,
            comboDtos,
            invoice.getCollectionTotal() != null && collection.hasEntries(invoiceId)
                ? invoice.getCollectionTotal()
                : calculateTotal(items, combos),
            invoice.getPaymentMethod() != null ? invoice.getPaymentMethod().name() : null,
            invoice.getAmountReceived(),
            invoice.getChangeAmount(),
            invoice.getBankTransactionRef(),
            invoice.getPaidAt(),
            receivedAmount(invoice),
            collection.summary(invoiceId)
        );
    }

    private Invoice lockOpenInvoiceOrThrow(Long invoiceId) {
        Invoice invoice = invoiceRepository
            .findByIdForUpdate(invoiceId)
            .orElseThrow(() -> new ResourceNotFoundException("Không tìm thấy hóa đơn"));
        if (invoice.getStatus() != InvoiceStatus.OPEN) {
            throw new ConflictException("INVOICE_NOT_OPEN", "Hóa đơn không còn ở trạng thái mở");
        }
        return invoice;
    }

    /** Kiểm tra hóa đơn có thể thanh toán, trả về tổng tiền hiện tại. Gọi lúc tạo giao dịch. */
    @Transactional(isolation = org.springframework.transaction.annotation.Isolation.READ_COMMITTED)
    public BigDecimal preparePayment(Long invoiceId) {
        lockOpenInvoiceOrThrow(invoiceId);
        List<OrderItem> items = loadInvoiceItems(invoiceId);
        if (items.stream().anyMatch(oi -> oi.getStatus() == OrderItemStatus.PENDING)) {
            throw new BusinessException(
                "INVOICE_HAS_PENDING_ITEMS",
                "Hóa đơn còn món chưa được duyệt, phải duyệt hoặc từ chối trước khi thanh toán"
            );
        }
        return calculateTotal(items, loadInvoiceCombos(invoiceId));
    }

    /** Đóng hóa đơn khi đối tác báo tiền đã về. */
    @Transactional(isolation = org.springframework.transaction.annotation.Isolation.READ_COMMITTED)
    public void markPaidOnline(Long invoiceId, String providerRef, BigDecimal paidAmount) {
        Invoice invoice = lockOpenInvoiceOrThrow(invoiceId);

        // Tổng tiền có thể đã đổi từ lúc tạo giao dịch (vd: lễ tân trả một món). Không đóng hóa đơn nếu lệch.
        BigDecimal currentTotal = calculateTotal(
            loadInvoiceItems(invoiceId),
            loadInvoiceCombos(invoiceId)
        );
        if (currentTotal.compareTo(paidAmount) != 0) {
            throw new ConflictException(
                "INVOICE_TOTAL_CHANGED",
                "Tổng tiền hóa đơn đã thay đổi so với số tiền đã thanh toán"
            );
        }

        invoice.setPaymentMethod(PaymentMethod.BANK_TRANSFER);
        invoice.setBankTransactionRef(providerRef);
        invoice.setStatus(InvoiceStatus.PAID);
        invoice.setPaidAt(LocalDateTime.now());
        invoiceRepository.save(invoice);

        realtimeEventPublisher.publishAfterCommit(
            "/topic/pos",
            new InvoiceStatusEvent(
                invoice.getId(),
                invoice.getTable().getId(),
                invoice.getStatus().name()
            )
        );
    }

    @Transactional(isolation = org.springframework.transaction.annotation.Isolation.READ_COMMITTED)
    public void pay(Long invoiceId, PayRequest request) {
        Invoice invoice = lockOpenInvoiceOrThrow(invoiceId);
        if (collection.hasEntries(invoiceId)) throw new ConflictException(
            "USE_COLLECTION_WORKSPACE",
            "Hóa đơn đã có khoản ghi nhận; dùng khu vực Thanh toán linh hoạt để thu số còn lại"
        );
        // Same invoice lock as online create/callback: do not collect cash while a link is pending.
        if (
            !paymentTransactionRepository
                .findByInvoiceIdAndStatusIn(
                    invoiceId,
                    com.sccgroup.restaurant_management.payment.service.UnresolvedPayments.STATUSES
                )
                .isEmpty()
        ) {
            throw new ConflictException(
                "INVOICE_PAYMENT_PENDING",
                "Hóa đơn đang chờ thanh toán online. Vui lòng hoàn tất hoặc đối soát giao dịch trước khi thu tiền mặt."
            );
        }

        List<OrderItem> items = loadInvoiceItems(invoiceId);
        List<OrderCombo> combos = loadInvoiceCombos(invoiceId);

        if (items.stream().anyMatch(oi -> oi.getStatus() == OrderItemStatus.PENDING)) {
            throw new BusinessException(
                "INVOICE_HAS_PENDING_ITEMS",
                "Hóa đơn còn món chưa được duyệt, phải duyệt hoặc từ chối trước khi thanh toán"
            );
        }

        BigDecimal total = calculateTotal(items, combos);

        if (request.paymentMethod() == PaymentMethod.CASH) {
            if (request.amountReceived() == null || request.amountReceived().compareTo(total) < 0) {
                throw new BusinessException(
                    "AMOUNT_RECEIVED_INSUFFICIENT",
                    "Số tiền khách đưa nhỏ hơn tổng tiền hóa đơn"
                );
            }
            invoice.setAmountReceived(request.amountReceived());
            invoice.setChangeAmount(request.amountReceived().subtract(total));
        } else {
            throw new BusinessException(
                "USE_ONLINE_PAYMENT",
                "Chuyển khoản phải thanh toán qua cổng online, không nhập tay mã giao dịch"
            );
        }

        invoice.setPaymentMethod(request.paymentMethod());
        invoice.setStatus(InvoiceStatus.PAID);
        invoice.setPaidAt(LocalDateTime.now());
        invoiceRepository.save(invoice);

        realtimeEventPublisher.publishAfterCommit(
            "/topic/pos",
            new InvoiceStatusEvent(
                invoice.getId(),
                invoice.getTable().getId(),
                invoice.getStatus().name()
            )
        );
    }

    @Transactional(isolation = org.springframework.transaction.annotation.Isolation.READ_COMMITTED)
    public void cancel(Long invoiceId) {
        tableReleaseService.lockTableForInvoice(invoiceId);
        Invoice invoice = mutationGuard.lockForMutation(invoiceId);
        List<OrderItem> items = orderItemRepository.findAllByIdForUpdate(
            loadInvoiceItems(invoiceId).stream().map(OrderItem::getId).toList()
        );

        boolean hasCommittedItem = items.stream().anyMatch(
            oi ->
                switch (oi.getStatus()) {
                    case COOKING, DONE, SERVED, RETURNED -> true;
                    case PENDING, CONFIRMED, REJECTED -> false;
                }
        );
        if (hasCommittedItem) {
            throw new BusinessException(
                "INVOICE_HAS_COOKED_ITEMS",
                "Hóa đơn đã có món được đưa xuống bếp nấu hoặc đã phục vụ, không thể hủy"
            );
        }

        boolean kdsNeedsRefresh = false;
        for (OrderItem item : items) {
            if (
                item.getStatus() == OrderItemStatus.PENDING ||
                item.getStatus() == OrderItemStatus.CONFIRMED
            ) {
                if (item.getStatus() == OrderItemStatus.CONFIRMED) {
                    kdsNeedsRefresh = true; // món này bếp đã thấy trên màn hình, cần báo gỡ xuống
                }
                item.setStatus(OrderItemStatus.REJECTED);
                item.setNote(INVOICE_CANCEL_NOTE);
                orderItemRepository.save(item);
            }
        }

        invoice.setStatus(InvoiceStatus.CANCELLED);
        invoice.setCancelledAt(LocalDateTime.now());
        invoiceRepository.save(invoice);

        realtimeEventPublisher.publishAfterCommit(
            "/topic/pos",
            new InvoiceStatusEvent(
                invoice.getId(),
                invoice.getTable().getId(),
                invoice.getStatus().name()
            )
        );

        if (kdsNeedsRefresh) {
            realtimeEventPublisher.publishAfterCommit("/topic/kds", Map.of("type", "CHANGED"));
        }

        tableReleaseService.releaseTableIfSettled(invoiceId);
    }

    private Invoice getOpenInvoiceOrThrow(Long invoiceId) {
        Invoice invoice = invoiceRepository
            .findByIdWithTable(invoiceId)
            .orElseThrow(() ->
                new ResourceNotFoundException("Không tìm thấy hóa đơn với id = " + invoiceId)
            );

        if (invoice.getStatus() != InvoiceStatus.OPEN) {
            throw new BusinessException(
                "INVOICE_ALREADY_PAID",
                "Hóa đơn này đã được thanh toán hoặc đã hủy trước đó"
            );
        }
        return invoice;
    }

    private BigDecimal receivedAmount(Invoice invoice) {
        if (invoice.getStatus() != InvoiceStatus.PAID) return null;
        var summary = collection.summary(invoice.getId());
        if (!summary.entries().isEmpty()) return summary.received().min(summary.total());
        if (invoice.getPaymentMethod() == PaymentMethod.CASH) {
            if (
                invoice.getAmountReceived() == null || invoice.getChangeAmount() == null
            ) return null;
            return invoice.getAmountReceived().subtract(invoice.getChangeAmount());
        }
        if (
            invoice.getPaymentMethod() == PaymentMethod.BANK_TRANSFER &&
            invoice.getBankTransactionRef() != null
        ) {
            return paymentTransactionRepository
                .findByTxnRef(invoice.getBankTransactionRef())
                .filter(
                    tx ->
                        tx.getStatus() == PaymentTransactionStatus.SUCCESS &&
                        tx.getInvoice().getId().equals(invoice.getId())
                )
                .map(
                    com.sccgroup.restaurant_management.domain.entity.billing.PaymentTransaction::getAmount
                )
                .orElse(null);
        }
        return null;
    }

    private List<OrderItem> loadInvoiceItems(Long invoiceId) {
        List<Order> orders = orderRepository.findByInvoiceId(invoiceId);
        if (orders.isEmpty()) return List.of();
        List<Long> orderIds = orders.stream().map(Order::getId).toList();
        return orderItemRepository.findByOrderIdInWithFood(orderIds);
    }

    private List<OrderCombo> loadInvoiceCombos(Long invoiceId) {
        List<Order> orders = orderRepository.findByInvoiceId(invoiceId);
        if (orders.isEmpty()) return List.of();
        List<Long> orderIds = orders.stream().map(Order::getId).toList();
        return orderComboRepository.findByOrderIdInWithCombo(orderIds);
    }

    private Map<Long, List<OrderItem>> groupByComboId(List<OrderItem> items) {
        return items
            .stream()
            .filter(oi -> oi.getOrderCombo() != null)
            .collect(Collectors.groupingBy(oi -> oi.getOrderCombo().getId()));
    }

    private InvoiceComboResponse toComboResponse(OrderCombo combo, List<OrderItem> children) {
        List<InvoiceComboItemResponse> childDtos = children
            .stream()
            .map(oi ->
                new InvoiceComboItemResponse(
                    oi.getId(),
                    oi.getFood().getName(),
                    oi.getQuantity(),
                    oi.getStatus().name()
                )
            )
            .toList();
        var amounts = InvoiceTotalCalculator.comboPreviewAmounts(combo, children);
        return new InvoiceComboResponse(
            combo.getId(),
            combo.getCombo().getName(),
            combo.getQuantity(),
            combo.getComboPrice(),
            amounts.lineTotal(),
            childDtos,
            amounts.baseTotal(),
            amounts.removedDeduction(),
            amounts.optionSurcharge()
        );
    }

    private BigDecimal calculateTotal(List<OrderItem> items, List<OrderCombo> combos) {
        return InvoiceTotalCalculator.confirmedTotal(items, combos);
    }
}
