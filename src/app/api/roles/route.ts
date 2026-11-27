import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCompanyContext } from "@/lib/company-context";

// GET /api/roles — list all roles
export async function GET() {
  try {
    const ctx = await getCompanyContext();
    const membership = await prisma.userCompany.findUnique({
      where: { userId_companyId: { userId: ctx.userId, companyId: ctx.companyId } },
      include: { role: { select: { name: true } } },
    });
    if (!membership || !["Owner", "Admin"].includes(membership.role.name)) {
      return NextResponse.json({ error: "Only an Admin or Owner can view roles for user management" }, { status: 403 });
    }

    const roles = await prisma.role.findMany({
      orderBy: { name: "asc" },
      include: {
        _count: { select: { users: true } },
      },
    });

    const result = roles.map((r) => ({
      id: r.id,
      name: r.name,
      userCount: r._count.users,
    }));

    return NextResponse.json({ success: true, roles: result });
  } catch (error) {
    console.error("Roles list error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
