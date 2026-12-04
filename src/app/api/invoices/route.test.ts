import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST } from "./route";

const { cachedFn } = vi.hoisted(() => {
  const fnCache = new Map<string, ReturnType<typeof vi.fn>>();
  function cachedFn(key: string) {
    if (!fnCache.has(key)) fnCache.set(key, vi.fn().mockResolvedValue(null));
    return fnCache.get(key)!;
  }
  return { cachedFn };
});

vi.mock("@/lib/prisma", () => ({ prisma: new Proxy({}, {
  get(_target, model) {
    const key = String(model);
    if (key === "$transaction") return cachedFn(key);
    return new Proxy({}, {
      get(_delegate, method) {
        return cachedFn(`${key}.${String(method)}`);
      },
    });
  },
}) }));
vi.mock("@/lib/company-context", () => ({
  getCurrentCompanyId: vi.fn().mockResolvedValue(6),
  getCurrentUserId: vi.fn().mockResolvedValue(23),
}));
vi.mock("@/lib/user-company-permissions", () => ({
  getUserCompanyPermissions: vi.fn().mockResolvedValue({
    canViewAllBills: true,
    canEditBill: true,
    canSettleBill: true,
    branchId: null,
  }),
}));
vi.mock("@/lib/invoice-number", () => ({
  generateInvoiceNumber: vi.fn().mockResolvedValue("INV-00042"),
}));
vi.mock("@/lib/stock-alerts", () => ({ checkLowStock: vi.fn() }));

describe("/api/invoices bill format continuity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns the saved bill format in invoice list rows", async () => {
    cachedFn("invoice.findMany").mockResolvedValue([{
      id: 42,
      invoiceNumber: "INV-00042",
      invoiceDate: new Date("2026-12-01T00:00:00.000Z"),
      billFormat: "A5_BILL",
      customer: null,
      createdByUser: null,
      deletedByUser: null,
      _count: { items: 1 },
      gstMode: "NO_GST",
      paymentMode: "CASH",
      subtotal: 10,
      discountAmount: 0,
      taxAmount: 0,
      grandTotal: 10,
      cashReceived: 10,
      paymentStatus: "PAID",
      invoiceStatus: "COMPLETED",
      salesPerson: null,
      remarks: null,
      deletedAt: null,
      deleteReason: null,
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
    }]);
    cachedFn("invoice.count").mockResolvedValue(1);

    const response = await GET(new NextRequest("http://localhost/api/invoices"));
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.invoices[0].billFormat).toBe("A5_BILL");
  });

  it("persists the selected bill format when creating an invoice", async () => {
    const invoice = {
      id: 42,
      invoiceNumber: "INV-00042",
      invoiceDate: new Date("2026-12-01T00:00:00.000Z"),
      subtotal: 10,
      discountAmount: 0,
      taxAmount: 0,
      grandTotal: 10,
      billFormat: "POS_BILL",
      gstMode: "NO_GST",
      paymentStatus: "PAID",
      invoiceStatus: "COMPLETED",
      paymentMode: "CASH",
      cashReceived: 10,
      customerId: null,
    };
    const product = {
      id: 2,
      productName: "Product",
      sellingPrice: 10,
      currentStock: 5,
      gstApplicable: false,
      gstMaster: null,
    };
    const txClient = {
      invoice: { create: cachedFn("tx.invoice.create") },
      invoiceItem: { createMany: cachedFn("tx.invoiceItem.createMany") },
      product: {
        findUnique: cachedFn("tx.product.findUnique"),
        update: cachedFn("tx.product.update"),
      },
      inventoryLedger: { create: cachedFn("tx.inventoryLedger.create") },
    };
    cachedFn("company.findUnique").mockResolvedValue({
      gstEnabled: true,
      allowInvoiceGstOverride: true,
      gstMode: "NO_GST",
      gstStateCode: null,
      roundOffEnabled: false,
    });
    cachedFn("product.findMany").mockResolvedValue([product]);
    cachedFn("tx.invoice.create").mockResolvedValue(invoice);
    cachedFn("tx.product.findUnique").mockResolvedValue(product);
    cachedFn("$transaction").mockImplementation(
      async (callback: (client: typeof txClient) => Promise<unknown>) => callback(txClient),
    );

    const request = new NextRequest("http://localhost/api/invoices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [{ productId: 2, quantity: 1, unitPrice: 10 }],
        gstMode: "NO_GST",
        paymentMode: "CASH",
        cashReceived: 10,
        billFormat: "POS_BILL",
      }),
    });
    const response = await POST(request);
    const data = await response.json();

    expect(response.status).toBe(201);
    expect(cachedFn("tx.invoice.create")).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ billFormat: "POS_BILL" }),
      }),
    );
    expect(data.invoice.billFormat).toBe("POS_BILL");
  });

  it("rejects unknown bill formats instead of silently defaulting", async () => {
    const request = new NextRequest("http://localhost/api/invoices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ billFormat: "UNKNOWN_FORMAT" }),
    });
    const response = await POST(request);

    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("Unsupported bill format");
  });
});
