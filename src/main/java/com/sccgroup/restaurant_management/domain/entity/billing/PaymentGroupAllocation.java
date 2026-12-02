package com.sccgroup.restaurant_management.domain.entity.billing;

import jakarta.persistence.*;
import java.math.BigDecimal;

@Entity
@Table(
    name = "payment_group_allocation",
    uniqueConstraints = @UniqueConstraint(columnNames = { "transaction_id", "invoice_id" })
)
public class PaymentGroupAllocation {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "transaction_id", nullable = false)
    private PaymentTransaction transaction;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "invoice_id", nullable = false)
    private Invoice invoice;

    @Column(nullable = false, precision = 12, scale = 2)
    private BigDecimal amount;

    protected PaymentGroupAllocation() {}

    public PaymentGroupAllocation(PaymentTransaction t, Invoice i, BigDecimal amount) {
        transaction = t;
        invoice = i;
        this.amount = amount;
    }

    public Invoice getInvoice() {
        return invoice;
    }

    public BigDecimal getAmount() {
        return amount;
    }
}
