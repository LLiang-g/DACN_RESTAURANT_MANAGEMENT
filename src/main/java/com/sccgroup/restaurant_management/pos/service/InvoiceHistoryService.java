package com.sccgroup.restaurant_management.pos.service;

import com.sccgroup.restaurant_management.common.exception.BusinessException;
import com.sccgroup.restaurant_management.common.security.AppUserPrincipal;
import com.sccgroup.restaurant_management.domain.entity.billing.Invoice;
import com.sccgroup.restaurant_management.domain.entity.billing.InvoiceStatus;
import com.sccgroup.restaurant_management.domain.entity.order.OrderCombo;
import com.sccgroup.restaurant_management.domain.entity.order.OrderItem;
import com.sccgroup.restaurant_management.domain.repository.billing.InvoiceRepository;
import com.sccgroup.restaurant_management.domain.repository.order.OrderComboRepository;
import com.sccgroup.restaurant_management.domain.repository.order.OrderItemRepository;
import com.sccgroup.restaurant_management.domain.service.InvoiceTotalCalculator;
import com.sccgroup.restaurant_management.pos.dto.InvoiceHistoryResponse;
import java.time.LocalDate;
import java.util.*;
import java.util.stream.Collectors;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class InvoiceHistoryService {

    private final InvoiceRepository invoices;
    private final OrderItemRepository items;
    private final OrderComboRepository combos;

    public InvoiceHistoryService(
        InvoiceRepository invoices,
        OrderItemRepository items,
        OrderComboRepository combos
    ) {
        this.invoices = invoices;
        this.items = items;
        this.combos = combos;
    }

    @Transactional(readOnly = true)
    public InvoiceHistoryResponse list(
        AppUserPrincipal actor,
        String status,
        Long invoiceId,
        Long tableId,
        LocalDate from,
        LocalDate to,
        int page,
        int size
    ) {
        if (
            actor == null ||
            actor.getAccountId() == null ||
            !"STAFF".equals(actor.getAccountType()) ||
            !("ADMIN".equals(actor.getRole()) || "RECEPTIONIST".equals(actor.getRole()))
        ) throw new AccessDeniedException("Receptionist or admin required");
        if (
            page < 0 ||
            page > 100000 ||
            size < 1 ||
            size > 100 ||
            (invoiceId != null && invoiceId <= 0) ||
            (tableId != null && tableId <= 0)
        ) throw new BusinessException("INVALID_FILTER", "Bộ lọc hoặc trang không hợp lệ");
        if (from != null && to != null && from.isAfter(to)) throw new BusinessException(
            "INVALID_DATE_RANGE",
            "Ngày bắt đầu phải trước hoặc bằng ngày kết thúc"
        );
        if (
            (from != null && (from.getYear() < 1900 || from.getYear() > 9999)) ||
            (to != null && (to.getYear() < 1900 || to.getYear() > 9999))
        ) throw new BusinessException("INVALID_DATE_RANGE", "Ngày phải thuộc khoảng năm 1900–9999");
        InvoiceStatus selected = null;
        if (status != null && !status.isBlank()) {
            try {
                selected = InvoiceStatus.valueOf(status);
            } catch (IllegalArgumentException e) {
                throw new BusinessException("INVALID_STATUS", "Trạng thái hóa đơn không hợp lệ");
            }
        }
        Specification<Invoice> filter = (root, q, cb) -> cb.conjunction();
        if (selected != null) {
            InvoiceStatus value = selected;
            filter = filter.and((root, q, cb) -> cb.equal(root.get("status"), value));
        }
        if (invoiceId != null) filter = filter.and((root, q, cb) ->
            cb.equal(root.get("id"), invoiceId)
        );
        if (tableId != null) filter = filter.and((root, q, cb) ->
            cb.equal(root.get("table").get("id"), tableId)
        );
        if (from != null) filter = filter.and((root, q, cb) ->
            cb.greaterThanOrEqualTo(root.get("openedAt"), from.atStartOfDay())
        );
        if (to != null) filter = filter.and((root, q, cb) ->
            cb.lessThan(root.get("openedAt"), to.plusDays(1).atStartOfDay())
        );
        var result = invoices.findAll(
            filter,
            PageRequest.of(page, size, Sort.by(Sort.Order.desc("openedAt"), Sort.Order.desc("id")))
        );
        // Load only invoices on this page; no per-row calls to payment/detail services.
        var calculateIds = result
            .getContent()
            .stream()
            .filter(i -> i.getStatus() != InvoiceStatus.PAID || i.getCollectionTotal() == null)
            .map(Invoice::getId)
            .toList();
        Map<Long, List<OrderItem>> byItems = calculateIds.isEmpty()
            ? Map.of()
            : items
                  .findForInvoiceHistory(calculateIds)
                  .stream()
                  .collect(Collectors.groupingBy(i -> i.getOrder().getInvoice().getId()));
        Map<Long, List<OrderCombo>> byCombos = calculateIds.isEmpty()
            ? Map.of()
            : combos
                  .findForInvoiceHistory(calculateIds)
                  .stream()
                  .collect(Collectors.groupingBy(i -> i.getOrder().getInvoice().getId()));
        var rows = result
            .getContent()
            .stream()
            .map(i -> {
                var table = i.getTable();
                var amount =
                    i.getStatus() == InvoiceStatus.PAID && i.getCollectionTotal() != null
                        ? i.getCollectionTotal()
                        : InvoiceTotalCalculator.confirmedTotal(
                              byItems.getOrDefault(i.getId(), List.of()),
                              byCombos.getOrDefault(i.getId(), List.of())
                          );
                return new InvoiceHistoryResponse.Row(
                    i.getId(),
                    table.getId(),
                    table.getTableNumber(),
                    table.getFloor(),
                    i.getStatus().name(),
                    i.getOpenedAt(),
                    i.getPaidAt(),
                    i.getCancelledAt(),
                    amount,
                    i.getPaymentMethod() == null ? null : i.getPaymentMethod().name()
                );
            })
            .toList();
        return new InvoiceHistoryResponse(
            rows,
            result.getNumber(),
            result.getSize(),
            result.getTotalElements(),
            result.getTotalPages(),
            result.hasNext()
        );
    }
}
