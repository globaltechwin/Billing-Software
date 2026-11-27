import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCompanyContext } from "@/lib/company-context";

// Used only by the User Creation form. Unlike the company switcher, Owners may
// select any active company to administer, while other admins see only their own.
export async function GET() {
  try {
    const ctx = await getCompanyContext();
    const membership = await prisma.userCompany.findUnique({
      where: { userId_companyId: { userId: ctx.userId, companyId: ctx.companyId } },
      include: { role: { select: { name: true } } },
    });
    if (!membership || !["Owner", "Admin"].includes(membership.role.name)) {
      return NextResponse.json({ error: "Only an Admin or Owner can manage users" }, { status: 403 });
    }

    const companies = membership.role.name === "Owner"
      ? await prisma.company.findMany({ where: { isActive: true }, select: { id: true, companyName: true }, orderBy: { companyName: "asc" } })
      : await prisma.company.findMany({ where: { id: ctx.companyId, isActive: true }, select: { id: true, companyName: true } });

    return NextResponse.json({ success: true, companies, role: membership.role.name, currentCompanyId: ctx.companyId });
  } catch (error) {
    console.error("User creation options error:", error);
    return NextResponse.json({ error: "Unable to load user creation options" }, { status: 500 });
  }
}
