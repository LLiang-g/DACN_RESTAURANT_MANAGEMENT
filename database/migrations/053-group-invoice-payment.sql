-- Migration 053: thanh toán chung nhiều hóa đơn.
-- Dành cho database hiện có, đã có bảng invoice và payment_transaction.
-- Chọn đúng schema trong MySQL client/Workbench trước khi chạy.
-- Sao lưu database và dừng backend trước khi nâng cấp.
-- Chạy MỘT LẦN. Nếu Hibernate đã tạo bảng/cột, kiểm tra và chỉ chạy phần thiếu.
-- Không thay đổi dữ liệu hóa đơn, món, thanh toán hay tồn kho hiện có.
-- MySQL DDL có implicit commit; không coi transaction/ROLLBACK là cách hoàn tác migration.

CREATE TABLE IF NOT EXISTS payment_group (
 id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
 status VARCHAR(20) NOT NULL,
 created_at DATETIME(6) NOT NULL,
 created_by BIGINT NOT NULL,
 cash_request_key VARCHAR(36) NULL UNIQUE,
 cash_tender DECIMAL(12,2) NULL
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS payment_group_member (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 group_id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 invoice_id BIGINT NOT NULL,
 UNIQUE KEY uk_group_invoice(group_id,invoice_id),
 KEY ix_group_member_invoice(invoice_id),
 CONSTRAINT fk_group_member_group FOREIGN KEY(group_id) REFERENCES payment_group(id),
 CONSTRAINT fk_group_member_invoice FOREIGN KEY(invoice_id) REFERENCES invoice(id)
) ENGINE=InnoDB;
-- These ALTER statements run ONCE. Check information_schema before rerunning a partly applied script.
ALTER TABLE payment_transaction ADD COLUMN payment_group_id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
 ADD COLUMN group_request_key VARCHAR(36) NULL,
 ADD UNIQUE KEY uk_group_request_key(group_request_key),
 ADD KEY ix_transaction_group(payment_group_id),
 ADD CONSTRAINT fk_transaction_group FOREIGN KEY(payment_group_id) REFERENCES payment_group(id);
CREATE TABLE IF NOT EXISTS payment_group_allocation (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 transaction_id BIGINT NOT NULL,
 invoice_id BIGINT NOT NULL,
 amount DECIMAL(12,2) NOT NULL,
 UNIQUE KEY uk_group_allocation(transaction_id,invoice_id),
 CONSTRAINT fk_allocation_transaction FOREIGN KEY(transaction_id) REFERENCES payment_transaction(id),
 CONSTRAINT fk_allocation_invoice FOREIGN KEY(invoice_id) REFERENCES invoice(id)
) ENGINE=InnoDB;
