package com.sccgroup.restaurant_management.pos.service;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.sccgroup.restaurant_management.common.exception.BusinessException;
import com.sccgroup.restaurant_management.common.realtime.*;
import com.sccgroup.restaurant_management.domain.entity.billing.*;
import com.sccgroup.restaurant_management.domain.entity.floor.*;
import com.sccgroup.restaurant_management.domain.repository.billing.InvoiceRepository;
import com.sccgroup.restaurant_management.domain.repository.floor.RestaurantTableRepository;
import java.time.LocalDateTime;
import java.util.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

class PaidTableOverviewTest {

    final RestaurantTableRepository tables = mock(RestaurantTableRepository.class);
    final InvoiceRepository invoices = mock(InvoiceRepository.class);
    final RealtimeEventPublisher events = mock(RealtimeEventPublisher.class);
    final PosTableService service = new PosTableService(tables, invoices, events);
    RestaurantTable table;
    Invoice invoice;

    @BeforeEach
    void setup() {
        table = new RestaurantTable("1", "B01", TableStatus.SERVING);
        ReflectionTestUtils.setField(table, "id", 1L);
        invoice = new Invoice(table, InvoiceStatus.PAID, LocalDateTime.now().minusHours(1));
        ReflectionTestUtils.setField(invoice, "id", 7L);
        invoice.setPaidAt(LocalDateTime.now().minusMinutes(12));
        when(tables.findAll()).thenReturn(List.of(table));
        when(tables.findByIdForUpdate(1L)).thenReturn(Optional.of(table));
        when(invoices.findLatestByTableIdsOrderByIdDesc(List.of(1L))).thenReturn(List.of(invoice));
    }

    @Test
    void paidTableHasPaymentMetadataButRemainsServing() {
        var result = service.getTableOverview().getFirst();
        assertThat(result.status()).isEqualTo("SERVING");
        assertThat(result.invoiceStatus()).isEqualTo("PAID");
        assertThat(result.invoiceId()).isEqualTo(7L);
        assertThat(result.paidElapsedSeconds()).isBetween(720L, 725L);
    }

    @Test
    void availableTableHasNoLinkToHistoricalInvoice() {
        table.setStatus(TableStatus.AVAILABLE);
        var result = service.getTableOverview().getFirst();
        assertThat(result.invoiceId()).isNull();
        assertThat(result.invoiceStatus()).isNull();
        assertThat(result.paidElapsedSeconds()).isNull();
    }

    @Test
    void missingPaidTimestampDoesNotInventElapsedTime() {
        invoice.setPaidAt(null);
        assertThat(service.getTableOverview().getFirst().paidElapsedSeconds()).isNull();
    }

    @Test
    void releasePublishesToPosAndCustomerWithoutDeletingHistory() {
        service.freeTable(1L);
        assertThat(table.getStatus()).isEqualTo(TableStatus.AVAILABLE);
        verify(events).publishAfterCommit(eq("/topic/pos"), any(TableStatusEvent.class));
        verify(events).publishAfterCommit(eq("/topic/table/1"), any(TableStatusEvent.class));
        verify(invoices, never()).delete(any(Invoice.class));
    }

    @Test
    void openInvoiceStillPreventsRelease() {
        when(invoices.existsByTableIdAndStatus(1L, InvoiceStatus.OPEN)).thenReturn(true);
        assertThatThrownBy(() -> service.freeTable(1L)).isInstanceOf(BusinessException.class);
        assertThat(table.getStatus()).isEqualTo(TableStatus.SERVING);
        verifyNoInteractions(events);
    }
}
