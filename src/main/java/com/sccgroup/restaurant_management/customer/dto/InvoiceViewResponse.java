package com.sccgroup.restaurant_management.customer.dto;

import com.sccgroup.restaurant_management.domain.entity.order.OrderItemStatus;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

/**
 * Hóa đơn đang mở của bàn: mọi Order khách đã gọi + trạng thái từng món + tổng tạm tính.
 * Chưa gọi gì thì invoiceId = null và orders rỗng.
 * totalAmount bỏ qua món REJECTED (kể cả khách tự hủy) và RETURNED; combo chỉ tính khi còn ít nhất một món con hiệu lực.
 */
public record InvoiceViewResponse(
    Long invoiceId,
    LocalDateTime openedAt,
    BigDecimal totalAmount,
    boolean callStaffPending,
    List<OrderDto> orders,
    String status,
    LocalDateTime paidAt
) {
    public InvoiceViewResponse(
        Long invoiceId,
        LocalDateTime openedAt,
        BigDecimal totalAmount,
        boolean callStaffPending,
        List<OrderDto> orders
    ) {
        this(
            invoiceId,
            openedAt,
            totalAmount,
            callStaffPending,
            orders,
            invoiceId == null ? null : "OPEN",
            null
        );
    }

    public record OrderDto(
        Long orderId,
        LocalDateTime createdAt,
        List<ItemDto> items,
        List<ComboDto> combos
    ) {}

    /** cancellable = true khi món đang PENDING/CONFIRMED (bếp chưa bấm Nấu). */
    public record ItemDto(
        Long id,
        Long foodId,
        String foodName,
        Integer quantity,
        BigDecimal unitPrice,
        OrderItemStatus status,
        String note, // lý do từ chối / trả món
        boolean cancelledByCustomer, // REJECTED do chính khách hủy
        LocalDateTime startedCookingAt, // khác null khi đã vào bếp
        Integer estimatedCookingMinutes,
        Integer remainingCookingSeconds, // chỉ có khi đang nấu; tính theo đồng hồ server, luôn trong [0, thời gian chuẩn]
        Long comboOrderId,
        List<String> optionNames,
        boolean cancellable
    ) {}

    /** lineTotal is the adjusted whole-combo amount including active option surcharges. */
    public record ComboDto(
        Long id,
        Long comboId,
        String comboName,
        Integer quantity,
        BigDecimal comboPrice,
        boolean active,
        BigDecimal lineTotal
    ) {}
}
