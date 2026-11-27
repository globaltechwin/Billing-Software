import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { hashPassword } from "@/lib/auth";
import { getCompanyContext } from "@/lib/company-context";

// GET /api/users — list users based on role visibility
// - Owner (superadmin): sees ALL users across ALL companies
// - Admin / other roles: sees only users in their own company (excluding superadmin/Owner)
export async function GET(request: NextRequest) {
  try {
    const ctx = await getCompanyContext();

    const callerMembership = await prisma.userCompany.findUnique({
      where: { userId_companyId: { userId: ctx.userId, companyId: ctx.companyId } },
      include: { role: { select: { name: true } } },
    });
    if (!callerMembership || !["Owner", "Admin"].includes(callerMembership.role.name)) {
      return NextResponse.json({ error: "Only an Admin or Owner can view the user list" }, { status: 403 });
    }

    const myCompanyRole = await prisma.userCompany.findFirst({
      where: { userId: ctx.userId, companyId: ctx.companyId },
      include: { role: { select: { name: true } } },
    });
    const isOwner = myCompanyRole?.role?.name === "Owner";

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let whereCondition: Record<string, any>;
    if (isOwner) {
      // Owner sees everything — no company filter
      whereCondition = {};
    } else {
      // Non-owner: only their own company
      whereCondition = { companyId: ctx.companyId };
    }

    const userCompanies = await prisma.userCompany.findMany({
      where: whereCondition,
      include: {
        user: { select: { id: true, username: true, name: true, email: true, mobileNumber: true, profileImage: true, isActive: true, createdAt: true } },
        role: { select: { id: true, name: true } },
        company: { select: { id: true, companyName: true } },
        branch: { select: { id: true, branchName: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    const users = userCompanies
      .filter((uc) => {
        // Non-owner users cannot see Owner-role users (hides superadmin from company admins)
        if (!isOwner && uc.role.name === "Owner") return false;
        return true;
      })
      .map((uc) => ({
        id: uc.user.id,
        username: uc.user.username,
        name: uc.user.name,
        email: uc.user.email,
        mobileNumber: uc.user.mobileNumber,
        profileImage: uc.user.profileImage,
        isActive: uc.user.isActive,
        roleId: uc.roleId,
        roleName: uc.role.name,
        companyId: uc.company.id,
        companyName: uc.company.companyName,
        branchId: uc.branchId,
        branchName: uc.branch?.branchName ?? null,
        canSettleBill: uc.canSettleBill,
        canCancelKot: uc.canCancelKot,
        canViewAllBills: uc.canViewAllBills,
        canEditBill: uc.canEditBill,
        tableTypes: uc.tableTypes,
        productCategories: uc.productCategories,
        orderTypes: uc.orderTypes,
        createdAt: uc.createdAt,
      }))
      .filter((user, idx, arr) => arr.findIndex((u) => u.id === user.id) === idx);

    return NextResponse.json({ success: true, users });
  } catch (error) {
    console.error("Users list error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// POST /api/users — create a user in an existing company, or create a clean new company + Admin.
// Only an Owner can create companies. New companies receive no copied products/categories.
export async function POST(request: NextRequest) {
  try {
    const ctx = await getCompanyContext();
    const callerMembership = await prisma.userCompany.findUnique({
      where: { userId_companyId: { userId: ctx.userId, companyId: ctx.companyId } },
      include: { role: { select: { name: true } } },
    });
    if (!callerMembership) {
      return NextResponse.json({ error: "Your account is not assigned to the active company" }, { status: 403 });
    }

    const callerRole = callerMembership.role.name;
    const callerIsOwner = callerRole === "Owner";
    const body = await request.json();
    const {
      username, name, email, mobileNumber, password, roleId,
      companyName, companyId: targetCompanyIdInput, branchId,
      profileImage, tableTypes, productCategories, orderTypes,
      canSettleBill, canCancelKot, canViewAllBills, canEditBill,
    } = body;

    if (typeof username !== "string" || !username.trim() ||
        typeof name !== "string" || !name.trim() ||
        typeof password !== "string" || password.length < 8 ||
        !Number.isInteger(Number(roleId))) {
      return NextResponse.json({ error: "Username, full name, password (at least 8 characters), and a valid role are required" }, { status: 400 });
    }

    const creatingCompany = typeof companyName === "string" && companyName.trim().length > 0;
    if (creatingCompany && !callerIsOwner) {
      return NextResponse.json({ error: "Only an Owner can create a new company" }, { status: 403 });
    }
    if (creatingCompany && targetCompanyIdInput) {
      return NextResponse.json({ error: "Choose either an existing company or a new company, not both" }, { status: 400 });
    }

    let targetCompanyId = ctx.companyId;
    if (targetCompanyIdInput !== undefined && targetCompanyIdInput !== null && String(targetCompanyIdInput).trim() !== "") {
      targetCompanyId = Number(targetCompanyIdInput);
      if (!Number.isInteger(targetCompanyId) || targetCompanyId <= 0) {
        return NextResponse.json({ error: "Invalid company selection" }, { status: 400 });
      }
      if (!callerIsOwner && targetCompanyId !== ctx.companyId) {
        return NextResponse.json({ error: "You can only create users in your own company" }, { status: 403 });
      }
      if (callerIsOwner) {
        const targetCompany = await prisma.company.findUnique({ where: { id: targetCompanyId }, select: { id: true, isActive: true } });
        if (!targetCompany || !targetCompany.isActive) {
          return NextResponse.json({ error: "Selected company does not exist or is inactive" }, { status: 404 });
        }
      } else {
        const membership = await prisma.userCompany.findUnique({ where: { userId_companyId: { userId: ctx.userId, companyId: targetCompanyId } } });
        if (!membership) return NextResponse.json({ error: "You do not have access to this company" }, { status: 403 });
      }
    }

    if (creatingCompany && !companyName.trim()) {
      return NextResponse.json({ error: "Company name is required" }, { status: 400 });
    }
    if (creatingCompany) {
      const duplicateCompany = await prisma.company.findFirst({ where: { companyName: companyName.trim() } });
      if (duplicateCompany) return NextResponse.json({ error: "A company with this name already exists" }, { status: 409 });
    }

    const role = await prisma.role.findUnique({ where: { id: Number(roleId) } });
    if (!role) return NextResponse.json({ error: "Invalid role" }, { status: 400 });
    // Owner is a platform-wide privileged role. Never assign it through ordinary user creation.
    if (role.name === "Owner") {
      return NextResponse.json({ error: "The Owner role cannot be assigned to a newly created user" }, { status: 403 });
    }
    if (creatingCompany && role.name !== "Admin") {
      return NextResponse.json({ error: "The first user for a new company must have the Admin role" }, { status: 400 });
    }
    if (!callerIsOwner && callerRole !== "Admin") {
      return NextResponse.json({ error: "Only an Admin or Owner can create users" }, { status: 403 });
    }
    if (!callerIsOwner && role.name === "Admin") {
      return NextResponse.json({ error: "Only an Owner can assign the Admin role" }, { status: 403 });
    }

    const normalizedUsername = username.trim();
    const existingUsername = await prisma.user.findUnique({ where: { username: normalizedUsername } });
    if (existingUsername) return NextResponse.json({ error: "Username already exists" }, { status: 409 });

    const userEmail = typeof email === "string" && email.trim() ? email.trim().toLowerCase() : `${normalizedUsername}@billora.local`;
    const existingEmail = await prisma.user.findUnique({ where: { email: userEmail } });
    if (existingEmail) return NextResponse.json({ error: "Email already exists" }, { status: 409 });

    if (branchId !== undefined && branchId !== null && !creatingCompany) {
      const branch = await prisma.branch.findFirst({ where: { id: Number(branchId), companyId: targetCompanyId, isActive: true }, select: { id: true } });
      if (!branch) return NextResponse.json({ error: "Selected branch does not belong to the selected company" }, { status: 400 });
    }

    const hashedPassword = await hashPassword(password);
    const result = await prisma.$transaction(async (tx) => {
      let companyId = targetCompanyId;
      let assignedBranchId: number | null = branchId ? Number(branchId) : null;

      if (creatingCompany) {
        // Create a company with blank company-specific master data. No products, categories,
        // customers, invoices, or settings are copied from the creator's company.
        const company = await tx.company.create({
          data: {
            companyName: companyName.trim(), address: "", phone: "", email: userEmail,
            gstEnabled: true, gstMode: "GST_VISIBLE", isActive: true,
            // Enable custom GST rates by default for every newly created Admin company.
            allowCustomGstRate: true,
            createdByUserId: ctx.userId, stateName: "",
          },
        });
        const headOffice = await tx.branch.create({
          data: {
            companyId: company.id, branchName: "Head Office", branchType: "Head Office",
            isHeadOffice: true, isDefault: true, isActive: true,
            createdByUserId: ctx.userId,
          },
          select: { id: true },
        });
        companyId = company.id;
        assignedBranchId = headOffice.id;

        const ownerRole = await tx.role.findUnique({ where: { name: "Owner" }, select: { id: true } });
        if (!ownerRole) throw new Error("Owner role is missing. Run the role seed before creating companies.");
        // Allow the platform Owner to switch into and administer the new company later.
        await tx.userCompany.create({
          data: { userId: ctx.userId, companyId, roleId: ownerRole.id, branchId: headOffice.id },
        });
      } else if (!assignedBranchId) {
        const defaultBranch = await tx.branch.findFirst({
          where: { companyId, isActive: true }, orderBy: [{ isDefault: "desc" }, { isHeadOffice: "desc" }, { id: "asc" }], select: { id: true },
        });
        assignedBranchId = defaultBranch?.id ?? null;
      }

      // If an Owner manages a legacy company they were not previously assigned to,
      // create their Owner membership so the company switcher and access context agree.
      if (!creatingCompany && callerIsOwner && companyId !== ctx.companyId) {
        const existingOwnerMembership = await tx.userCompany.findUnique({
          where: { userId_companyId: { userId: ctx.userId, companyId } }, select: { id: true },
        });
        if (!existingOwnerMembership) {
          const ownerRole = await tx.role.findUnique({ where: { name: "Owner" }, select: { id: true } });
          if (!ownerRole) throw new Error("Owner role is missing. Run the role seed before creating companies.");
          await tx.userCompany.create({
            data: { userId: ctx.userId, companyId, roleId: ownerRole.id, branchId: assignedBranchId },
          });
        }
      }

      const user = await tx.user.create({
        data: {
          username: normalizedUsername, name: name.trim(), email: userEmail,
          mobileNumber: typeof mobileNumber === "string" && mobileNumber.trim() ? mobileNumber.trim() : null,
          profileImage: typeof profileImage === "string" && profileImage.trim() ? profileImage.trim() : null,
          password: hashedPassword, defaultCompanyId: companyId, roleId: role.id, isActive: true,
        },
      });

      await tx.userCompany.create({
        data: {
          userId: user.id, companyId, roleId: role.id, branchId: assignedBranchId,
          // A new company starts with no per-user restrictions inherited from the creator.
          tableTypes: creatingCompany ? undefined : (Array.isArray(tableTypes) ? tableTypes : undefined),
          productCategories: creatingCompany ? undefined : (Array.isArray(productCategories) ? productCategories : undefined),
          orderTypes: creatingCompany ? undefined : (Array.isArray(orderTypes) ? orderTypes : undefined),
          canSettleBill: typeof canSettleBill === "boolean" ? canSettleBill : true,
          canCancelKot: typeof canCancelKot === "boolean" ? canCancelKot : false,
          canViewAllBills: typeof canViewAllBills === "boolean" ? canViewAllBills : true,
          canEditBill: typeof canEditBill === "boolean" ? canEditBill : false,
        },
      });
      return { user, companyId, branchId: assignedBranchId };
    });

    return NextResponse.json({
      success: true,
      user: { id: result.user.id, username: result.user.username, name: result.user.name, roleName: role.name },
      company: { id: result.companyId, created: creatingCompany },
      branchId: result.branchId,
      initialSetupRequired: creatingCompany,
      initialSetup: creatingCompany ? ["Complete Company Settings", "Add product categories", "Add products", "Review GST settings"] : [],
    }, { status: 201 });
  } catch (error) {
    console.error("User creation error:", error);
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json({ error: message === "Owner role is missing. Run the role seed before creating companies." ? message : "Unable to create user. Check the supplied details and try again." }, { status: 500 });
  }
}

// PATCH /api/users — update a user
export async function PATCH(request: NextRequest) {
  try {
    const ctx = await getCompanyContext();

    const body = await request.json();
    const { userId, name, email, mobileNumber, roleId, isActive, companyId, branchId, profileImage, tableTypes, productCategories, orderTypes, canSettleBill, canCancelKot, canViewAllBills, canEditBill } = body;

    if (!userId) {
      return NextResponse.json({ error: "userId is required" }, { status: 400 });
    }

    // Resolve target company: explicit companyId, else the caller's active company
    const targetCompanyId = companyId ? parseInt(companyId, 10) : ctx.companyId;

    // Verify caller belongs to the target company
    const callerCompany = await prisma.userCompany.findUnique({
      where: { userId_companyId: { userId: ctx.userId, companyId: ctx.companyId } },
      include: { role: { select: { name: true } } },
    });
    if (!callerCompany || !(callerCompany.role.name === "Owner" || callerCompany.role.name === "Admin")) {
      return NextResponse.json({ error: "Only an Admin or Owner can update users" }, { status: 403 });
    }
    if (targetCompanyId !== ctx.companyId && callerCompany.role.name !== "Owner") {
      return NextResponse.json({ error: "You can only update users in your own company" }, { status: 403 });
    }
    if (targetCompanyId !== ctx.companyId && callerCompany.role.name === "Owner") {
      const targetCompany = await prisma.company.findUnique({ where: { id: targetCompanyId }, select: { id: true, isActive: true } });
      if (!targetCompany || !targetCompany.isActive) return NextResponse.json({ error: "Target company not found or inactive" }, { status: 404 });
    }
    if (!callerCompany) {
      return NextResponse.json(
        { error: "You do not have access to this company" },
        { status: 403 }
      );
    }

    // Verify user belongs to this company
    const userCompany = await prisma.userCompany.findUnique({
      where: { userId_companyId: { userId, companyId: targetCompanyId } },
    });
    if (!userCompany) {
      return NextResponse.json({ error: "User not found in this company" }, { status: 404 });
    }

    const targetMembership = await prisma.userCompany.findUnique({
      where: { userId_companyId: { userId, companyId: targetCompanyId } },
      include: { role: { select: { name: true } } },
    });
    if (!targetMembership) return NextResponse.json({ error: "User not found in this company" }, { status: 404 });
    if (targetMembership.role.name === "Owner") return NextResponse.json({ error: "Owner accounts cannot be modified from User Creation" }, { status: 403 });
    if (roleId !== undefined) {
      const nextRole = await prisma.role.findUnique({ where: { id: Number(roleId) }, select: { name: true } });
      if (!nextRole || nextRole.name === "Owner") return NextResponse.json({ error: "Invalid or restricted role" }, { status: 400 });
      if (callerCompany.role.name !== "Owner" && nextRole.name === "Admin") return NextResponse.json({ error: "Only an Owner can assign the Admin role" }, { status: 403 });
    }
    if (branchId !== undefined && branchId !== null) {
      const branch = await prisma.branch.findFirst({ where: { id: Number(branchId), companyId: targetCompanyId, isActive: true }, select: { id: true } });
      if (!branch) return NextResponse.json({ error: "Selected branch does not belong to this company" }, { status: 400 });
    }

    const updateData: Record<string, unknown> = {};
    if (name !== undefined) updateData.name = name;
    if (email !== undefined) updateData.email = email;
    if (mobileNumber !== undefined) updateData.mobileNumber = mobileNumber;
    if (profileImage !== undefined) updateData.profileImage = profileImage || null;
    if (isActive !== undefined) updateData.isActive = isActive;

    if (Object.keys(updateData).length > 0) {
      await prisma.user.update({ where: { id: userId }, data: updateData });
    }

    // Handle company reassignment (superadmin moves user to different company)
    if (companyId && companyId !== ctx.companyId && userCompany.companyId !== targetCompanyId) {
      await prisma.userCompany.delete({
        where: { userId_companyId: { userId, companyId: userCompany.companyId } },
      });
      await prisma.userCompany.create({
        data: {
          userId, companyId: targetCompanyId, roleId: roleId || userCompany.roleId,
          tableTypes: tableTypes || null,
          productCategories: productCategories || null,
          orderTypes: orderTypes || null,
        },
      });
    } else {
      const ucUpdateData: Record<string, unknown> = {};
      if (roleId !== undefined && roleId !== userCompany.roleId) ucUpdateData.roleId = roleId;
      if (tableTypes !== undefined) ucUpdateData.tableTypes = tableTypes;
      if (productCategories !== undefined) ucUpdateData.productCategories = productCategories;
      if (orderTypes !== undefined) ucUpdateData.orderTypes = orderTypes;
      if (branchId !== undefined) ucUpdateData.branchId = branchId === null ? null : Number(branchId);
      if (canSettleBill !== undefined) ucUpdateData.canSettleBill = Boolean(canSettleBill);
      if (canCancelKot !== undefined) ucUpdateData.canCancelKot = Boolean(canCancelKot);
      if (canViewAllBills !== undefined) ucUpdateData.canViewAllBills = Boolean(canViewAllBills);
      if (canEditBill !== undefined) ucUpdateData.canEditBill = Boolean(canEditBill);
      if (Object.keys(ucUpdateData).length > 0) {
        await prisma.userCompany.update({
          where: { userId_companyId: { userId, companyId: targetCompanyId } },
          data: ucUpdateData,
        });
      }
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("User update error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// DELETE /api/users — delete a user from current company
export async function DELETE(request: NextRequest) {
  try {
    const ctx = await getCompanyContext();
    const callerMembership = await prisma.userCompany.findUnique({
      where: { userId_companyId: { userId: ctx.userId, companyId: ctx.companyId } },
      include: { role: { select: { name: true } } },
    });
    if (!callerMembership || !["Owner", "Admin"].includes(callerMembership.role.name)) {
      return NextResponse.json({ error: "Only an Admin or Owner can remove users" }, { status: 403 });
    }
    const { searchParams } = new URL(request.url);
    const userIdParam = searchParams.get("userId");
    const companyIdParam = searchParams.get("companyId");

    if (!userIdParam) {
      return NextResponse.json({ error: "userId is required" }, { status: 400 });
    }

    const targetUserId = parseInt(userIdParam, 10);
    const targetCompanyId = companyIdParam ? parseInt(companyIdParam, 10) : ctx.companyId;

    // Cannot delete yourself
    if (targetUserId === ctx.userId) {
      return NextResponse.json({ error: "Cannot delete your own account" }, { status: 400 });
    }

    // Verify the user belongs to this company
    if (targetCompanyId !== ctx.companyId && callerMembership.role.name !== "Owner") {
      return NextResponse.json({ error: "You can only remove users from your own company" }, { status: 403 });
    }
    const userCompany = await prisma.userCompany.findUnique({
      where: { userId_companyId: { userId: targetUserId, companyId: targetCompanyId } },
      include: { role: { select: { name: true } } },
    });
    if (!userCompany) {
      return NextResponse.json({ error: "User not found in this company" }, { status: 404 });
    }
    if (userCompany.role.name === "Owner" || (callerMembership.role.name !== "Owner" && userCompany.role.name === "Admin")) {
      return NextResponse.json({ error: "You do not have permission to remove this role" }, { status: 403 });
    }

    // Delete the UserCompany mapping
    await prisma.userCompany.delete({
      where: { userId_companyId: { userId: targetUserId, companyId: targetCompanyId } },
    });

    // If user has no remaining company memberships, deactivate them
    const remaining = await prisma.userCompany.count({
      where: { userId: targetUserId },
    });
    if (remaining === 0) {
      await prisma.user.update({
        where: { id: targetUserId },
        data: { isActive: false },
      });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("User deletion error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
