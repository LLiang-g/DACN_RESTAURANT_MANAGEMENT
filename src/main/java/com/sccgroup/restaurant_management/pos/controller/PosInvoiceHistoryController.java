package com.sccgroup.restaurant_management.pos.controller;

import com.sccgroup.restaurant_management.common.security.AppUserPrincipal;
import com.sccgroup.restaurant_management.pos.dto.InvoiceHistoryResponse;
import com.sccgroup.restaurant_management.pos.service.InvoiceHistoryService;
import java.time.LocalDate;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/pos/invoices")
public class PosInvoiceHistoryController {

    private final InvoiceHistoryService history;

    public PosInvoiceHistoryController(InvoiceHistoryService history) {
        this.history = history;
    }

    @GetMapping
    public InvoiceHistoryResponse list(
        @AuthenticationPrincipal AppUserPrincipal actor,
        @RequestParam(required = false) String status,
        @RequestParam(required = false) Long invoiceId,
        @RequestParam(required = false) Long tableId,
        @RequestParam(required = false) @DateTimeFormat(
            iso = DateTimeFormat.ISO.DATE
        ) LocalDate from,
        @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
        @RequestParam(defaultValue = "0") int page,
        @RequestParam(defaultValue = "25") int size
    ) {
        return history.list(actor, status, invoiceId, tableId, from, to, page, size);
    }
}
