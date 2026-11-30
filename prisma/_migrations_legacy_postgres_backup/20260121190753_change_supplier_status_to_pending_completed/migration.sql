-- Crear un nuevo tipo enum con los valores PENDING y COMPLETED
CREATE TYPE "SupplierStatus_new" AS ENUM ('PENDING', 'COMPLETED');

-- Actualizar la columna status para usar el nuevo enum
-- Convertir los valores existentes basándose en totalDebt:
-- Si totalDebt > 0 → PENDING (tiene deuda pendiente)
-- Si totalDebt = 0 → COMPLETED (sin deuda)
ALTER TABLE "Supplier" 
  ALTER COLUMN status DROP DEFAULT,
  ALTER COLUMN status TYPE "SupplierStatus_new" 
    USING (
      CASE 
        WHEN "totalDebt" > 0 THEN 'PENDING'::"SupplierStatus_new"
        ELSE 'COMPLETED'::"SupplierStatus_new"
      END
    );

-- Eliminar el tipo enum antiguo
DROP TYPE "SupplierStatus";

-- Renombrar el nuevo tipo al nombre original
ALTER TYPE "SupplierStatus_new" RENAME TO "SupplierStatus";

-- Restaurar el default
ALTER TABLE "Supplier" 
  ALTER COLUMN status SET DEFAULT 'PENDING'::"SupplierStatus";

