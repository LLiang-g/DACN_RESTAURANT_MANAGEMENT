package com.sccgroup.restaurant_management.customer.service;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.sccgroup.restaurant_management.common.exception.ResourceNotFoundException;
import com.sccgroup.restaurant_management.domain.entity.billing.*;
import com.sccgroup.restaurant_management.domain.entity.floor.*;
import com.sccgroup.restaurant_management.domain.entity.order.*;
import com.sccgroup.restaurant_management.domain.repository.billing.InvoiceRepository;
import com.sccgroup.restaurant_management.domain.repository.floor.*;
import com.sccgroup.restaurant_management.domain.repository.order.*;
import com.sccgroup.restaurant_management.domain.service.TableEventPublisher;
import com.sccgroup.restaurant_management.kds.service.KdsEventPublisher;
import com.sccgroup.restaurant_management.payment.service.InvoiceMutationGuard;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

class CustomerPaidInvoiceViewTest {

    final RestaurantTableRepository tables = mock(RestaurantTableRepository.class);
    final InvoiceRepository invoices = mock(InvoiceRepository.class);
    final OrderItemRepository items = mock(OrderItemRepository.class);
    final OrderComboRepository combos = mock(OrderComboRepository.class);
    CustomerInvoiceService service;
    RestaurantTable table;
    Invoice invoice;
    OrderItem item;

    @BeforeEach
    void setup() {
        service = new CustomerInvoiceService(
            tables,
            invoices,
            items,
            mock(OrderItemOptionRepository.class),
            combos,
            mock(CallStaffRequestRepository.class),
            mock(TableEventPublisher.class),
            mock(KdsEventPublisher.class),
            mock(InvoiceMutationGuard.class)
        );
        table = new RestaurantTable("1", "B01", TableStatus.SERVING);
        ReflectionTestUtils.setField(table, "id", 1L);
        invoice = new Invoice(table, InvoiceStatus.OPEN, LocalDateTime.now());
        ReflectionTestUtils.setField(invoice, "id", 7L);
        when(tables.findById(1L)).thenReturn(Optional.of(table));
        when(
            invoices.findFirstByTableIdAndTableStatusOrderByIdDesc(1L, TableStatus.SERVING)
        ).thenReturn(Optional.of(invoice));
        item = mock(OrderItem.class, RETURNS_DEEP_STUBS);
        when(item.getId()).thenReturn(30L);
        when(item.getOrder().getId()).thenReturn(20L);
        when(item.getOrder().getCreatedAt()).thenReturn(LocalDateTime.now());
        when(item.getFood().getId()).thenReturn(10L);
        when(item.getFood().getName()).thenReturn("Test food");
        when(item.getQuantity()).thenReturn(1);
        when(item.getUnitPrice()).thenReturn(new BigDecimal("159000"));
        when(item.getStatus()).thenReturn(OrderItemStatus.CONFIRMED);
        when(item.getOrderCombo()).thenReturn(null);
        when(items.findByInvoiceId(7L)).thenReturn(List.of(item));
    }

    @Test
    void openInvoiceKeepsExistingOrdersAndCancellation() {
        var result = service.getInvoice(1L);
        assertThat(result.status()).isEqualTo("OPEN");
        assertThat(result.orders()).hasSize(1);
        assertThat(result.orders().getFirst().items().getFirst().cancellable()).isTrue();
        assertThat(result.totalAmount()).isEqualByComparingTo("159000");
    }

    @Test
    void paidInvoiceRemainsVisibleButReadOnlyAndUsesFrozenTotal() {
        invoice.setStatus(InvoiceStatus.PAID);
        invoice.setCollectionTotal(new BigDecimal("150000"));
        invoice.setPaidAt(LocalDateTime.of(2026, 1, 1, 12, 0));
        var result = service.getInvoice(1L);
        assertThat(result.status()).isEqualTo("PAID");
        assertThat(result.paidAt()).isEqualTo(invoice.getPaidAt());
        assertThat(result.orders()).hasSize(1);
        assertThat(result.orders().getFirst().items().getFirst().cancellable()).isFalse();
        assertThat(result.totalAmount()).isEqualByComparingTo("150000");
    }

    @Test
    void releasedTableDoesNotRevealPreviousPaidInvoice() {
        table.setStatus(TableStatus.AVAILABLE);
        invoice.setStatus(InvoiceStatus.PAID);
        assertThat(service.getInvoice(1L).invoiceId()).isNull();
        assertThat(service.getInvoice(1L).orders()).isEmpty();
        verify(invoices, never()).findFirstByTableIdAndTableStatusOrderByIdDesc(
            1L,
            TableStatus.SERVING
        );
    }

    @Test
    void noInvoiceNeverFallsBackToOlderHistory() {
        when(
            invoices.findFirstByTableIdAndTableStatusOrderByIdDesc(1L, TableStatus.SERVING)
        ).thenReturn(Optional.empty());
        assertThat(service.getInvoice(1L).invoiceId()).isNull();
        verify(items, never()).findByInvoiceId(anyLong());
    }

    @Test
    void latestCancelledInvoiceNeverFallsBackToOlderPaidInvoice() {
        invoice.setStatus(InvoiceStatus.CANCELLED);
        assertThat(service.getInvoice(1L).orders()).isEmpty();
        verify(items, never()).findByInvoiceId(anyLong());
    }

    @Test
    void newVisitOnlyReturnsItsNewInvoice() {
        Invoice newer = new Invoice(table, InvoiceStatus.OPEN, LocalDateTime.now());
        ReflectionTestUtils.setField(newer, "id", 8L);
        when(
            invoices.findFirstByTableIdAndTableStatusOrderByIdDesc(1L, TableStatus.SERVING)
        ).thenReturn(Optional.of(newer));
        var result = service.getInvoice(1L);
        assertThat(result.invoiceId()).isEqualTo(8L);
        assertThat(result.orders()).isEmpty();
        verify(items, never()).findByInvoiceId(7L);
    }

    @Test
    void paidLegacyInvoiceWithoutFrozenTotalStillHasFallback() {
        invoice.setStatus(InvoiceStatus.PAID);
        assertThat(service.getInvoice(1L).totalAmount()).isEqualByComparingTo("159000");
    }

    @Test
    void missingTableStillReturnsNotFound() {
        when(tables.findById(1L)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.getInvoice(1L)).isInstanceOf(
            ResourceNotFoundException.class
        );
    }
}
