-- Añadir columna nota a Payment (opcional, texto libre).
-- Ejecutar manualmente en MySQL si no usas Prisma migrate:
-- mysql -u user -p vencedora_pagos < prisma/migrations/add_payment_nota.sql

ALTER TABLE `Payment` ADD COLUMN `nota` VARCHAR(191) NULL AFTER `paymentDate`;
