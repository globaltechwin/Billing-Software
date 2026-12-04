import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import BillingA4PrintPreview from "./BillingA4PrintPreview";
import BillingA5PrintPreview from "./BillingA5PrintPreview";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const invoiceWithoutCompany = {
  success: true,
  invoice: {
    id: 135,
    invoiceNumber: "INV-00135",
    invoiceDate: "2026-12-01T00:00:00.000Z",
    subtotal: 0,
    discountAmount: 0,
    taxAmount: 0,
    grandTotal: 0,
    gstMode: "NO_GST",
    paymentStatus: "PENDING",
    invoiceStatus: "COMPLETED",
    company: null,
    customer: null,
    items: [],
  },
};

describe("invoice print previews without company data", () => {
  it("renders A4 preview without crashing when company data is absent", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      json: () => Promise.resolve(invoiceWithoutCompany),
    }));

    render(<BillingA4PrintPreview invoiceId={135} onClose={vi.fn()} />);

    expect(await screen.findByText("Tax Invoice — INV-00135")).toBeInTheDocument();
  });

  it("renders A5 preview without crashing when company data is absent", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      json: () => Promise.resolve(invoiceWithoutCompany),
    }));

    render(<BillingA5PrintPreview invoiceId={135} onClose={vi.fn()} />);

    expect(await screen.findByText("Tax Invoice — INV-00135")).toBeInTheDocument();
  });
});
