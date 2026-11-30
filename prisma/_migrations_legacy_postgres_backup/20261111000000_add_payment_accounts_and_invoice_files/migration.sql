-- Cuentas/datos de pago del proveedor (Pago Móvil, Zelle, Transferencia)
CREATE TABLE `SupplierPaymentAccount` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `supplierId` INTEGER NOT NULL,
    `type` ENUM('PAGO_MOVIL', 'ZELLE', 'TRANSFER') NOT NULL,
    `bank` VARCHAR(191) NULL,
    `accountNumber` VARCHAR(191) NULL,
    `holderName` VARCHAR(191) NULL,
    `holderId` VARCHAR(191) NULL,
    `email` VARCHAR(191) NULL,
    `phone` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `SupplierPaymentAccount_supplierId_idx`(`supplierId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `SupplierPaymentAccount`
    ADD CONSTRAINT `SupplierPaymentAccount_supplierId_fkey`
    FOREIGN KEY (`supplierId`) REFERENCES `Supplier`(`id`)
    ON DELETE CASCADE ON UPDATE CASCADE;

-- Facturas adjuntas al pedido/deuda
ALTER TABLE `Order` ADD COLUMN `invoiceFiles` JSON NULL;

-- Snapshot de la cuenta destino usada en el pago
ALTER TABLE `Payment` ADD COLUMN `destinationAccountSnapshot` JSON NULL;

-- Nuevo método de pago: Pago Móvil
ALTER TABLE `Payment` MODIFY COLUMN `paymentMethod` ENUM('ZELLE', 'TRANSFER', 'PAGO_MOVIL', 'CASH') NOT NULL;
