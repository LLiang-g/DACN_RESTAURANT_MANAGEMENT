package com.sccgroup.restaurant_management.domain.entity.billing;

import jakarta.persistence.*;

@Entity
@Table(
    name = "payment_group_member",
    uniqueConstraints = @UniqueConstraint(columnNames = { "group_id", "invoice_id" })
)
public class PaymentGroupMember {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "group_id", nullable = false)
    private PaymentGroup group;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "invoice_id", nullable = false)
    private Invoice invoice;

    protected PaymentGroupMember() {}

    public PaymentGroupMember(PaymentGroup g, Invoice i) {
        group = g;
        invoice = i;
    }

    public Invoice getInvoice() {
        return invoice;
    }
}
