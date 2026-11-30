-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedBy" INTEGER,
ADD COLUMN     "deletionReason" TEXT;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_deletedBy_fkey" FOREIGN KEY ("deletedBy") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;
