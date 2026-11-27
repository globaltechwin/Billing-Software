-- AlterTable
ALTER TABLE `gst_master` ADD COLUMN `companyId` INTEGER NULL;

-- CreateIndex
CREATE INDEX `gst_master_companyId_idx` ON `gst_master`(`companyId`);

-- AddForeignKey
ALTER TABLE `gst_master` ADD CONSTRAINT `gst_master_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `company`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
