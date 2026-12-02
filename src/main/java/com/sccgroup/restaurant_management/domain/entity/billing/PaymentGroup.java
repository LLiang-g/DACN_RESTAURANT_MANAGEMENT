package com.sccgroup.restaurant_management.domain.entity.billing;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.time.LocalDateTime;

@Entity
@Table(name = "payment_group")
public class PaymentGroup {

    @Id
    @Column(length = 36)
    private String id;

    @Column(nullable = false, length = 20)
    private String status = "ACTIVE";

    @Column(name = "created_at", nullable = false)
    private LocalDateTime createdAt = LocalDateTime.now();

    @Column(name = "created_by", nullable = false)
    private Long createdBy;

    @Column(name = "cash_request_key", length = 36, unique = true)
    private String cashRequestKey;

    @Column(name = "cash_tender", precision = 12, scale = 2)
    private BigDecimal cashTender;

    protected PaymentGroup() {}

    public PaymentGroup(String id, Long actor) {
        this.id = id;
        this.createdBy = actor;
    }

    public String getId() {
        return id;
    }

    public String getStatus() {
        return status;
    }

    public LocalDateTime getCreatedAt() {
        return createdAt;
    }

    public String getCashRequestKey() {
        return cashRequestKey;
    }

    public BigDecimal getCashTender() {
        return cashTender;
    }

    public void cash(String key, BigDecimal tender) {
        cashRequestKey = key;
        cashTender = tender;
        status = "CLOSED";
    }

    public void close() {
        status = "CLOSED";
    }

    public void cancel() {
        status = "CANCELLED";
    }
}
