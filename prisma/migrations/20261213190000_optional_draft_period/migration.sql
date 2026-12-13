-- Date ranges filter the time picker; new drafts do not require an invoice period.
-- Retain existing saved periods without changing their values.
ALTER TABLE `DraftInvoice`
  MODIFY COLUMN `periodFrom` CHAR(10) NULL,
  MODIFY COLUMN `periodTo` CHAR(10) NULL;
