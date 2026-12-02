package com.sccgroup.restaurant_management.customer.service;

import com.sccgroup.restaurant_management.common.exception.BusinessException;
import com.sccgroup.restaurant_management.common.exception.ResourceNotFoundException;
import com.sccgroup.restaurant_management.customer.dto.InvoiceViewResponse;
import com.sccgroup.restaurant_management.domain.entity.billing.Invoice;
import com.sccgroup.restaurant_management.domain.entity.billing.InvoiceStatus;
import com.sccgroup.restaurant_management.domain.entity.floor.CallStaffStatus;
import com.sccgroup.restaurant_management.domain.entity.order.OrderCombo;
import com.sccgroup.restaurant_management.domain.entity.order.OrderItem;
import com.sccgroup.restaurant_management.domain.entity.order.OrderItemOption;
import com.sccgroup.restaurant_management.domain.entity.order.OrderItemStatus;
import com.sccgroup.restaurant_management.domain.repository.billing.InvoiceRepository;
import com.sccgroup.restaurant_management.domain.repository.floor.CallStaffRequestRepository;
import com.sccgroup.restaurant_management.domain.repository.floor.RestaurantTableRepository;
import com.sccgroup.restaurant_management.domain.repository.order.OrderComboRepository;
import com.sccgroup.restaurant_management.domain.repository.order.OrderItemOptionRepository;
import com.sccgroup.restaurant_management.domain.repository.order.OrderItemRepository;
import com.sccgroup.restaurant_management.domain.service.InvoiceTotalCalculator;
import com.sccgroup.restaurant_management.domain.service.TableEventPublisher;
import com.sccgroup.restaurant_management.kds.service.KdsEventPublisher;
import com.sccgroup.restaurant_management.payment.service.InvoiceMutationGuard;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

/** Xem lại hóa đơn đang mở của bàn và khách tự hủy món khi bếp chưa bấm "Nấu". */
@Service
public class CustomerInvoiceService {

    /** Ghi vào OrderItem.note khi khách tự hủy (schema không có trạng thái riêng, hủy = REJECTED + ghi chú này). */
    public static final String CUSTOMER_CANCEL_NOTE = "Khách tự hủy";

    /** Món không tính tiền: bị từ chối/hủy hoặc đã trả lại. */
    private static final Set<OrderItemStatus> INACTIVE = EnumSet.of(
        OrderItemStatus.REJECTED,
        OrderItemStatus.RETURNED
    );
    /** Chỉ hủy được khi bếp chưa bấm Nấu. */
    private static final Set<OrderItemStatus> CANCELLABLE = EnumSet.of(
        OrderItemStatus.PENDING,
        OrderItemStatus.CONFIRMED
    );

    private final RestaurantTableRepository tableRepository;
    private final InvoiceRepository invoiceRepository;
    private final OrderItemRepository orderItemRepository;
    private final OrderItemOptionRepository orderItemOptionRepository;
    private final OrderComboRepository orderComboRepository;
    private final CallStaffRequestRepository callStaffRequestRepository;
    private final TableEventPublisher tableEventPublisher;
    private final KdsEventPublisher kdsEventPublisher;
    private final InvoiceMutationGuard invoiceMutationGuard;

    public CustomerInvoiceService(
        RestaurantTableRepository tableRepository,
        InvoiceRepository invoiceRepository,
        OrderItemRepository orderItemRepository,
        OrderItemOptionRepository orderItemOptionRepository,
        OrderComboRepository orderComboRepository,
        CallStaffRequestRepository callStaffRequestRepository,
        TableEventPublisher tableEventPublisher,
        KdsEventPublisher kdsEventPublisher,
        InvoiceMutationGuard invoiceMutationGuard
    ) {
        this.invoiceMutationGuard = invoiceMutationGuard;
        this.tableEventPublisher = tableEventPublisher;
        this.kdsEventPublisher = kdsEventPublisher;
        this.tableRepository = tableRepository;
        this.invoiceRepository = invoiceRepository;
        this.orderItemRepository = orderItemRepository;
        this.orderItemOptionRepository = orderItemOptionRepository;
        this.orderComboRepository = orderComboRepository;
        this.callStaffRequestRepository = callStaffRequestRepository;
    }

