import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCompanyContext, getUserRole } from "@/lib/company-context";
import { flattenMenuPaths } from "@/lib/menu-config";

const MANAGER_ROLES = new Set(["Owner", "Admin"]);
function positiveInt(value: string | number | null | undefined): number | null {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
async function authorizeTarget(userId: number, companyId: number) {
  const ctx = await getCompanyContext();
  const callerRole = await getUserRole(ctx);
  if (!MANAGER_ROLES.has(callerRole)) return { error: "You are not allowed to manage menu access", status: 403 as const };
  if (callerRole !== "Owner" && companyId !== ctx.companyId) return { error: "You can only manage users in your company", status: 403 as const };
  const callerMembership = callerRole === "Owner" ? true : await prisma.userCompany.findUnique({ where: { userId_companyId: { userId: ctx.userId, companyId } }, include: { role: { select: { name: true } } } });
  if (!callerMembership) return { error: "You do not have access to this company", status: 403 as const };
  if (callerRole === "Owner" && !(await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } }))) return { error: "Company not found", status: 404 as const };
  const target = await prisma.userCompany.findUnique({ where: { userId_companyId: { userId, companyId } }, include: { role: { select: { name: true } } } });
  if (!target) return { error: "User not found in this company", status: 404 as const };
  if (target.role.name === "Owner" && callerRole !== "Owner") return { error: "Only an Owner can manage an Owner account", status: 403 as const };
  return { ctx, callerRole, target };
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const userId = positiveInt(searchParams.get("userId"));
    const companyId = positiveInt(searchParams.get("companyId"));
    if (!userId || !companyId) return NextResponse.json({ error: "Valid userId and companyId are required" }, { status: 400 });
    const auth = await authorizeTarget(userId, companyId);
    if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

    const existing = await prisma.userMenuAccess.findMany({ where: { userId, companyId }, select: { menuPath: true, allowed: true } });
    const allPaths = flattenMenuPaths();
    const blockedPaths = new Set(existing.filter((e) => !e.allowed).map((e) => e.menuPath));
    const explicitlyAllowed = new Set(existing.filter((e) => e.allowed).map((e) => e.menuPath));
    const menuState = allPaths.map((path) => ({ path, allowed: explicitlyAllowed.has(path) || !blockedPaths.has(path) }));
    return NextResponse.json({ success: true, menuState });
  } catch (error) {
    console.error("GET user-menu-access error:", error);
    return NextResponse.json({ error: "Unable to load menu access" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const userId = positiveInt(body.userId);
    const companyId = positiveInt(body.companyId);
    const blockedPaths: unknown = body.blockedPaths;
    if (!userId || !companyId || !Array.isArray(blockedPaths) || blockedPaths.some((p) => typeof p !== "string")) {
      return NextResponse.json({ error: "Valid userId, companyId, and blockedPaths[] are required" }, { status: 400 });
    }
    const allowedPaths = new Set(flattenMenuPaths());
    if ((blockedPaths as string[]).some((p) => !allowedPaths.has(p))) return NextResponse.json({ error: "One or more menu paths are invalid" }, { status: 400 });
    const auth = await authorizeTarget(userId, companyId);
    if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

    await prisma.$transaction(async (tx) => {
      await tx.userMenuAccess.deleteMany({ where: { userId, companyId } });
      if ((blockedPaths as string[]).length) {
        await tx.userMenuAccess.createMany({ data: (blockedPaths as string[]).map((menuPath) => ({ userId, companyId, menuPath, allowed: false })) });
      }
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("POST user-menu-access error:", error);
    return NextResponse.json({ error: "Unable to save menu access" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const userId = positiveInt(searchParams.get("userId"));
    const companyId = positiveInt(searchParams.get("companyId"));
    if (!userId || !companyId) return NextResponse.json({ error: "Valid userId and companyId are required" }, { status: 400 });
    const auth = await authorizeTarget(userId, companyId);
    if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
    await prisma.userMenuAccess.deleteMany({ where: { userId, companyId } });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("DELETE user-menu-access error:", error);
    return NextResponse.json({ error: "Unable to reset menu access" }, { status: 500 });
  }
}
