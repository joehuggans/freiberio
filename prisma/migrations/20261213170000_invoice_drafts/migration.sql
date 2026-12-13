-- Add draft invoices without changing existing time or billing statuses.
CREATE TABLE `DraftInvoice` (
  `id` VARCHAR(191) NOT NULL,
  `workspaceId` VARCHAR(191) NOT NULL,
  `clientId` VARCHAR(191) NOT NULL,
  `clientName` VARCHAR(120) NOT NULL,
  `title` VARCHAR(200) NOT NULL,
  `currencyCode` CHAR(3) NOT NULL,
  `periodFrom` CHAR(10) NOT NULL,
  `periodTo` CHAR(10) NOT NULL,
  `notes` VARCHAR(2000) NOT NULL DEFAULT '',
  `subtotalMinor` INTEGER NOT NULL DEFAULT 0,
  `version` INTEGER NOT NULL DEFAULT 1,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  INDEX `DraftInvoice_workspaceId_updatedAt_idx` (`workspaceId`, `updatedAt`),
  INDEX `DraftInvoice_clientId_idx` (`clientId`),
  CONSTRAINT `DraftInvoice_workspaceId_fkey` FOREIGN KEY (`workspaceId`) REFERENCES `Workspace` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `DraftInvoice_clientId_fkey` FOREIGN KEY (`clientId`) REFERENCES `Client` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `draft_subtotal_range` CHECK (`subtotalMinor` BETWEEN 0 AND 2000000000),
  CONSTRAINT `draft_version_positive` CHECK (`version` > 0)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `InvoiceLine` (
  `id` VARCHAR(191) NOT NULL,
  `invoiceId` VARCHAR(191) NOT NULL,
  `position` INTEGER NOT NULL,
  `description` VARCHAR(2000) NOT NULL,
  `quantity` VARCHAR(20) NOT NULL,
  `unit` ENUM('HOUR', 'ITEM') NOT NULL,
  `unitRateMinor` INTEGER NOT NULL,
  `amountMinor` INTEGER NOT NULL,
  `trackedSeconds` INTEGER NULL,
  `sourceEntries` JSON NOT NULL,
  PRIMARY KEY (`id`),
  INDEX `InvoiceLine_invoiceId_position_idx` (`invoiceId`, `position`),
  CONSTRAINT `InvoiceLine_invoiceId_fkey` FOREIGN KEY (`invoiceId`) REFERENCES `DraftInvoice` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `invoice_line_rate_range` CHECK (`unitRateMinor` BETWEEN 0 AND 999999999),
  CONSTRAINT `invoice_line_amount_range` CHECK (`amountMinor` BETWEEN 0 AND 2000000000),
  CONSTRAINT `invoice_line_duration_positive` CHECK (`trackedSeconds` IS NULL OR `trackedSeconds` > 0)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `TimeEntry`
  ADD COLUMN `invoiceLineId` VARCHAR(191) NULL,
  ADD INDEX `TimeEntry_invoiceLineId_idx` (`invoiceLineId`),
  ADD CONSTRAINT `TimeEntry_invoiceLineId_fkey` FOREIGN KEY (`invoiceLineId`) REFERENCES `InvoiceLine` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
