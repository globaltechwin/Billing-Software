import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { generateInvoiceNumber } from "@/lib/invoice-number";
import { getCurrentCompanyId, getCurrentUserId } from "@/lib/company-context";
import { checkLowStock } from "@/lib/stock-alerts";
import { getUserCompanyPermissions } from "@/lib/user-company-permissions";
import { isInvoiceBillFormat } from "@/lib/invoice-bill-format";

interface InvoiceItemInput {
  productId: number;
  quantity: number;
  unitPrice: number;
  discountPercent: number;
  remarks?: string;
  gstRate?: number;
}

interface InvoiceInput {
  customerId: number;
  items: InvoiceItemInput[];
  gstMode: "GST_VISIBLE" | "GST_INCLUDED_HIDDEN" | "GST_IGST" | "NO_GST" | "GST_ITEM_WISE";
  taxRate?: number;
  discountAmount?: number;
  paymentMode?: string;
  cashReceived?: number;
  remarks?: string;
  branchId?: number;
  salesPerson?: string;
  billFormat?: string;
}

export async function POST(request: NextRequest) {
  try {
    const companyId = await getCurrentCompanyId();
    const userId = await getCurrentUserId();
    const permissions = await getUserCompanyPermissions(userId, companyId);
    if (!permissions) return NextResponse.json({ error: "User is not assigned to this company" }, { status: 403 });

    const body: InvoiceInput = await request.json();
    const { customerId, items, gstMode, taxRate: clientTaxRate, discountAmount, paymentMode, cashReceived, remarks, branchId, salesPerson, billFormat } = body;
    if (billFormat !== undefined && !isInvoiceBillFormat(billFormat)) {
      return NextResponse.json({ error: "Unsupported bill format" }, { status: 400 });
    }
    if (Number(body.cashReceived || 0) > 0 && !permissions.canSettleBill) {
      return NextResponse.json({ error: "You do not have permission to settle bills" }, { status: 403 });
    }
    if (permissions.branchId && branchId && Number(branchId) !== permissions.branchId) {
      return NextResponse.json({ error: "You are not assigned to the selected branch" }, { status: 403 });
    }
    const effectiveBranchId = permissions.branchId ?? (branchId ? Number(branchId) : null);
    if (effectiveBranchId) {
      const assignedBranch = await prisma.branch.findFirst({ where: { id: effectiveBranchId, companyId, isActive: true }, select: { id: true } });
      if (!assignedBranch) return NextResponse.json({ error: "Invalid branch for this company" }, { status: 400 });
    }
    

    if (!items || items.length === 0) {
      return NextResponse.json(
        { error: "At least one item is required" },
        { status: 400 }
      );
    }

    const company = await prisma.company.findUnique({ where: { id: companyId } });
    if (!company) {
      return NextResponse.json(
        { error: "Company not configured" },
        { status: 500 }
      );
    }

    // Enforce global GST settings: master switch + per-invoice override policy
    let effectiveGstMode = gstMode;
    if (!company.gstEnabled) {
      effectiveGstMode = "NO_GST";
    } else if (effectiveGstMode !== "GST_ITEM_WISE" && !company.allowInvoiceGstOverride && company.gstMode) {
      effectiveGstMode = company.gstMode;
    }

    let customer: { id: number; customerName: string; stateCode: string; stateName: string } | null = null;
    if (customerId) {
      customer = await prisma.customer.findFirst({
        where: { id: customerId, companyId },
      });
      if (!customer) {
        return NextResponse.json(
          { error: "Customer not found in your company" },
          { status: 404 }
        );
      }
    }

    const productIds = items.map((i) => i.productId);
    const products = await prisma.product.findMany({
      where: { id: { in: productIds }, companyId },
      include: { gstMaster: true },
    });

    if (products.length !== productIds.length) {
      return NextResponse.json(
        { error: "One or more products not found in your company" },
        { status: 404 }
      );
    }

    for (const item of items) {
      const product = products.find((p) => p.id === item.productId)!;
      if (Number(product.currentStock) < item.quantity) {
        return NextResponse.json(
          { error: `Insufficient stock for ${product.productName}. Available: ${product.currentStock}, Requested: ${item.quantity}` },
          { status: 400 }
        );
      }
    }

    const invoiceNumber = await generateInvoiceNumber(companyId);

    let invoiceSubtotal = 0;

    const invoiceItems = items.map((item) => {
      const product = products.find((p) => p.id === item.productId)!;
      const unitPrice = item.unitPrice || Number(product.sellingPrice);
      const quantity = item.quantity;
      const itemSubtotal = unitPrice * quantity;

      invoiceSubtotal += itemSubtotal;

      return {
        productId: product.id,
        productNameSnapshot: product.productName,
        quantity,
        unitPrice,
        subtotal: itemSubtotal,
        gstPercentage: 0,
        cgstPercentage: 0,
        sgstPercentage: 0,
        igstPercentage: 0,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: 0,
        taxAmount: 0,
        totalAmount: itemSubtotal,
      };
    });

    // Apply the bill-level discount proportionally before calculating GST.
    // This keeps the saved invoice totals consistent with the billing page.
    const itemDiscountTotal = Math.min(
      Math.max(0, Number(discountAmount || 0)),
      invoiceSubtotal,
    );
    const isNoGst = effectiveGstMode === "NO_GST";
    const isItemWise = effectiveGstMode === "GST_ITEM_WISE";
    const isInterstate =
      effectiveGstMode === "GST_IGST" ||
      Boolean(company.gstStateCode && customer?.stateCode &&
        company.gstStateCode !== customer.stateCode);
    let allocatedDiscount = 0;

    for (let index = 0; index < invoiceItems.length; index += 1) {
      const item = invoiceItems[index];
      const product = products.find((p) => p.id === item.productId)!;
      const inputItem = items.find((i) => i.productId === item.productId);

      let rate = 0;
      if (!isNoGst) {
        if (isItemWise) {
          rate = inputItem?.gstRate ??
            (product.gstApplicable !== false ? Number(product.gstMaster?.totalPercentage || 0) : 0);
        } else {
          rate = Number(clientTaxRate || 0);
        }
      }

      const discountShare = invoiceSubtotal > 0
        ? (index === invoiceItems.length - 1
            ? itemDiscountTotal - allocatedDiscount
            : Math.round((item.subtotal / invoiceSubtotal) * itemDiscountTotal * 100) / 100)
        : 0;
      allocatedDiscount += discountShare;
      const taxableBase = Math.max(0, item.subtotal - discountShare);
      const itemTax = Math.round((taxableBase * rate / 100 + Number.EPSILON) * 100) / 100;

      item.gstPercentage = rate;
      item.cgstPercentage = isNoGst || isInterstate ? 0 : rate / 2;
      item.sgstPercentage = isNoGst || isInterstate ? 0 : rate / 2;
      item.igstPercentage = !isNoGst && isInterstate ? rate : 0;
      item.cgstAmount = isNoGst || isInterstate ? 0 : Math.round((itemTax / 2 + Number.EPSILON) * 100) / 100;
      item.sgstAmount = isNoGst || isInterstate ? 0 : Math.round((itemTax - item.cgstAmount + Number.EPSILON) * 100) / 100;
      item.igstAmount = !isNoGst && isInterstate ? itemTax : 0;
      item.taxAmount = item.cgstAmount + item.sgstAmount + item.igstAmount;
      // The line total is discounted taxable value plus tax. POS display uses
      // the original item subtotal separately when showing the bill discount.
      item.totalAmount = taxableBase + item.taxAmount;
    }

    // Match the billing form's whole-bill rounding for flat-rate GST modes.
    // Item-wise GST intentionally rounds each product's tax independently.
    if (!isNoGst && !isItemWise && invoiceItems.length > 0) {
      const rate = Number(clientTaxRate || 0);
      const discountedSubtotal = Math.max(0, invoiceSubtotal - itemDiscountTotal);
      const targetTax = Math.round((discountedSubtotal * rate / 100 + Number.EPSILON) * 100) / 100;
      const currentTax = invoiceItems.reduce((sum, item) => sum + item.taxAmount, 0);
      const taxDelta = Math.round((targetTax - currentTax + Number.EPSILON) * 100) / 100;
      const lastItem = invoiceItems[invoiceItems.length - 1];
      if (isInterstate) {
        lastItem.igstAmount = Math.max(0, Math.round((lastItem.igstAmount + taxDelta + Number.EPSILON) * 100) / 100);
      } else {
        lastItem.sgstAmount = Math.max(0, Math.round((lastItem.sgstAmount + taxDelta + Number.EPSILON) * 100) / 100);
      }
      lastItem.taxAmount = lastItem.cgstAmount + lastItem.sgstAmount + lastItem.igstAmount;
      lastItem.totalAmount = Math.max(0, lastItem.totalAmount + taxDelta);
    }

    const invoiceTax = invoiceItems.reduce((sum, item) => sum + item.taxAmount, 0);

    let grandTotal = invoiceSubtotal - itemDiscountTotal + invoiceTax;
    if (company.roundOffEnabled) {
      grandTotal = Math.round(grandTotal);
    }

    let paymentStatus: "PAID" | "PENDING" | "PARTIAL" = "PENDING";
    if (paymentMode === "COMPLIMENT") {
      paymentStatus = "PAID";
    } else if (cashReceived && cashReceived >= grandTotal) {
      paymentStatus = "PAID";
    } else if (cashReceived && cashReceived > 0) {
      paymentStatus = "PARTIAL";
    } else if (paymentMode === "CREDIT") {
      paymentStatus = "PENDING";
    }

    const invoice = await prisma.$transaction(async (tx) => {
      const inv = await tx.invoice.create({
        data: {
          invoiceNumber,
          companyId,
          customerId: customerId || null,
          createdByUserId: userId,
          branchId: effectiveBranchId,
          subtotal: invoiceSubtotal,
          discountAmount: itemDiscountTotal,
          taxAmount: invoiceTax,
          grandTotal,
          billFormat: billFormat || "INVOICE",
          gstMode: effectiveGstMode,
          paymentStatus,
          invoiceStatus: "COMPLETED",
          paymentMode: paymentMode || "CASH",
          cashReceived: cashReceived || 0,
          remarks: remarks || null,
          salesPerson: salesPerson || null,
        },
      });

      await tx.invoiceItem.createMany({
        data: invoiceItems.map((item) => ({
          ...item,
          invoiceId: inv.id,
        })),
      });

      for (const item of items) {
        const product = await tx.product.findUnique({ where: { id: item.productId } });
        if (!product) throw new Error(`Product ${item.productId} not found`);

        const newBalance = Number(product.currentStock) - item.quantity;

        await tx.product.update({
          where: { id: item.productId },
          data: { currentStock: newBalance },
        });

        await tx.inventoryLedger.create({
          data: {
            companyId,
            productId: item.productId,
            quantityIn: 0,
            quantityOut: item.quantity,
            balance: newBalance,
            referenceType: "SALE",
            referenceId: inv.id,
            referenceNumber: invoiceNumber,
            createdByUserId: userId,
          },
        });

        await checkLowStock(tx, companyId, item.productId);
      }

      return inv;
    });

    // Auto-create kitchen order if there are kitchen items
    const KITCHEN_CATEGORIES = ["Food", "Beverages", "Desserts", "Starters", "Main Course"];
    try {
      const invoiceWithItems = await prisma.invoice.findUnique({
        where: { id: invoice.id },
        include: {
          items: {
            include: { product: { select: { id: true, category: true, unit: true } } },
          },
          customer: { select: { customerName: true } },
        },
      });

      if (invoiceWithItems) {
        const kitchenItems = invoiceWithItems.items.filter(
          (item) => item.product.category && KITCHEN_CATEGORIES.includes(item.product.category)
        );

        if (kitchenItems.length > 0) {
          const { generateKOTNumber } = await import("@/lib/number-generators");
          const kotNumber = await generateKOTNumber(companyId);

          await prisma.kitchenOrder.create({
            data: {
              kotNumber,
              companyId,
              invoiceId: invoice.id,
              invoiceNumber: invoice.invoiceNumber,
              customerId: invoice.customerId,
              customerName: invoiceWithItems.customer?.customerName || null,
              orderType: "DINE_IN",
              priority: "NORMAL",
              createdByUserId: userId,
              items: {
                createMany: {
                  data: kitchenItems.map((item) => ({
                    productId: item.productId,
                    productNameSnapshot: item.productNameSnapshot,
                    quantity: item.quantity,
                    unit: item.product.unit || null,
                    itemStatus: "NEW",
                  })),
                },
              },
            },
          });
        }
      }
    } catch (kdsError) {
      console.error("Failed to create kitchen order:", kdsError);
      // Don't fail the invoice creation if KDS fails
    }

    const response: Record<string, unknown> = {
      success: true,
      invoice: {
        id: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        invoiceDate: invoice.invoiceDate,
        billFormat: invoice.billFormat,
        subtotal: invoice.subtotal,
        discountAmount: invoice.discountAmount,
        taxAmount: invoice.taxAmount,
        grandTotal: invoice.grandTotal,
        gstMode: invoice.gstMode,
        paymentStatus: invoice.paymentStatus,
        invoiceStatus: invoice.invoiceStatus,
        paymentMode: invoice.paymentMode,
        cashReceived: invoice.cashReceived,
        customer: customer
          ? {
              id: customer.id,
              customerName: customer.customerName,
              stateCode: customer.stateCode,
              stateName: customer.stateName,
            }
          : null,
        items: invoiceItems.map((item) => ({
          productName: item.productNameSnapshot,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          subtotal: item.subtotal,
          ...(effectiveGstMode === "GST_VISIBLE"
            ? {
                gstPercentage: item.gstPercentage,
                cgstPercentage: item.cgstPercentage,
                sgstPercentage: item.sgstPercentage,
                igstPercentage: item.igstPercentage,
                cgstAmount: item.cgstAmount,
                sgstAmount: item.sgstAmount,
                igstAmount: item.igstAmount,
                taxAmount: item.taxAmount,
              }
            : {}),
          totalAmount: item.totalAmount,
        })),
      },
    };

    if (effectiveGstMode === "GST_VISIBLE") {
      (response.invoice as Record<string, unknown>).gstBreakup = {
        subtotal: invoiceSubtotal,
        cgst: invoiceItems.reduce((sum, i) => sum + i.cgstAmount, 0),
        sgst: invoiceItems.reduce((sum, i) => sum + i.sgstAmount, 0),
        igst: invoiceItems.reduce((sum, i) => sum + i.igstAmount, 0),
        tax: invoiceTax,
        discount: itemDiscountTotal,
        grandTotal,
        ...(company.roundOffEnabled && {
          rounding: grandTotal - (invoiceSubtotal + invoiceTax - itemDiscountTotal),
        }),
      };
    }

    return NextResponse.json(response, { status: 201 });
  } catch (error) {
    console.error("Invoice creation error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  try {
    const companyId = await getCurrentCompanyId();
    const userId = await getCurrentUserId();
    const permissions = await getUserCompanyPermissions(userId, companyId);
    if (!permissions) return NextResponse.json({ error: "User is not assigned to this company" }, { status: 403 });

    const { searchParams } = new URL(request.url);
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get("limit") || "50", 10)));
    const search = searchParams.get("search") || "";
    const startDate = searchParams.get("startDate") || "";
    const endDate = searchParams.get("endDate") || "";
    const gstMode = searchParams.get("gstMode") || "";
    const paymentMode = searchParams.get("paymentMode") || "";
    const paymentStatus = searchParams.get("paymentStatus") || "";
    const invoiceStatus = searchParams.get("invoiceStatus") || "";
    const sortField = searchParams.get("sortField") || "createdAt";
    const sortDirection = searchParams.get("sortDirection") === "asc" ? "asc" : "desc";

    const where: Record<string, unknown> = { companyId };
    if (!permissions.canViewAllBills) where.createdByUserId = userId;
    if (permissions.branchId) where.branchId = permissions.branchId;

    // Soft delete filtering: exclude deleted by default, or show only deleted
    const showDeleted = searchParams.get("showDeleted") === "true";
    const deletedByUser = searchParams.get("deletedBy") || "";
    if (showDeleted) {
      where.deletedAt = { not: null };
      if (deletedByUser) {
        where.deletedByUser = { name: { contains: deletedByUser } };
      }
    } else {
      where.deletedAt = null;
    }

    if (search) {
      where.OR = [
        { invoiceNumber: { contains: search } },
        { customer: { customerName: { contains: search } } },
        { customer: { phone: { contains: search } } },
        { salesPerson: { contains: search } },
        { remarks: { contains: search } },
      ];
    }

    if (startDate || endDate) {
      const dateFilter: Record<string, Date> = {};
      if (startDate) dateFilter.gte = new Date(startDate);
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        dateFilter.lte = end;
      }
      where.invoiceDate = dateFilter;
    }

    if (gstMode) where.gstMode = gstMode;
    if (paymentMode) where.paymentMode = paymentMode;
    if (paymentStatus) where.paymentStatus = paymentStatus;
    if (invoiceStatus) where.invoiceStatus = invoiceStatus;

    const allowedSortFields = ["invoiceDate", "createdAt", "grandTotal", "invoiceNumber", "deletedAt"];
    const orderBy = allowedSortFields.includes(sortField)
      ? { [sortField]: sortDirection }
      : { createdAt: "desc" as const };

    const [invoices, total] = await Promise.all([
      prisma.invoice.findMany({
        where,
        include: {
          customer: { select: { customerName: true, phone: true } },
          createdByUser: { select: { name: true } },
          deletedByUser: { select: { name: true } },
          _count: { select: { items: true } },
        },
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.invoice.count({ where }),
    ]);

    const result = invoices.map((inv) => ({
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      invoiceDate: inv.invoiceDate,
      billFormat: inv.billFormat,
      customerName: inv.customer?.customerName || "Walk-in",
      customerPhone: inv.customer?.phone || "",
      gstMode: inv.gstMode,
      paymentMode: inv.paymentMode || "Cash",
      subtotal: Number(inv.subtotal),
      discountAmount: Number(inv.discountAmount),
      taxAmount: Number(inv.taxAmount),
      grandTotal: Number(inv.grandTotal),
      cashReceived: Number(inv.cashReceived),
      paymentStatus: inv.paymentStatus,
      invoiceStatus: inv.invoiceStatus,
      salesPerson: inv.salesPerson || "",
      remarks: inv.remarks || "",
      itemCount: inv._count.items,
      createdBy: inv.createdByUser?.name || "",
      deletedAt: inv.deletedAt,
      deletedBy: inv.deletedByUser?.name || "",
      deleteReason: inv.deleteReason || "",
      createdAt: inv.createdAt,
    }));

    return NextResponse.json({
      success: true,
      invoices: result,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error("Invoice list error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
