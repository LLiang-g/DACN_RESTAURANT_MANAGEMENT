package com.sccgroup.restaurant_management.domain.repository.account;

import com.sccgroup.restaurant_management.domain.entity.account.StaffAccount;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface StaffAccountRepository extends JpaRepository<StaffAccount, Long> {
    Optional<StaffAccount> findByUsername(String username);
}
