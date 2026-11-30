-- Saldo excedente aplicado a otra deuda (reversión al editar/eliminar pago).
-- Idempotente: se puede ejecutar varias veces sin error si ya está aplicado.

SET @exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'Payment'
    AND COLUMN_NAME = 'surplusTargetDebtId'
);
SET @q := IF(@exists = 0,
  'ALTER TABLE `Payment` ADD COLUMN `surplusTargetDebtId` INTEGER NULL',
  'SELECT 1');
PREPARE stmt1 FROM @q;
EXECUTE stmt1;
DEALLOCATE PREPARE stmt1;

SET @exists2 := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'Payment'
    AND COLUMN_NAME = 'surplusAppliedToDebt'
);
SET @q2 := IF(@exists2 = 0,
  'ALTER TABLE `Payment` ADD COLUMN `surplusAppliedToDebt` DECIMAL(10, 2) NULL',
  'SELECT 1');
PREPARE stmt2 FROM @q2;
EXECUTE stmt2;
DEALLOCATE PREPARE stmt2;

SET @fk := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA = DATABASE()
    AND TABLE_NAME = 'Payment'
    AND CONSTRAINT_NAME = 'Payment_surplusTargetDebtId_fkey'
);
SET @q3 := IF(@fk = 0,
  'ALTER TABLE `Payment` ADD CONSTRAINT `Payment_surplusTargetDebtId_fkey` FOREIGN KEY (`surplusTargetDebtId`) REFERENCES `Debt`(`id`) ON DELETE SET NULL ON UPDATE CASCADE',
  'SELECT 1');
PREPARE stmt3 FROM @q3;
EXECUTE stmt3;
DEALLOCATE PREPARE stmt3;
