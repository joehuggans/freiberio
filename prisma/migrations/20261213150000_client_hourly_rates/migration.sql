-- An unset client rate inherits the business default in the same currency.
ALTER TABLE `Client`
  ADD COLUMN `hourlyRateMinor` INTEGER NULL,
  ADD CONSTRAINT `client_rate_nonnegative` CHECK (`hourlyRateMinor` IS NULL OR `hourlyRateMinor` BETWEEN 0 AND 999999999);
