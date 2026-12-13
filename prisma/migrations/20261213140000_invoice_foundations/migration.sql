-- Additive migration: preserve all existing clients, projects and timed work.
ALTER TABLE `Client`
  ADD COLUMN `billingCurrency` CHAR(3) NOT NULL DEFAULT 'GBP',
  ADD COLUMN `billingName` VARCHAR(200) NOT NULL DEFAULT '',
  ADD COLUMN `addressLine1` VARCHAR(200) NOT NULL DEFAULT '',
  ADD COLUMN `addressLine2` VARCHAR(200) NOT NULL DEFAULT '',
  ADD COLUMN `postalCode` VARCHAR(20) NOT NULL DEFAULT '',
  ADD COLUMN `city` VARCHAR(100) NOT NULL DEFAULT '',
  ADD COLUMN `countryCode` CHAR(2) NOT NULL DEFAULT '',
  ADD COLUMN `vatId` VARCHAR(50) NOT NULL DEFAULT '';

ALTER TABLE `Project`
  ADD COLUMN `currencyCode` CHAR(3) NOT NULL DEFAULT 'GBP',
  ADD COLUMN `hourlyRateMinor` INTEGER NULL,
  ADD CONSTRAINT `project_rate_nonnegative` CHECK (`hourlyRateMinor` IS NULL OR `hourlyRateMinor` BETWEEN 0 AND 999999999);

CREATE TABLE `BusinessProfile` (
  `workspaceId` VARCHAR(191) NOT NULL,
  `legalName` VARCHAR(200) NOT NULL DEFAULT '',
  `tradingName` VARCHAR(200) NOT NULL DEFAULT '',
  `email` VARCHAR(254) NOT NULL DEFAULT '',
  `phone` VARCHAR(50) NOT NULL DEFAULT '',
  `addressLine1` VARCHAR(200) NOT NULL DEFAULT '',
  `addressLine2` VARCHAR(200) NOT NULL DEFAULT '',
  `postalCode` VARCHAR(20) NOT NULL DEFAULT '',
  `city` VARCHAR(100) NOT NULL DEFAULT '',
  `countryCode` CHAR(2) NOT NULL DEFAULT 'DE',
  `taxNumber` VARCHAR(50) NOT NULL DEFAULT '',
  `vatId` VARCHAR(50) NOT NULL DEFAULT '',
  `vatStatus` ENUM('NOT_SET', 'REGULAR', 'SMALL_BUSINESS', 'OTHER_EXEMPT') NOT NULL DEFAULT 'NOT_SET',
  `accountHolder` VARCHAR(200) NOT NULL DEFAULT '',
  `iban` VARCHAR(34) NOT NULL DEFAULT '',
  `bic` VARCHAR(11) NOT NULL DEFAULT '',
  `currencyCode` CHAR(3) NOT NULL DEFAULT 'GBP',
  `defaultHourlyRateMinor` INTEGER NULL,
  `paymentTermsDays` INTEGER NOT NULL DEFAULT 14,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`workspaceId`),
  CONSTRAINT `BusinessProfile_workspaceId_fkey` FOREIGN KEY (`workspaceId`) REFERENCES `Workspace` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `profile_rate_nonnegative` CHECK (`defaultHourlyRateMinor` IS NULL OR `defaultHourlyRateMinor` BETWEEN 0 AND 999999999),
  CONSTRAINT `profile_payment_terms` CHECK (`paymentTermsDays` BETWEEN 0 AND 365)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
