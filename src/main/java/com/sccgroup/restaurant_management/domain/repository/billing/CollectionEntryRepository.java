package com.sccgroup.restaurant_management.domain.repository.billing;

import com.sccgroup.restaurant_management.domain.entity.billing.CollectionEntry;
import java.util.*;
import org.springframework.data.jpa.repository.JpaRepository;

public interface CollectionEntryRepository extends JpaRepository<CollectionEntry, Long> {
    Optional<CollectionEntry> findByRequestKey(String key);
    Optional<CollectionEntry> findBySourceKey(String key);
    List<CollectionEntry> findByInvoiceIdOrderByIdAsc(Long invoiceId);

    @org.springframework.data.jpa.repository.Query(
        "select e from CollectionEntry e join fetch e.invoice i where e.status='EVIDENCE' order by e.id desc"
    )
    List<CollectionEntry> pendingEvidence(org.springframework.data.domain.Pageable page);
}
