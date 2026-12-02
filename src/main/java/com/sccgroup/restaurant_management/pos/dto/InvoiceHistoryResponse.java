package com.sccgroup.restaurant_management.pos.dto;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

public record InvoiceHistoryResponse(
    List<Row> content,
    int page,
    int size,
    long totalElements,
    int totalPages,
    boolean hasNext
) {
    public record Row(
        Long invoiceId,
        Long tableId,
        String tableNumber,
        String floor,
        String status,
        LocalDateTime openedAt,
        LocalDateTime paidAt,
        LocalDateTime cancelledAt,
        BigDecimal totalAmount,
        String paymentMethod
    ) {}
}
