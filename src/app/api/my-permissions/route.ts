import { NextResponse } from "next/server";
import { getCurrentCompanyId, getCurrentUserId } from "@/lib/company-context";
import { getUserCompanyPermissions } from "@/lib/user-company-permissions";

export async function GET() {
  try {
    const companyId = await getCurrentCompanyId();
    const userId = await getCurrentUserId();
    const permissions = await getUserCompanyPermissions(userId, companyId);
    if (!permissions) return NextResponse.json({ error: "User is not assigned to this company" }, { status: 403 });
    return NextResponse.json({ success: true, permissions });
  } catch (error) {
    console.error("Current user permissions error:", error);
    return NextResponse.json({ error: "Unable to load permissions" }, { status: 500 });
  }
}
