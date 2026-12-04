import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentCompanyId, getCurrentUserId } from "@/lib/company-context";
import { getUserCompanyPermissions } from "@/lib/user-company-permissions";
import { checkLowStock } from "@/lib/stock-alerts";
import {
  canChangeInvoiceBillFormat,
  isInvoiceBillFormat,
} from "@/lib/invoice-bill-format";

interface ItemInput {
  productId: number;
  quantity: number;
  unitPrice: number;
  gstRate?: number;
}
interface InvoiceInput {
  customerId?: number;
  items?: ItemInput[];
  gstMode?: "GST_VISIBLE" | "GST_INCLUDED_HIDDEN" | "GST_IGST" | "NO_GST" | "GST_ITEM_WISE";
  taxRate?: number;
  discountAmount?: number;
  paymentMode?: string;
  cashReceived?: number;
  remarks?: string;
  salesPerson?: string;
  billFormat?: string;
}

function round2(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export async function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const companyId = await getCurrentCompanyId();
    const userId = await getCurrentUserId();
    const permissions = await getUserCompanyPermissions(userId, companyId);
    if (!permissions) return NextResponse.json({ error: "User is not assigned to this company" }, { status: 403 });

    const { id: rawId } = await context.params;
    const id = Number(rawId);
    if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: "Invalid invoice ID" }, { status: 400 });

    const invoice = await prisma.invoice.findFirst({
      where: {
        id,
        companyId,
        deletedAt: null,
        ...(permissions.branchId ? { branchId: permissions.branchId } : {}),
        ...(!permissions.canViewAllBills ? { createdByUserId: userId } : {}),
      },
      include: {
        company: {
          select: {
            companyName: true,
            gstNumber: true,
            gstStateCode: true,
            stateName: true,
            address: true,
            phone: true,
            email: true,
            logo: true,
            panNumber: true,
            city: true,
            pincode: true,
            bankAccountHolder: true,
            bankAccountNumber: true,
            bankIfsc: true,
            bankName: true,
            bankBranch: true,
          },
        },
        customer: {
          select: {
            id: true,
            customerName: true,
            phone: true,
            email: true,
            address: true,
            addressLine2: true,
            city: true,
            pincode: true,
            stateCode: true,
            stateName: true,
            gstNumber: true,
          },
        },
        createdByUser: { select: { id: true, name: true, email: true } },
        payments: {
          select: {
            amount: true,
            paymentMethod: true,
            paymentDate: true,
            referenceNumber: true,
            notes: true,
          },
          orderBy: { paymentDate: "asc" },
        },
        items: {
          include: {
            product: {
              select: {
                id: true,
                productName: true,
                productCode: true,
                barcode: true,
                category: true,
                currentStock: true,
                gstApplicable: true,
                hsnCode: true,
                unit: true,
                gstMaster: { select: { totalPercentage: true } },
              },
            },
          },
        },
      },
    });
    if (!invoice) return NextResponse.json({ error: "Invoice not found" }, { status: 404 });

    return NextResponse.json({
      success: true,
      invoice: {
        id: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        invoiceDate: invoice.invoiceDate,
        company: invoice.company,
        customer: invoice.customer,
        createdBy: invoice.createdByUser,
        gstMode: invoice.gstMode,
        subtotal: Number(invoice.subtotal),
        discountAmount: Number(invoice.discountAmount),
        taxAmount: Number(invoice.taxAmount),
        grandTotal: Number(invoice.grandTotal),
        paymentStatus: invoice.paymentStatus,
        paymentMode: invoice.paymentMode,
        cashReceived: Number(invoice.cashReceived),
        payments: invoice.payments.map((payment) => ({
          amount: Number(payment.amount),
          paymentMethod: payment.paymentMethod,
          paymentDate: payment.paymentDate,
          referenceNumber: payment.referenceNumber,
          notes: payment.notes,
        })),
        remarks: invoice.remarks || "",
        salesPerson: invoice.salesPerson || "",
        billFormat: invoice.billFormat,
        items: invoice.items.map((item) => ({
          id: item.id,
          productId: item.productId,
          productName: item.productNameSnapshot,
          productCode: item.product.productCode,
          barcode: item.product.barcode,
          category: item.product.category,
          hsnCode: item.product.hsnCode,
          unit: item.product.unit,
          quantity: Number(item.quantity),
          unitPrice: Number(item.unitPrice),
          currentStock: Number(item.product.currentStock),
          gstApplicable: item.product.gstApplicable,
          productGstRate: Number(item.product.gstMaster?.totalPercentage || 0),
          gstPercentage: Number(item.gstPercentage),
          cgstPercentage: Number(item.cgstPercentage),
          sgstPercentage: Number(item.sgstPercentage),
          igstPercentage: Number(item.igstPercentage),
          cgstAmount: Number(item.cgstAmount),
          sgstAmount: Number(item.sgstAmount),
          igstAmount: Number(item.igstAmount),
          taxAmount: Number(item.taxAmount),
          totalAmount: Number(item.totalAmount),
        })),
      },
    });
  } catch (error) {
    console.error("Invoice fetch error:", error);
    return NextResponse.json({ error: "Failed to load invoice" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const companyId = await getCurrentCompanyId();
    const userId = await getCurrentUserId();
    const permissions = await getUserCompanyPermissions(userId, companyId);
    if (!permissions) return NextResponse.json({ error: "User is not assigned to this company" }, { status: 403 });
    if (!permissions.canEditBill) return NextResponse.json({ error: "You do not have permission to edit bills" }, { status: 403 });

    const { id: rawId } = await context.params;
    const id = Number(rawId);
    if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: "Invalid invoice ID" }, { status: 400 });

    const body: InvoiceInput = await request.json();
    if (body.billFormat !== undefined && !isInvoiceBillFormat(body.billFormat)) {
      return NextResponse.json({ error: "Unsupported bill format" }, { status: 400 });
    }
    if (!Array.isArray(body.items) || body.items.length === 0) return NextResponse.json({ error: "At least one item is required" }, { status: 400 });
    for (const item of body.items) {
      if (!Number.isSafeInteger(Number(item.productId)) || Number(item.productId) <= 0 || !Number.isFinite(Number(item.quantity)) || Number(item.quantity) <= 0 || !Number.isFinite(Number(item.unitPrice)) || Number(item.unitPrice) < 0) {
        return NextResponse.json({ error: "Invalid invoice item" }, { status: 400 });
      }
    }

    const existing = await prisma.invoice.findFirst({
      where: {
        id, companyId, deletedAt: null,
        ...(permissions.branchId ? { branchId: permissions.branchId } : {}),
        ...(!permissions.canViewAllBills ? { createdByUserId: userId } : {}),
      },
      include: { items: true },
    });
    if (!existing) return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
    if (!isInvoiceBillFormat(existing.billFormat)) {
      return NextResponse.json({ error: "This invoice has an unsupported saved bill format and cannot be edited." }, { status: 409 });
    }
    if (body.billFormat !== undefined && !canChangeInvoiceBillFormat(existing.billFormat, body.billFormat)) {
      return NextResponse.json({ error: "POS bills must remain in the Touch POS workflow." }, { status: 409 });
    }

    const customerId = Number(body.customerId || 0) || null;
    if (customerId) {
      const customer = await prisma.customer.findFirst({ where: { id: customerId, companyId }, select: { id: true } });
      if (!customer) return NextResponse.json({ error: "Customer not found in your company" }, { status: 404 });
    }
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { gstEnabled: true, gstMode: true, allowInvoiceGstOverride: true, gstStateCode: true, roundOffEnabled: true } });
    if (!company) return NextResponse.json({ error: "Company not configured" }, { status: 500 });
    const productIds = body.items.map((item) => Number(item.productId));
    if (new Set(productIds).size !== productIds.length) return NextResponse.json({ error: "Duplicate product rows are not supported. Combine quantities for each product." }, { status: 400 });

    let gstMode = body.gstMode || existing.gstMode;
    if (!company.gstEnabled) gstMode = "NO_GST";
    else if (gstMode !== "GST_ITEM_WISE" && !company.allowInvoiceGstOverride && company.gstMode) gstMode = company.gstMode;

    const updated = await prisma.$transaction(async (tx) => {
      const products = await tx.product.findMany({ where: { id: { in: productIds }, companyId }, include: { gstMaster: true } });
      if (products.length !== productIds.length) throw new Error("One or more products not found in your company");
      const oldQty = new Map<number, number>();
      for (const item of existing.items) oldQty.set(item.productId, (oldQty.get(item.productId) || 0) + Number(item.quantity));
      for (const item of body.items!) {
        const product = products.find((p) => p.id === Number(item.productId))!;
        const available = Number(product.currentStock) + (oldQty.get(product.id) || 0);
        if (available < Number(item.quantity)) throw new Error(`Insufficient stock for ${product.productName}. Available: ${available}, Requested: ${item.quantity}`);
      }

      const invoiceSubtotal = round2(body.items!.reduce((sum, item) => sum + Number(item.unitPrice) * Number(item.quantity), 0));
      const discount = Math.min(Math.max(0, Number(body.discountAmount || 0)), invoiceSubtotal);
      const noGst = gstMode === "NO_GST";
      const itemWise = gstMode === "GST_ITEM_WISE";
      const customer = customerId ? await tx.customer.findFirst({ where: { id: customerId, companyId }, select: { stateCode: true } }) : null;
      const interstate = gstMode === "GST_IGST" || Boolean(company.gstStateCode && customer?.stateCode && company.gstStateCode !== customer.stateCode);
      let allocated = 0;
      const calculated = body.items!.map((input, index) => {
        const product = products.find((p) => p.id === Number(input.productId))!;
        const subtotal = round2(Number(input.unitPrice) * Number(input.quantity));
        const share = invoiceSubtotal > 0 ? (index === body.items!.length - 1 ? round2(discount - allocated) : round2(subtotal / invoiceSubtotal * discount)) : 0;
        allocated = round2(allocated + share);
        const taxable = Math.max(0, round2(subtotal - share));
        const rate = noGst ? 0 : itemWise ? Number(input.gstRate ?? (product.gstApplicable ? product.gstMaster?.totalPercentage || 0 : 0)) : Number(body.taxRate ?? 0);
        const tax = round2(taxable * rate / 100);
        const cgst = !noGst && !interstate ? round2(tax / 2) : 0;
        const sgst = !noGst && !interstate ? round2(tax - cgst) : 0;
        const igst = !noGst && interstate ? tax : 0;
        return {
          productId: product.id, productNameSnapshot: product.productName,
          quantity: Number(input.quantity), unitPrice: Number(input.unitPrice), subtotal,
          gstPercentage: rate, cgstPercentage: !noGst && !interstate ? rate / 2 : 0,
          sgstPercentage: !noGst && !interstate ? rate / 2 : 0,
          igstPercentage: !noGst && interstate ? rate : 0,
          cgstAmount: cgst, sgstAmount: sgst, igstAmount: igst,
          taxAmount: round2(cgst + sgst + igst), totalAmount: round2(taxable + cgst + sgst + igst),
        };
      });
      const taxTotal = round2(calculated.reduce((sum, item) => sum + item.taxAmount, 0));
      let grandTotal = round2(invoiceSubtotal - discount + taxTotal);
      if (company.roundOffEnabled) grandTotal = Math.round(grandTotal);
      const paymentMode = body.paymentMode || existing.paymentMode || "CASH";
      const cashReceived = Math.max(0, Number(body.cashReceived || 0));
      if (cashReceived > 0 && !permissions.canSettleBill) throw new Error("You do not have permission to settle bills");
      const paymentStatus = paymentMode === "COMPLIMENT" || cashReceived >= grandTotal && cashReceived > 0 ? "PAID" : cashReceived > 0 ? "PARTIAL" : "PENDING";

      const invoice = await tx.invoice.update({
        where: { id: existing.id },
        data: {
          customerId, subtotal: invoiceSubtotal, discountAmount: discount, taxAmount: taxTotal,
          grandTotal, gstMode, paymentStatus, paymentMode, cashReceived,
          billFormat: body.billFormat ?? existing.billFormat,
          remarks: body.remarks ?? null, salesPerson: body.salesPerson ?? null,
        },
      });
      await tx.invoiceItem.deleteMany({ where: { invoiceId: existing.id } });
      await tx.invoiceItem.createMany({ data: calculated.map((item) => ({ ...item, invoiceId: existing.id })) });

      const allIds = new Set<number>([...oldQty.keys(), ...productIds]);
      for (const productId of allIds) {
        const product = await tx.product.findFirst({ where: { id: productId, companyId } });
        if (!product) continue;
        const before = Number(product.currentStock);
        const delta = (oldQty.get(productId) || 0) - (body.items!.find((item) => Number(item.productId) === productId)?.quantity || 0);
        if (delta === 0) continue;
        const balance = round2(before + delta);
        await tx.product.update({ where: { id: productId }, data: { currentStock: balance } });
        await tx.inventoryLedger.create({ data: {
          companyId, productId,
          quantityIn: delta > 0 ? delta : 0,
          quantityOut: delta < 0 ? Math.abs(delta) : 0,
          balance, referenceType: "SALE", referenceId: invoice.id,
          referenceNumber: invoice.invoiceNumber,
          notes: "Stock adjustment from edited invoice",
          createdByUserId: userId,
        } });
        await checkLowStock(tx, companyId, productId);
      }
      return invoice;
    });

    return NextResponse.json({ success: true, invoice: { id: updated.id, invoiceNumber: updated.invoiceNumber, billFormat: updated.billFormat, grandTotal: Number(updated.grandTotal) } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to update invoice";
    console.error("Invoice update error:", error);
    const clientError = /Insufficient stock|not found in your company|permission|Duplicate product|Invalid invoice/i.test(message);
    return NextResponse.json({ error: clientError ? message : "Failed to update invoice" }, { status: clientError ? 400 : 500 });
  }
}
