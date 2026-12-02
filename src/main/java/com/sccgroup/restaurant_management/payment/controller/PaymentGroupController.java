package com.sccgroup.restaurant_management.payment.controller;

import com.sccgroup.restaurant_management.common.security.AppUserPrincipal;
import com.sccgroup.restaurant_management.payment.service.PaymentGroupService;
import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/pos/payment-groups")
public class PaymentGroupController {

    private final PaymentGroupService service;

    public PaymentGroupController(PaymentGroupService service) {
        this.service = service;
    }

    @PostMapping
    public PaymentGroupService.View create(
        @RequestBody PaymentGroupService.Create r,
        @AuthenticationPrincipal AppUserPrincipal a
    ) {
        return service.create(r, a);
    }

    @GetMapping
    public List<PaymentGroupService.View> list(@AuthenticationPrincipal AppUserPrincipal a) {
        return service.list(a);
    }

    @GetMapping("/{id}")
    public PaymentGroupService.View get(
        @PathVariable String id,
        @AuthenticationPrincipal AppUserPrincipal a
    ) {
        return service.get(id, a);
    }

    @PostMapping("/{id}/cash")
    public PaymentGroupService.View cash(
        @PathVariable String id,
        @RequestBody PaymentGroupService.Cash r,
        @AuthenticationPrincipal AppUserPrincipal a
    ) {
        return service.cash(id, r, a);
    }

    @PostMapping("/{id}/qr")
    public PaymentGroupService.View qr(
        @PathVariable String id,
        @RequestBody PaymentGroupService.Qr r,
        HttpServletRequest request,
        @AuthenticationPrincipal AppUserPrincipal a
    ) {
        return service.qr(id, r, request.getRemoteAddr(), a);
    }

    @PostMapping("/{id}/cancel")
    public PaymentGroupService.View cancel(
        @PathVariable String id,
        @AuthenticationPrincipal AppUserPrincipal a
    ) {
        return service.cancel(id, a);
    }
}
