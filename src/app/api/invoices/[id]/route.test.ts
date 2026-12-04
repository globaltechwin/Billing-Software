import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET, PATCH } from "./route";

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
    branchId: null,
  }),
}));
vi.mock("@/lib/stock-alerts", () => ({ checkLowStock: vi.fn() }));

describe("/api/invoices/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns company and print details to users with bill-view permission", async () => {
    cachedFn("invoice.findFirst").mockResolvedValue({
      id: 135,
      invoiceNumber: "INV-00135",
      invoiceDate: new Date("2026-12-01T00:00:00.000Z"),
      company: { companyName: "Live Company", address: "Live Address" },
      customer: { id: 9, customerName: "Live Customer", gstNumber: "GSTIN" },
      createdByUser: { id: 23, name: "Cashier", email: "cashier@example.test" },
      payments: [{ amount: 25, paymentMethod: "CASH", paymentDate: new Date("2026-12-01T00:00:00.000Z"), referenceNumber: null, notes: null }],
      gstMode: "GST_ITEM_WISE",
      subtotal: 100,
      discountAmount: 0,
      taxAmount: 5,
      grandTotal: 105,
      paymentStatus: "PARTIAL",
      paymentMode: "CASH",
      cashReceived: 25,
      remarks: null,
      salesPerson: null,
      billFormat: "A5_BILL",
      items: [{
        id: 1,
        productId: 2,
        productNameSnapshot: "Product",
        quantity: 1,
        unitPrice: 100,
        currentStock: 4,
        gstApplicable: true,
        gstPercentage: 5,
        cgstPercentage: 2.5,
        sgstPercentage: 2.5,
        igstPercentage: 0,
        cgstAmount: 2.5,
        sgstAmount: 2.5,
        igstAmount: 0,
        taxAmount: 5,
        totalAmount: 105,
        product: { hsnCode: "1234", unit: "PCS", currentStock: 4, gstApplicable: true, gstMaster: { totalPercentage: 5 } },
      }],
    });

    const request = new NextRequest("http://localhost/api/invoices/135");
    const response = await GET(request, { params: Promise.resolve({ id: "135" }) });
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.invoice.company.companyName).toBe("Live Company");
    expect(data.invoice.customer.gstNumber).toBe("GSTIN");
    expect(data.invoice.items[0]).toMatchObject({ hsnCode: "1234", unit: "PCS" });
    expect(data.invoice.payments[0].amount).toBe(25);
    expect(data.invoice.billFormat).toBe("A5_BILL");
  });

  it("keeps POS invoices in the Touch POS workflow", async () => {
    cachedFn("invoice.findFirst").mockResolvedValue({
      id: 135,
      billFormat: "A5_BILL",
      items: [{ productId: 2, quantity: 1 }],
    });
    const request = new NextRequest("http://localhost/api/invoices/135", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        billFormat: "POS_BILL",
        items: [{ productId: 2, quantity: 1, unitPrice: 100 }],
      }),
    });

    const response = await PATCH(request, { params: Promise.resolve({ id: "135" }) });
    const data = await response.json();

    expect(response.status).toBe(409);
    expect(data.error).toContain("Touch POS");
    expect(cachedFn("company.findUnique")).not.toHaveBeenCalled();
  });

  it("saves a quotation format on the existing invoice when editing", async () => {
    const existing = {
      id: 135,
      invoiceNumber: "INV-00135",
      billFormat: "A5_BILL",
      gstMode: "NO_GST",
      items: [{ productId: 2, quantity: 1 }],
    };
    const product = {
      id: 2,
      productName: "Product",
      currentStock: 4,
      gstApplicable: false,
      gstMaster: null,
    };
    const txClient = {
      product: {
        findMany: cachedFn("tx.product.findMany"),
        findFirst: cachedFn("tx.product.findFirst"),
        update: cachedFn("tx.product.update"),
      },
      invoice: { update: cachedFn("tx.invoice.update") },
      invoiceItem: {
        deleteMany: cachedFn("tx.invoiceItem.deleteMany"),
        createMany: cachedFn("tx.invoiceItem.createMany"),
      },
      inventoryLedger: { create: cachedFn("tx.inventoryLedger.create") },
    };
    cachedFn("invoice.findFirst").mockResolvedValue(existing);
    cachedFn("company.findUnique").mockResolvedValue({
      gstEnabled: false,
      gstMode: "NO_GST",
      allowInvoiceGstOverride: true,
      gstStateCode: null,
      roundOffEnabled: false,
    });
    cachedFn("tx.product.findMany").mockResolvedValue([product]);
    cachedFn("tx.invoice.update").mockResolvedValue({
      id: 135,
      invoiceNumber: "INV-00135",
      billFormat: "QUOTATION",
      grandTotal: 100,
    });
    cachedFn("$transaction").mockImplementation(
      async (callback: (client: typeof txClient) => Promise<unknown>) => callback(txClient),
    );
    const request = new NextRequest("http://localhost/api/invoices/135", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [{ productId: 2, quantity: 1, unitPrice: 100 }],
        gstMode: "NO_GST",
        billFormat: "QUOTATION",
      }),
    });

    const response = await PATCH(request, { params: Promise.resolve({ id: "135" }) });
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(cachedFn("tx.invoice.update")).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ billFormat: "QUOTATION" }),
      }),
    );
    expect(data.invoice.billFormat).toBe("QUOTATION");
  });
});
