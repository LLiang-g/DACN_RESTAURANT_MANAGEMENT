package com.sccgroup.restaurant_management.pos.service;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.sccgroup.restaurant_management.common.exception.BusinessException;
import com.sccgroup.restaurant_management.common.security.AppUserPrincipal;
import com.sccgroup.restaurant_management.domain.entity.billing.*;
import com.sccgroup.restaurant_management.domain.entity.floor.*;
import com.sccgroup.restaurant_management.domain.entity.order.*;
import com.sccgroup.restaurant_management.domain.repository.billing.InvoiceRepository;
import com.sccgroup.restaurant_management.domain.repository.order.*;
import jakarta.persistence.criteria.*;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.domain.*;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.test.util.ReflectionTestUtils;

class InvoiceHistoryServiceTest {

    final InvoiceRepository invoices = mock(InvoiceRepository.class);
    final OrderItemRepository items = mock(OrderItemRepository.class);
    final OrderComboRepository combos = mock(OrderComboRepository.class);
    final InvoiceHistoryService service = new InvoiceHistoryService(invoices, items, combos);
    final AppUserPrincipal actor = new AppUserPrincipal(
        1L,
        "test-pos",
        "",
        "STAFF",
        "RECEPTIONIST"
    );

    Invoice invoice(long id, InvoiceStatus status) {
        var table = new RestaurantTable("Tầng 1", "B01", TableStatus.AVAILABLE);
        ReflectionTestUtils.setField(table, "id", 1L);
        var invoice = new Invoice(table, status, LocalDateTime.of(2026, 11, 29, 12, 0));
        ReflectionTestUtils.setField(invoice, "id", id);
        return invoice;
    }

    @Test
    void paidHistoryUsesFrozenTotalEvenWhenTableIsAvailable() {
        Invoice i = invoice(7, InvoiceStatus.PAID);
        i.setCollectionTotal(new BigDecimal("159000"));
        when(invoices.findAll(any(Specification.class), any(Pageable.class))).thenReturn(
            new PageImpl<>(List.of(i), PageRequest.of(0, 25), 1)
        );
        var result = service.list(actor, "PAID", null, null, null, null, 0, 25);
        assertThat(result.content()).hasSize(1);
        assertThat(result.content().getFirst().totalAmount()).isEqualByComparingTo("159000");
        assertThat(result.content().getFirst().tableNumber()).isEqualTo("B01");
        verifyNoInteractions(items, combos);
        verify(invoices, never()).save(any());
    }

    @Test
    void openAmountsAreCalculatedFromBatchOfApprovedItems() {
        Invoice i = invoice(7, InvoiceStatus.OPEN);
        OrderItem approved = mock(OrderItem.class, RETURNS_DEEP_STUBS);
        when(approved.getOrder().getInvoice().getId()).thenReturn(7L);
        when(approved.getOrderCombo()).thenReturn(null);
        when(approved.getStatus()).thenReturn(OrderItemStatus.CONFIRMED);
        when(approved.getQuantity()).thenReturn(2);
        when(approved.getUnitPrice()).thenReturn(new BigDecimal("50000"));
        OrderItem pending = mock(OrderItem.class, RETURNS_DEEP_STUBS);
        when(pending.getOrder().getInvoice().getId()).thenReturn(7L);
        when(pending.getOrderCombo()).thenReturn(null);
        when(pending.getStatus()).thenReturn(OrderItemStatus.PENDING);
        when(invoices.findAll(any(Specification.class), any(Pageable.class))).thenReturn(
            new PageImpl<>(List.of(i))
        );
        when(items.findForInvoiceHistory(List.of(7L))).thenReturn(List.of(approved, pending));
        var result = service.list(actor, "OPEN", null, null, null, null, 0, 25);
        assertThat(result.content().getFirst().totalAmount()).isEqualByComparingTo("100000");
        verify(items, times(1)).findForInvoiceHistory(List.of(7L));
        verify(combos, times(1)).findForInvoiceHistory(List.of(7L));
    }