    @Transactional(readOnly = true)
    public InvoiceViewResponse getInvoice(Long tableId) {
        var table = tableRepository
            .findById(tableId)
            .orElseThrow(() -> new ResourceNotFoundException("Table not found: " + tableId));
        boolean callPending = callStaffRequestRepository
            .findFirstByTableIdAndStatusOrderByCreatedAtDesc(tableId, CallStaffStatus.PENDING)
            .isPresent();

        // AVAILABLE ends visibility; never fall back to a historical paid invoice.
        Optional<Invoice> found =
            table.getStatus() ==
            com.sccgroup.restaurant_management.domain.entity.floor.TableStatus.SERVING
                ? invoiceRepository.findFirstByTableIdAndTableStatusOrderByIdDesc(
                      tableId,
                      com.sccgroup.restaurant_management.domain.entity.floor.TableStatus.SERVING
                  )
                : Optional.empty();
        if (
            found.isEmpty() ||
            (found.get().getStatus() != InvoiceStatus.OPEN &&
                found.get().getStatus() != InvoiceStatus.PAID)
        ) {
            return new InvoiceViewResponse(null, null, BigDecimal.ZERO, callPending, List.of());
        }
        Invoice invoice = found.get();

        List<OrderItem> items = orderItemRepository.findByInvoiceId(invoice.getId());
        List<OrderCombo> combos = orderComboRepository.findByInvoiceId(invoice.getId());

        Map<Long, List<String>> optionNames = new HashMap<>();
        if (!items.isEmpty()) {
            List<Long> itemIds = items.stream().map(OrderItem::getId).toList();
            for (OrderItemOption orderItemOption : orderItemOptionRepository.findByOrderItemIdIn(
                itemIds
            )) {
                optionNames
                    .computeIfAbsent(orderItemOption.getOrderItem().getId(), key ->
                        new ArrayList<>()
                    )
                    .add(orderItemOption.getOption().getName());
            }
        }

        // Combo còn hiệu lực nếu còn ít nhất một món con chưa bị hủy/từ chối
        Set<Long> activeComboIds = new HashSet<>();
        for (OrderItem orderItem : items) {
            if (orderItem.getOrderCombo() != null && !INACTIVE.contains(orderItem.getStatus())) {
                activeComboIds.add(orderItem.getOrderCombo().getId());
            }
        }

        Map<Long, List<InvoiceViewResponse.ItemDto>> itemsByOrder = new LinkedHashMap<>();
        Map<Long, java.time.LocalDateTime> orderTimes = new HashMap<>();
        BigDecimal total =
            invoice.getStatus() == InvoiceStatus.PAID && invoice.getCollectionTotal() != null
                ? invoice.getCollectionTotal()
                : InvoiceTotalCalculator.previewTotal(items, combos);
        for (OrderItem orderItem : items) {
            Long orderId = orderItem.getOrder().getId();
            orderTimes.put(orderId, orderItem.getOrder().getCreatedAt());
            itemsByOrder
                .computeIfAbsent(orderId, key -> new ArrayList<>())
                .add(
                    new InvoiceViewResponse.ItemDto(
                        orderItem.getId(),
                        orderItem.getFood().getId(),
                        orderItem.getFood().getName(),
                        orderItem.getQuantity(),
                        orderItem.getUnitPrice(),
                        orderItem.getStatus(),
                        orderItem.getNote(),
                        orderItem.getStatus() == OrderItemStatus.REJECTED &&
                            CUSTOMER_CANCEL_NOTE.equals(orderItem.getNote()),
                        orderItem.getStartedCookingAt(),
                        orderItem.getFood().getEstimatedCookingTime(),
                        remainingCookingSeconds(orderItem),
                        orderItem.getOrderCombo() == null
                            ? null
                            : orderItem.getOrderCombo().getId(),
                        optionNames.getOrDefault(orderItem.getId(), List.of()),
                        invoice.getStatus() == InvoiceStatus.OPEN &&
                            CANCELLABLE.contains(orderItem.getStatus())
                    )
                );
        }

        Map<Long, List<InvoiceViewResponse.ComboDto>> combosByOrder = new HashMap<>();
        for (OrderCombo orderCombo : combos) {
            boolean active = activeComboIds.contains(orderCombo.getId());
            combosByOrder
                .computeIfAbsent(orderCombo.getOrder().getId(), key -> new ArrayList<>())
                .add(
                    new InvoiceViewResponse.ComboDto(
                        orderCombo.getId(),
                        orderCombo.getCombo().getId(),
                        orderCombo.getCombo().getName(),
                        orderCombo.getQuantity(),
                        orderCombo.getComboPrice(),
                        active,
                        InvoiceTotalCalculator.comboPreviewTotal(
                            orderCombo,
                            items
                                .stream()
                                .filter(
                                    item ->
                                        item.getOrderCombo() != null &&
                                        item.getOrderCombo().getId().equals(orderCombo.getId())
                                )
                                .toList()
                        )
                    )
                );
        }

        List<InvoiceViewResponse.OrderDto> orders = new ArrayList<>();
        itemsByOrder.forEach((orderId, list) ->
            orders.add(
                new InvoiceViewResponse.OrderDto(
                    orderId,
                    orderTimes.get(orderId),
                    list,
                    combosByOrder.getOrDefault(orderId, List.of())
                )
            )
        );

        return new InvoiceViewResponse(
            invoice.getId(),
            invoice.getOpenedAt(),
            total,
            callPending,
            orders,
            invoice.getStatus().name(),
            invoice.getPaidAt()
        );
    }

