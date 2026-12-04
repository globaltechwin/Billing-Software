export const INVOICE_BILL_FORMATS = [
  "INVOICE",
  "QUOTATION",
  "A4_BILL",
  "A5_BILL",
  "POS_BILL",
] as const;

export type InvoiceBillFormat = (typeof INVOICE_BILL_FORMATS)[number];

export function isInvoiceBillFormat(value: unknown): value is InvoiceBillFormat {
  return INVOICE_BILL_FORMATS.some((format) => format === value);
}

export function canChangeInvoiceBillFormat(current: unknown, next: unknown): boolean {
  return isInvoiceBillFormat(current) &&
    isInvoiceBillFormat(next) &&
    (current === "POS_BILL") === (next === "POS_BILL");
}