    @Test
    void emptyPageDoesNotLoadItemsOrCombos() {
        when(invoices.findAll(any(Specification.class), any(Pageable.class))).thenReturn(
            Page.empty(PageRequest.of(0, 25))
        );
        assertThat(service.list(actor, null, null, null, null, null, 0, 25).content()).isEmpty();
        verifyNoInteractions(items, combos);
    }

    @Test
    void validatesDatesBeforeQuery() {
        assertThatThrownBy(() ->
            service.list(
                actor,
                null,
                null,
                null,
                LocalDate.of(2026, 12, 1),
                LocalDate.of(2026, 11, 1),
                0,
                25
            )
        ).isInstanceOf(BusinessException.class);
        verifyNoInteractions(invoices);
    }

    @Test
    void rejectsInvalidStatus() {
        assertThatThrownBy(() ->
            service.list(actor, "UNKNOWN", null, null, null, null, 0, 25)
        ).isInstanceOf(BusinessException.class);
        verifyNoInteractions(invoices);
    }

    @Test
    void validatesPageSizeAndIdentifiers() {
        assertThatThrownBy(() ->
            service.list(actor, null, null, null, null, null, -1, 25)
        ).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() ->
            service.list(actor, null, null, null, null, null, 0, 101)
        ).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() ->
            service.list(actor, null, 0L, null, null, null, 0, 25)
        ).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() ->
            service.list(actor, null, null, -1L, null, null, 0, 25)
        ).isInstanceOf(BusinessException.class);
        verifyNoInteractions(invoices);
    }

    @Test
    void rejectsAnonymousAndKitchenAccess() {
        var kitchen = new AppUserPrincipal(2L, "kitchen", "", "KITCHEN", "KITCHEN");
        assertThatThrownBy(() ->
            service.list(null, null, null, null, null, null, 0, 25)
        ).isInstanceOf(AccessDeniedException.class);
        assertThatThrownBy(() ->
            service.list(kitchen, null, null, null, null, null, 0, 25)
        ).isInstanceOf(AccessDeniedException.class);
        verifyNoInteractions(invoices);
    }

    @Test
    void adminCanReadPaginatedResults() {
        var admin = new AppUserPrincipal(3L, "admin", "", "STAFF", "ADMIN");
        Invoice i = invoice(7, InvoiceStatus.PAID);
        i.setCollectionTotal(BigDecimal.TEN);
        when(invoices.findAll(any(Specification.class), any(Pageable.class))).thenReturn(
            new PageImpl<>(List.of(i), PageRequest.of(1, 1), 3)
        );
        var result = service.list(admin, "PAID", null, null, null, null, 1, 1);
        assertThat(result.page()).isEqualTo(1);
        assertThat(result.hasNext()).isTrue();
        assertThat(result.totalElements()).isEqualTo(3);
    }

    @Test
    @SuppressWarnings("unchecked")
    void buildsIdTableStatusAndInclusiveDateFiltersWithStableSort() {
        when(invoices.findAll(any(Specification.class), any(Pageable.class))).thenReturn(
            Page.empty(PageRequest.of(0, 25))
        );
        var day = LocalDate.of(2026, 11, 29);
        service.list(actor, "PAID", 7L, 1L, day, day, 0, 25);
        ArgumentCaptor<Specification<Invoice>> spec = ArgumentCaptor.forClass(Specification.class);
        ArgumentCaptor<Pageable> page = ArgumentCaptor.forClass(Pageable.class);
        verify(invoices).findAll(spec.capture(), page.capture());
        Root<Invoice> root = mock(Root.class, RETURNS_DEEP_STUBS);
        CriteriaBuilder cb = mock(CriteriaBuilder.class);
        spec.getValue().toPredicate(root, mock(CriteriaQuery.class), cb);
        verify(cb).equal(root.get("status"), InvoiceStatus.PAID);
        verify(cb).equal(root.get("id"), 7L);
        verify(cb).equal(root.get("table").get("id"), 1L);
        verify(cb).greaterThanOrEqualTo(root.get("openedAt"), day.atStartOfDay());
        verify(cb).lessThan(root.get("openedAt"), day.plusDays(1).atStartOfDay());
        assertThat(page.getValue().getSort().getOrderFor("id").getDirection()).isEqualTo(
            Sort.Direction.DESC
        );
    }
}
