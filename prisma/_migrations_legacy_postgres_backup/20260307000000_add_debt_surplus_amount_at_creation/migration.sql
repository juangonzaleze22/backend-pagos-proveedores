-- AlterTable
ALTER TABLE "Debt" ADD COLUMN IF NOT EXISTS "surplusAmountAtCreation" DECIMAL(10,2);
