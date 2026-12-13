-- Billing status is independent of whether the timer has finished.
-- Retain elapsed-time validation and the one-running-timer unique index.
ALTER TABLE `TimeEntry`
  DROP CHECK `valid_time_interval`,
  ADD CONSTRAINT `valid_time_interval` CHECK (
    (`endedAt` IS NULL AND `durationSeconds` IS NULL)
    OR
    (`endedAt` IS NOT NULL AND `durationSeconds` IS NOT NULL
      AND `endedAt` > `startedAt` AND `durationSeconds` >= 1)
  );
