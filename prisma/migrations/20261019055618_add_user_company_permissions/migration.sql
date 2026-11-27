-- AlterTable
ALTER TABLE `usercompany` ADD COLUMN `canCancelKot` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `canEditBill` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `canSettleBill` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `canViewAllBills` BOOLEAN NOT NULL DEFAULT true;
