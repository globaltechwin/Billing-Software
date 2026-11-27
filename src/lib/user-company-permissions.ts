import { prisma } from "@/lib/prisma";

export async function getUserCompanyPermissions(userId: number, companyId: number) {
  const membership = await prisma.userCompany.findUnique({
    where: { userId_companyId: { userId, companyId } },
    include: { role: { select: { name: true } } },
  });
  if (!membership) return null;
  const elevated = membership.role.name === "Owner";
  return {
    roleName: membership.role.name,
    canSettleBill: elevated || membership.canSettleBill,
    canCancelKot: elevated || membership.canCancelKot,
    canViewAllBills: elevated || membership.canViewAllBills,
    canEditBill: elevated || membership.canEditBill,
    branchId: elevated ? null : membership.branchId,
  };
}
