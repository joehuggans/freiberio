-- Leave VAT unknown on older drafts; never assume that an unset rate is 0%.
ALTER TABLE `DraftInvoice`
  ADD COLUMN `vatMinor` INTEGER NULL,
  ADD COLUMN `totalMinor` INTEGER NULL,
  ADD CONSTRAINT `draft_vat_range` CHECK (`vatMinor` IS NULL OR `vatMinor` BETWEEN 0 AND 2000000000),
  ADD CONSTRAINT `draft_total_range` CHECK (`totalMinor` IS NULL OR `totalMinor` BETWEEN 0 AND 2000000000);
ALTER TABLE `InvoiceLine`
  ADD COLUMN `vatRateBasisPoints` INTEGER NULL,
  ADD COLUMN `vatReasonCode` VARCHAR(40) NULL,
  ADD COLUMN `vatReasonText` VARCHAR(500) NOT NULL DEFAULT '',
  ADD COLUMN `vatAmountMinor` INTEGER NULL,
  ADD CONSTRAINT `invoice_vat_rate_range` CHECK (`vatRateBasisPoints` IS NULL OR `vatRateBasisPoints` BETWEEN 0 AND 10000),
  ADD CONSTRAINT `invoice_vat_amount_range` CHECK (`vatAmountMinor` IS NULL OR `vatAmountMinor` BETWEEN 0 AND 2000000000);
