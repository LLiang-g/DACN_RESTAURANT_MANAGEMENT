package com.sccgroup.restaurant_management.domain.entity.billing;

public enum PaymentTransactionStatus {
    PENDING,
    RECONCILING,
    SUCCESS,
    FAILED,
    EXPIRED,
}