    /**
     * Khách hủy một món khi bếp CHƯA bấm "Nấu" (PENDING hoặc CONFIRMED).
     * Món thuộc combo thì hủy cả combo (các món con còn hiệu lực), vì giá combo không chia lẻ được.
     * Trả về hóa đơn mới nhất để giao diện cập nhật.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public InvoiceViewResponse cancelItem(Long tableId, Long orderItemId) {
        Long itemTableId = orderItemRepository
            .findTableIdByItemId(orderItemId)
            .orElseThrow(() ->
                new ResourceNotFoundException("Không tìm thấy món với ID " + orderItemId)
            );
        if (!itemTableId.equals(tableId)) {
            throw new BusinessException("Món này không thuộc bàn của bạn");
        }

        // Lock order: table -> invoice -> items (ascending ID).
        tableRepository
            .findByIdForUpdate(tableId)
            .orElseThrow(() ->
                new ResourceNotFoundException("Không tìm thấy bàn với ID " + tableId)
            );

        Long invoiceId = orderItemRepository
            .findInvoiceIdByItemId(orderItemId)
            .orElseThrow(() ->
                new ResourceNotFoundException("Không tìm thấy món với ID " + orderItemId)
            );
        invoiceMutationGuard.lockForMutation(invoiceId);
        List<OrderItem> locked = orderItemRepository.findAllByIdForUpdate(List.of(orderItemId));
        if (locked.isEmpty()) throw new ResourceNotFoundException(
            "Không tìm thấy món với ID " + orderItemId
        );
        OrderItem item = locked.get(0);
        Invoice invoice = item.getOrder().getInvoice();
        if (invoice.getStatus() != InvoiceStatus.OPEN) {
            throw new BusinessException("Hóa đơn đã thanh toán, không thể hủy món");
        }
        assertCancellable(item);

        List<OrderItem> targets = locked;
        if (item.getOrderCombo() != null) {
            List<Long> siblingIds = orderItemRepository.findIdsByOrderComboId(
                item.getOrderCombo().getId()
            );
            targets = orderItemRepository.findAllByIdForUpdate(siblingIds);
            for (OrderItem targetItem : targets) {
                // thà từ chối cả combo còn hơn hủy một nửa
                if (!INACTIVE.contains(targetItem.getStatus())) assertCancellable(targetItem);
            }
        }
        for (OrderItem targetItem : targets) {
            if (INACTIVE.contains(targetItem.getStatus())) continue;
            targetItem.setStatus(OrderItemStatus.REJECTED);
            targetItem.setNote(CUSTOMER_CANCEL_NOTE);
        }

        // Hết món hợp lệ thì hóa đơn KHÔNG đóng ngay, bàn vẫn SERVING: InvoiceAutoCancelService sẽ hủy
        // hóa đơn và trả bàn sau khoảng chờ nếu vẫn không có Order mới.
        notifyCancelled(tableId);
        return getInvoice(tableId);
    }

    /**
     * Khách hủy cả một Order (đặc tả: hủy được bất cứ lúc nào miễn món chưa "đang nấu").
     * Chỉ hủy được khi MỌI món còn hiệu lực của Order đều là PENDING/CONFIRMED; nếu có món đã nấu thì từ chối cả đơn.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public InvoiceViewResponse cancelOrder(Long tableId, Long orderId) {
        List<Long> tableIds = orderItemRepository.findTableIdsByOrderId(orderId);
        if (tableIds.isEmpty()) {
            throw new ResourceNotFoundException("Không tìm thấy đơn với ID " + orderId);
        }
        if (!tableIds.get(0).equals(tableId)) {
            throw new BusinessException("Đơn này không thuộc bàn của bạn");
        }
        tableRepository
            .findByIdForUpdate(tableId)
            .orElseThrow(() ->
                new ResourceNotFoundException("Không tìm thấy bàn với ID " + tableId)
            );

        Long invoiceId = orderItemRepository
            .findInvoiceIdByOrderId(orderId)
            .orElseThrow(() ->
                new ResourceNotFoundException("Không tìm thấy đơn với ID " + orderId)
            );
        invoiceMutationGuard.lockForMutation(invoiceId);
        List<OrderItem> items = orderItemRepository.findByOrderIdForUpdate(orderId);
        if (items.isEmpty()) throw new ResourceNotFoundException(
            "Không tìm thấy món trong đơn " + orderId
        );
        if (items.get(0).getOrder().getInvoice().getStatus() != InvoiceStatus.OPEN) {
            throw new BusinessException("Hóa đơn đã thanh toán, không thể hủy đơn");
        }
        List<OrderItem> active = items
            .stream()
            .filter(item -> !INACTIVE.contains(item.getStatus()))
            .toList();
        if (active.isEmpty()) {
            throw new BusinessException("Đơn này đã được hủy hoặc từ chối trước đó");
        }
        for (OrderItem item : active) {
            if (!CANCELLABLE.contains(item.getStatus())) {
                throw new BusinessException(
                    "Bếp đã bắt đầu chế biến một số món trong đơn này, không thể hủy cả đơn"
                );
            }
        }
        for (OrderItem item : active) {
            item.setStatus(OrderItemStatus.REJECTED);
            item.setNote(CUSTOMER_CANCEL_NOTE);
        }
        notifyCancelled(tableId);
        return getInvoice(tableId);
    }

    /** Báo lễ tân, khách và bếp tải lại dữ liệu sau khi khách hủy thành công. */
    private void notifyCancelled(Long tableId) {
        tableEventPublisher.publishPosEvent(
            TableEventPublisher.EVENT_ORDER_CANCELLED_BY_CUSTOMER,
            tableId
        );
        tableEventPublisher.publishTableChanged(tableId);
        kdsEventPublisher.publishChanged();
    }

