-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "amountInBolivares" DECIMAL(10,2),
ADD COLUMN     "exchangeRate" DECIMAL(10,4);
