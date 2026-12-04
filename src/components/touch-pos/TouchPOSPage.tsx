"use client";

import { useState, useMemo, useCallback, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import TouchPOSTopBar from "./TouchPOSTopBar";
import POSCategories from "./POSCategories";
import POSProductGrid from "./POSProductGrid";
import POSRightPanel from "./POSRightPanel";
import AddCustomerModal, { type CustomerData } from "./AddCustomerModal";
import { type Product, type CartItem } from "./data";

let nextId = 1;

export default function TouchPOSPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const editId = searchParams.get("edit");
  const [loadedEditId, setLoadedEditId] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState("all");
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<{ id: string; name: string }[]>([{ id: "all", name: "All" }]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [productsError, setProductsError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [cart, setCart] = useState<CartItem[]>([]);
  const [discPercent, setDiscPercent] = useState(0);
  const [discAmount, setDiscAmount] = useState(0);
  const [taxAmount, setTaxAmount] = useState(0);
  const [creditBill, setCreditBill] = useState(false);
  const [complimentBill, setComplimentBill] = useState(false);
  const [remarks, setRemarks] = useState("");
  const [amountGiven, setAmountGiven] = useState(0);
  const [splitEnabled, setSplitEnabled] = useState(false);
  const [selectedPayment, setSelectedPayment] = useState("CASH");
  const [showCustomerModal, setShowCustomerModal] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerData | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [attenders, setAttenders] = useState<{ id: number; name: string }[]>([]);
  const [selectedAttender, setSelectedAttender] = useState("");
  const [paymentAmounts, setPaymentAmounts] = useState<Record<string, number>>({});

  useEffect(() => {
    let cancelled = false;
    async function loadLiveData() {
      setProductsLoading(true);
      setProductsError("");
      try {
        const [productsResponse, categoriesResponse] = await Promise.all([
          fetch("/api/products", { cache: "no-store" }),
          fetch("/api/product-categories", { cache: "no-store" }),
        ]);
        if (!productsResponse.ok) throw new Error("Could not load products from the database.");
        const productsData = await productsResponse.json();
        if (!productsData.success || !Array.isArray(productsData.products)) throw new Error("The products API returned an invalid response.");
        const liveProducts: Product[] = productsData.products
          .filter((p: Record<string, unknown>) => p.isActive !== false)
          .map((p: Record<string, unknown>) => ({
            id: Number(p.id),
            name: String(p.productName ?? ""),
            productCode: typeof p.productCode === "string" ? p.productCode : null,
            barcode: typeof p.barcode === "string" ? p.barcode : null,
            price: Number(p.sellingPrice ?? 0),
            category: String(p.category ?? "Uncategorized"),
            gstRate: Number((p.gstMaster as Record<string, unknown> | undefined)?.totalPercentage ?? 0),
            color: ["bg-amber-100", "bg-green-100", "bg-blue-100", "bg-pink-100", "bg-yellow-100", "bg-purple-100", "bg-red-100", "bg-teal-100"][Number(p.id) % 8],
          }))
          .filter((p: Product) => Number.isFinite(p.id) && p.name.length > 0);
        let liveCategories: { id: string; name: string }[] = [];
        if (categoriesResponse.ok) {
          const categoryData = await categoriesResponse.json();
          if (categoryData.success && Array.isArray(categoryData.categories)) {
            liveCategories = categoryData.categories
              .filter((c: { isActive?: boolean; name?: string }) => c.isActive !== false && typeof c.name === "string")
              .map((c: { name: string }) => ({ id: c.name, name: c.name }));
          }
        }
        const productCategoryNames = liveProducts.map(p => p.category).filter(name => name && name !== "Uncategorized");
        const names = [...new Set([...liveCategories.map(c => c.name), ...productCategoryNames])].sort((a,b) => a.localeCompare(b));
        if (!cancelled) {
          setProducts(liveProducts);
          setCategories([{ id: "all", name: "All" }, ...names.map(name => ({ id: name, name }))]);
          setActiveCategory((current) => current !== "all" && !names.includes(current) ? "all" : current);
        }
      } catch (error) {
        if (!cancelled) setProductsError(error instanceof Error ? error.message : "Could not load live products.");
      } finally {
        if (!cancelled) setProductsLoading(false);
      }
    }
    loadLiveData();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!editId || productsLoading) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(`/api/invoices/${editId}`, { cache: "no-store" });
        const data = await response.json();
        if (!response.ok || !data.success || !data.invoice) {
          throw new Error(data.error || "Could not load this bill for editing.");
        }
        const invoice = data.invoice;
        if (invoice.billFormat !== "POS_BILL") {
          throw new Error("This bill is not a saved Touch POS bill.");
        }
        if (!Array.isArray(invoice.items) || invoice.items.length === 0) {
          throw new Error("This bill has no items to edit.");
        }
        if (cancelled) return;

        const colors = ["bg-amber-100", "bg-green-100", "bg-blue-100", "bg-pink-100", "bg-yellow-100", "bg-purple-100", "bg-red-100", "bg-teal-100"];
        setCart(invoice.items.map((item: {
          id: number;
          productId: number;
          productName: string;
          productCode?: string | null;
          barcode?: string | null;
          category?: string | null;
          quantity: number | string;
          unitPrice: number | string;
          gstPercentage?: number | string;
          productGstRate?: number | string;
        }) => {
          const currentProduct = products.find((product) => product.id === item.productId);
          const product: Product = {
            id: item.productId,
            name: item.productName || currentProduct?.name || "",
            productCode: item.productCode ?? currentProduct?.productCode ?? null,
            barcode: item.barcode ?? currentProduct?.barcode ?? null,
            price: Number(item.unitPrice),
            category: item.category || currentProduct?.category || "Uncategorized",
            gstRate: Number(item.gstPercentage ?? item.productGstRate ?? currentProduct?.gstRate ?? 0),
            color: currentProduct?.color ?? colors[Math.abs(item.productId) % colors.length],
          };
          return { id: nextId++, product, qty: Number(item.quantity) };
        }));
        setSelectedCustomer(invoice.customer ? {
          id: invoice.customer.id,
          name: invoice.customer.customerName || "",
          mobile: invoice.customer.phone || "",
          address: invoice.customer.address || "",
          landmark: invoice.customer.addressLine2 || "",
          additionalMobile: "",
          wallet: "",
          attender: "",
        } : null);
        setDiscAmount(Number(invoice.discountAmount) || 0);
        setDiscPercent(0);
        setTaxAmount(Number(invoice.taxAmount) || 0);
        setRemarks(invoice.remarks || "");
        setSelectedAttender(invoice.salesPerson || "");
        const savedPaymentMode = invoice.paymentMode || "CASH";
        setCreditBill(savedPaymentMode === "CREDIT");
        setComplimentBill(savedPaymentMode === "COMPLIMENT");
        setSelectedPayment(
          savedPaymentMode === "CREDIT" || savedPaymentMode === "COMPLIMENT"
            ? "CASH"
            : savedPaymentMode,
        );
        setAmountGiven(Number(invoice.cashReceived) || 0);
        setLoadedEditId(editId);
      } catch (error) {
        if (!cancelled) {
          alert(error instanceof Error ? error.message : "Could not load this bill for editing.");
          router.replace("/view-bill/bill-list");
        }
      }
    })();
    return () => { cancelled = true; };
  }, [editId, productsLoading, products, router]);

  useEffect(() => {
    const onChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/users", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return;
        const data = await response.json();
        if (!cancelled && data.success && Array.isArray(data.users)) {
          setAttenders(data.users
            .filter((user: { isActive?: boolean }) => user.isActive !== false)
            .map((user: { id: number; name: string }) => ({ id: user.id, name: user.name }))
            .filter((user: { name: string }) => user.name.trim().length > 0));
        }
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  const filteredProducts = useMemo(() => {
    let items = products;
    if (activeCategory !== "all") {
      items = items.filter((p) => p.category === activeCategory);
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      items = items.filter((p) => p.name.toLowerCase().includes(q) || (p.productCode ?? "").toLowerCase().includes(q) || (p.barcode ?? "").toLowerCase().includes(q));
    }
    return items;
  }, [products, activeCategory, searchQuery]);

  const total = useMemo(() => {
    const subtotal = cart.reduce((sum, item) => sum + item.product.price * item.qty, 0);
    const discount = discAmount + subtotal * Math.max(0, discPercent) / 100;
    return Math.max(0, subtotal - discount + taxAmount);
  }, [cart, discAmount, discPercent, taxAmount]);

  const handleAddProduct = useCallback((product: Product) => {
    setCart((prev) => {
      const existing = prev.find((item) => item.product.id === product.id);
      if (existing) {
        return prev.map((item) =>
          item.product.id === product.id ? { ...item, qty: item.qty + 1 } : item
        );
      }
      return [...prev, { id: nextId++, product, qty: 1 }];
    });
  }, []);

  const handleUpdateQty = useCallback((id: number, qty: number) => {
    if (qty <= 0) {
      setCart((prev) => prev.filter((item) => item.id !== id));
    } else {
      setCart((prev) =>
        prev.map((item) => (item.id === id ? { ...item, qty } : item))
      );
    }
  }, []);

  const handleRemove = useCallback((id: number) => {
    setCart((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const handleClearCart = useCallback(() => {
    setCart([]);
    setDiscPercent(0);
    setDiscAmount(0);
    setTaxAmount(0);
    setAmountGiven(0);
    setPaymentAmounts({});
    setRemarks("");
    setSelectedCustomer(null);
    setSelectedAttender("");
    setCreditBill(false);
    setComplimentBill(false);
    setSelectedPayment("CASH");
  }, []);

  const handleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else {
      document.documentElement.requestFullscreen();
    }
  }, []);

  const handleTableView = useCallback(() => {
    router.push("/billing");
  }, [router]);

  const getPaymentMode = useCallback(() => creditBill ? "CREDIT" : complimentBill ? "COMPLIMENT" : selectedPayment, [creditBill, complimentBill, selectedPayment]);
  const getSubtotal = useCallback(() => cart.reduce((sum, item) => sum + item.product.price * item.qty, 0), [cart]);
  const getDiscount = useCallback(() => {
    const subtotal = getSubtotal();
    return Math.min(subtotal, Math.max(0, discAmount + subtotal * Math.max(0, discPercent) / 100));
  }, [discAmount, discPercent, getSubtotal]);
  const getRemarks = useCallback(() => remarks.trim(), [remarks]);

  const handleSaveInvoice = useCallback(async (printAfterSave: boolean) => {
    if (!cart.length) { alert("Add at least one product before saving the bill."); return; }
    try {
      const splitTotal = Object.values(paymentAmounts).reduce((sum, amount) => sum + (Number(amount) || 0), 0);
      const settledAmount = splitEnabled && splitTotal > 0 ? splitTotal : amountGiven;
      const response = await fetch(editId ? `/api/invoices/${editId}` : "/api/invoices", {
        method: editId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerId: selectedCustomer?.id || undefined,
          items: cart.map((item) => ({ productId: item.product.id, quantity: item.qty, unitPrice: item.product.price, discountPercent: 0, gstRate: item.product.gstRate })),
          gstMode: "GST_ITEM_WISE",
          billFormat: "POS_BILL",
          discountAmount: getDiscount(),
          paymentMode: getPaymentMode(),
          cashReceived: settledAmount,
          salesPerson: selectedAttender || undefined,
          remarks: getRemarks(),
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || "Could not save invoice.");
      window.dispatchEvent(new Event("billora:inventory-updated"));
      if (printAfterSave) {
        handleClearCart();
        router.push(`/sales/invoice/print/${data.invoice.id}`);
        return;
      }
      alert(`Invoice ${data.invoice?.invoiceNumber || ""} ${editId ? "updated" : "saved"} successfully.`);
      handleClearCart();
      if (editId) router.push("/view-bill/bill-list");
    } catch (error) {
      alert(error instanceof Error ? error.message : "Could not save invoice. Your cart has been kept.");
    }
  }, [cart, paymentAmounts, splitEnabled, amountGiven, selectedCustomer, selectedAttender, handleClearCart, getDiscount, getPaymentMode, getRemarks, router, editId]);

  const handlePrint = useCallback(() => { void handleSaveInvoice(true); }, [handleSaveInvoice]);

  const handleHold = useCallback(async () => {
    if (!cart.length) { alert("Add at least one product before holding the bill."); return; }
    try {
      const subtotal = getSubtotal();
      const discountAmount = getDiscount();
      const response = await fetch("/api/held-bills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerId: selectedCustomer?.id || null,
          customerName: selectedCustomer?.name || null,
          items: cart.map((item) => ({ productId: item.product.id, productName: item.product.name, quantity: item.qty, unitPrice: item.product.price, gstRate: item.product.gstRate })),
          subtotal,
          taxAmount,
          discountAmount,
          grandTotal: Math.max(0, subtotal - discountAmount + taxAmount),
          gstMode: "GST_ITEM_WISE",
          paymentMode: getPaymentMode(),
          salesPerson: selectedAttender || undefined,
          remarks: getRemarks(),
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || "Could not hold bill.");
      alert(`Bill ${data.heldBill?.holdNumber || ""} held successfully.`);
      handleClearCart();
    } catch (error) {
      alert(error instanceof Error ? error.message : "Could not hold bill. Your cart has been kept.");
    }
  }, [cart, selectedCustomer, taxAmount, handleClearCart, getDiscount, getPaymentMode, getRemarks, getSubtotal, selectedAttender]);

  const handleNoPrint = useCallback(() => { void handleSaveInvoice(false); }, [handleSaveInvoice]);

  const handleSaveCustomer = useCallback(async (customer: CustomerData) => {
    try {
      const existingResponse = await fetch(`/api/customers?mobile=${encodeURIComponent(customer.mobile)}&activeOnly=true`, { cache: "no-store" });
      const existingData = await existingResponse.json();
      const existing = existingResponse.ok && Array.isArray(existingData.customers)
        ? existingData.customers.find((item: { phone?: string }) => item.phone === customer.mobile.replace(/\s+/g, ""))
        : null;

      let savedCustomer = existing;
      if (!savedCustomer) {
        const response = await fetch("/api/customers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            customerName: customer.name,
            phone: customer.mobile,
            alternatePhone: customer.additionalMobile || null,
            address: customer.address || null,
            addressLine2: customer.landmark || null,
            wallet: customer.wallet || 0,
          }),
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.error || "Could not save customer.");
        savedCustomer = data.customer;
      }
      setSelectedCustomer({ ...customer, id: Number(savedCustomer.id) });
      setShowCustomerModal(false);
      if (customer.attender) setSelectedAttender(customer.attender);
    } catch (error) {
      alert(error instanceof Error ? error.message : "Could not save customer.");
    }
  }, []);

  if (editId && loadedEditId !== editId) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center text-sm text-gray-500">
        Loading saved Touch POS bill…
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-5">
      <div className="flex flex-col lg:flex-row gap-4">
        {/* LEFT SIDE — Products */}
        <div className="flex-1 min-w-0 space-y-3">
          {/* Top Bar */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-3">
            <TouchPOSTopBar
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              onFullscreen={handleFullscreen}
              isFullscreen={isFullscreen}
              splitEnabled={splitEnabled}
              onSplitToggle={setSplitEnabled}
              onTableView={handleTableView}
            />
          </div>

          {/* Categories */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-3">
            <POSCategories
              categories={categories}
              activeCategory={activeCategory}
              onCategoryChange={setActiveCategory}
            />
          </div>

          {/* Product Grid */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-3">
            {productsError ? <div role="alert" className="text-sm text-red-600 p-4">{productsError}</div> : productsLoading ? <div className="text-sm text-gray-500 p-4">Loading products…</div> : <POSProductGrid
              products={filteredProducts}
              onAddProduct={handleAddProduct}
            />}
          </div>
        </div>

        {/* RIGHT SIDE — Cart & Payment */}
        <div className="w-full lg:w-[340px] flex-shrink-0">
          <POSRightPanel
            cart={cart}
            total={total}
            discPercent={discPercent}
            discAmount={discAmount}
            taxAmount={taxAmount}
            creditBill={creditBill}
            complimentBill={complimentBill}
            remarks={remarks}
            amountGiven={amountGiven}
            selectedPayment={selectedPayment}
            selectedCustomer={selectedCustomer}
            attenders={attenders}
            selectedAttender={selectedAttender}
            splitEnabled={splitEnabled}
            paymentAmounts={paymentAmounts}
            onDiscPercentChange={setDiscPercent}
            onDiscAmountChange={setDiscAmount}
            onTaxAmountChange={setTaxAmount}
            onCreditChange={setCreditBill}
            onComplimentChange={setComplimentBill}
            onRemarksChange={setRemarks}
            onAmountGivenChange={setAmountGiven}
            onPaymentChange={setSelectedPayment}
            onAttenderChange={setSelectedAttender}
            onPaymentAmountChange={(method, amount) => setPaymentAmounts((current) => ({ ...current, [method]: amount }))}
            onUpdateQty={handleUpdateQty}
            onRemove={handleRemove}
            onClearCart={handleClearCart}
            onPrint={handlePrint}
            onHold={handleHold}
            onNoPrint={handleNoPrint}
            onAddCustomer={() => setShowCustomerModal(true)}
            onChangeCustomer={() => setSelectedCustomer(null)}
          />
        </div>
      </div>

      {/* Add Customer Modal */}
      <AddCustomerModal
        isOpen={showCustomerModal}
        onClose={() => setShowCustomerModal(false)}
        onSave={handleSaveCustomer}
        attenders={attenders}
      />
    </div>
  );
}