    /**
     * Số giây còn lại của món đang nấu = thời gian chuẩn − thời gian đã nấu, kẹp trong [0, thời gian chuẩn].
     * Kẹp để dữ liệu giờ lệch (vd. nhập tay vào DB, lệch múi giờ) không làm khách thấy hàng trăm phút.
     */
    private Integer remainingCookingSeconds(OrderItem item) {
        Integer estimatedMinutes = item.getFood().getEstimatedCookingTime();
        if (
            item.getStatus() != OrderItemStatus.COOKING ||
            item.getStartedCookingAt() == null ||
            estimatedMinutes == null ||
            estimatedMinutes <= 0
        ) {
            return null;
        }
        long totalSeconds = estimatedMinutes * 60L;
        long elapsedSeconds = java.time.Duration.between(
            item.getStartedCookingAt(),
            LocalDateTime.now()
        ).getSeconds();
        long remaining = totalSeconds - Math.max(0, elapsedSeconds);
        return (int) Math.max(0, Math.min(totalSeconds, remaining));
    }

    private void assertCancellable(OrderItem item) {
        if (item.getStatus() == OrderItemStatus.REJECTED) {
            throw new BusinessException("Món này đã bị hủy hoặc từ chối trước đó");
        }
        if (!CANCELLABLE.contains(item.getStatus())) {
            throw new BusinessException("Bếp đã bắt đầu chế biến món này, không thể hủy");
        }
    }
}
