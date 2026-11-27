"use client";

import { useState, useRef, useEffect } from "react";
import * as XLSX from "xlsx";
import {
  Lock,
  Download,
  ChevronDown,
  ChevronUp,
  Cloud,
  Loader2,
} from "lucide-react";
import { visibleInOptions, orderTypes } from "./data";

interface ProductRecord {
  id: number;
  productName: string;
  productCode: string | null;
  category: string | null;
  unit: string;
  purchasePrice: number;
  sellingPrice: number;
  barcode: string | null;
  hsnCode: string | null;
  description?: string | null;
  gstApplicable?: boolean;
  minimumStock?: number;
  maximumStock?: number;
  reorderLevel: number;
  currentStock: number;
  isActive: boolean;
  gstMaster: { id: number; name: string; totalPercentage: number } | null;
}

interface GSTRate {
  id: number;
  name: string;
  totalPercentage: number;
}

interface ApiVendor {
  id: number;
  vendorName: string;
  mobileNumber: string;
}

interface UnitOption {
  id: number;
  unitName: string;
  shortName: string;
  isActive: boolean;
}

export default function ProductPage() {
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [gstRates, setGstRates] = useState<GSTRate[]>([]);
  const [vendorsList, setVendorsList] = useState<ApiVendor[]>([]);
  const [productCategories, setProductCategories] = useState<string[]>([]);
  const [units, setUnits] = useState<UnitOption[]>([]);
  const [unitsLoading, setUnitsLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);

  // Form state
  const [productCode, setProductCode] = useState("");
  const [productName, setProductName] = useState("");
  const [category, setCategory] = useState("");
  const [vendor, setVendor] = useState("--Select Vendor--");
  const [uom, setUom] = useState("");
  const [visibleIn, setVisibleIn] = useState("Both Billing and Inventory");
  const [taxGroupId, setTaxGroupId] = useState<number | null>(null);
  const [sellingPrice, setSellingPrice] = useState("");
  const [barcode, setBarcode] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Order type prices
  const [orderType, setOrderType] = useState("Laundry Service");
  const [orderTaxGroup, setOrderTaxGroup] = useState("GST 0%");
  const [orderAmount, setOrderAmount] = useState("");
  const [orderPrices, setOrderPrices] = useState<{ orderType: string; taxGroup: string; amount: string }[]>([]);

  // Product list filters
  const [activeTab, setActiveTab] = useState<"active" | "inactive">("active");
  const [visibleFilter, setVisibleFilter] = useState("All");
  const [categoryFilter, setCategoryFilter] = useState("All Categories");
  const [searchQuery, setSearchQuery] = useState("");
  const [entriesPerPage, setEntriesPerPage] = useState(50);
  const [currentPage, setCurrentPage] = useState(1);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importingExcel, setImportingExcel] = useState(false);
  const [importMessage, setImportMessage] = useState("");

  const handleExcelUpload = async () => {
    const file = fileInputRef.current?.files?.[0];
    if (!file) {
      setSaveError("Please choose an Excel file first.");
      return;
    }
    if (!/\.xlsx?$/i.test(file.name)) {
      setSaveError("Please select an .xlsx or .xls Excel file.");
      return;
    }
    setImportingExcel(true);
    setSaveError("");
    setImportMessage("");
    try {
      const formData = new FormData();
      formData.append("file", file);
      const response = await fetch("/api/products/import", { method: "POST", body: formData });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Excel import failed.");
      const failedRows = Array.isArray(result.errors) ? result.errors : [];
      const summary = `Imported ${result.importedCount ?? 0} product(s). ${result.skippedCount ?? failedRows.length} row(s) skipped.`;
      setImportMessage(failedRows.length ? `${summary} First issue: ${failedRows[0].message}` : summary);
      await fetchProducts();
      setActiveTab("active");
      setSearchQuery("");
      setCurrentPage(1);
      if (fileInputRef.current) fileInputRef.current.value = "";
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Excel import failed.");
    } finally {
      setImportingExcel(false);
    }
  };

  const productExcelHeaders = [
    "Product Name",
    "Product Code",
    "Category",
    "UOM",
    "Purchase Price",
    "Selling Price",
    "Tax Group Name",
    "Barcode",
    "HSN Code",
    "Current Stock",
    "Minimum Stock",
    "Maximum Stock",
    "Reorder Level",
    "GST Applicable",
    "Status",
  ];

  const handleDownloadProducts = async () => {
    setSaveError("");
    setImportMessage("");
    try {
      // Fetch the complete company-scoped product list rather than only the current page/filter.
      const response = await fetch("/api/products", { cache: "no-store" });
      const result = await response.json();
      if (!response.ok || !result.success || !Array.isArray(result.products)) {
        throw new Error(result.error || "Unable to download products.");
      }

      const rows = result.products.map((product: ProductRecord) => ({
        "Product Name": product.productName ?? "",
        "Product Code": product.productCode ?? "",
        "Category": product.category ?? "",
        "UOM": product.unit ?? "",
        "Purchase Price": Number(product.purchasePrice ?? 0),
        "Selling Price": Number(product.sellingPrice ?? 0),
        "Tax Group Name": product.gstMaster?.name ?? "",
        "Barcode": product.barcode ?? "",
        "HSN Code": product.hsnCode ?? "",
        "Current Stock": Number(product.currentStock ?? 0),
        "Minimum Stock": Number(product.minimumStock ?? 0),
        "Maximum Stock": Number(product.maximumStock ?? 0),
        "Reorder Level": Number(product.reorderLevel ?? 0),
        "GST Applicable": product.gstApplicable ?? true,
        "Status": product.isActive ? "Active" : "Inactive",
      }));

      const worksheet = XLSX.utils.json_to_sheet(rows, { header: productExcelHeaders });
      worksheet["!cols"] = productExcelHeaders.map((header) => ({ wch: Math.max(header.length + 2, 16) }));
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "Products");
      XLSX.writeFile(workbook, "Billora-Products.xlsx");
      setImportMessage(`Downloaded ${rows.length} product(s).`);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Unable to download products.");
    }
  };

  const handleDownloadProductTemplate = () => {
    setSaveError("");
    setImportMessage("");
    try {
      const worksheet = XLSX.utils.aoa_to_sheet([productExcelHeaders]);
      worksheet["!cols"] = productExcelHeaders.map((header) => ({ wch: Math.max(header.length + 2, 16) }));
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "Product Template");
      XLSX.writeFile(workbook, "Billora-Product-Template.xlsx");
      setImportMessage("Product import template downloaded. Fill in the rows and use an active Tax Group Name and an existing Category.");
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Unable to download the product template.");
    }
  };

  const fetchProducts = async () => {
    try {
      setLoading(true);
      const res = await fetch("/api/products", { cache: "no-store" });
      const data = await res.json();
      if (data.success && data.products) {
        setProducts(data.products);
      }
    } catch {
      // silently fail
    } finally {
      setLoading(false);
    }
  };

  // Fetch products, GST rates, vendors, and units on mount
  useEffect(() => {
    fetch("/api/products", { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (data.success && data.products) setProducts(data.products);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
    fetch("/api/product-categories")
      .then((res) => res.json())
      .then((data) => {
        if (data.success && Array.isArray(data.categories)) {
          const names = data.categories.filter((c: { name?: string; isActive?: boolean }) => c.isActive && typeof c.name === "string").map((c: { name: string }) => c.name);
          setProductCategories(names);
          setCategory((current) => current && names.includes(current) ? current : (names[0] || ""));
          if (names.length) setCategoryFilter((current) => current === "All Categories" || names.includes(current) ? current : "All Categories");
        }
      })
      .catch(() => setSaveError("Could not load product categories from the database."));
    fetch("/api/gst-rates")
      .then((res) => res.json())
      .then((data) => {
        if (data.success && data.rates) {
          setGstRates(data.rates.filter((r: { isActive: boolean }) => r.isActive));
        }
      })
      .catch(() => {});
    fetch("/api/vendors")
      .then((res) => res.json())
      .then((data) => {
        if (data.success && data.vendors) setVendorsList(data.vendors);
      })
      .catch(() => {});
    fetch("/api/units?activeOnly=true")
      .then(async (res) => {
        if (!res.ok) throw new Error("Failed to load units");
        return res.json();
      })
      .then((data) => {
        setUnits(data.success && Array.isArray(data.units) ? data.units : []);
      })
      .catch((error: unknown) => {
        console.error("Error loading units:", error);
        setUnits([]);
        setSaveError("Could not load units from the database.");
      })
      .finally(() => setUnitsLoading(false));

    // Keep the product list current when returning from Billing or another tab.
    const refreshStockOnFocus = () => {
      fetch("/api/products", { cache: "no-store" })
        .then((res) => res.json())
        .then((data) => {
          if (data.success && Array.isArray(data.products)) setProducts(data.products);
        })
        .catch((error: unknown) => console.error("Unable to refresh product stock:", error));
    };
    window.addEventListener("focus", refreshStockOnFocus);
    window.addEventListener("billora:inventory-updated", refreshStockOnFocus);
    return () => {
      window.removeEventListener("focus", refreshStockOnFocus);
      window.removeEventListener("billora:inventory-updated", refreshStockOnFocus);
    };
  }, []);

  // Filter products
  const filteredProducts = products.filter((p) => {
    const matchesTab = activeTab === "active" ? p.isActive : !p.isActive;
    const matchesVisible = visibleFilter === "All" || visibleIn.includes(visibleFilter);
    const matchesCategory = categoryFilter === "All Categories" || p.category === categoryFilter;
    const matchesSearch =
      searchQuery === "" ||
      p.productName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (p.productCode && p.productCode.toLowerCase().includes(searchQuery.toLowerCase())) ||
      (p.barcode && p.barcode.toLowerCase().includes(searchQuery.toLowerCase()));
    return matchesTab && matchesVisible && matchesCategory && matchesSearch;
  });

  const totalPages = Math.ceil(filteredProducts.length / entriesPerPage);
  const startIndex = (currentPage - 1) * entriesPerPage;
  const paginatedProducts = filteredProducts.slice(startIndex, startIndex + entriesPerPage);

  // Save product
  const handleSaveProduct = async () => {
    if (!productName.trim()) {
      setSaveError("Please enter a product name.");
      return;
    }
    if (!category) {
      setSaveError("Please select a product category.");
      return;
    }
    if (!uom) {
      setSaveError("Please select a unit (UOM).");
      return;
    }
    if (!taxGroupId) {
      setSaveError("Please select a tax group.");
      return;
    }
    setSaving(true);
    setSaveError("");
    try {
      const body = {
        productName: productName.trim(),
        productCode: productCode.trim() || null,
        category,
        unit: uom,
        sellingPrice: parseFloat(sellingPrice) || 0,
        purchasePrice: parseFloat(sellingPrice) || 0,
        gstMasterId: taxGroupId,
        barcode: barcode.trim() || null,
        hsnCode: null,
        gstApplicable: true,
        currentStock: 0,
        minimumStock: 0,
        maximumStock: 0,
        reorderLevel: 0,
        isActive: true,
      };

      if (editingId) {
        const res = await fetch("/api/products", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: editingId, ...body }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to update product");
      } else {
        const res = await fetch("/api/products", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to create product");
      }

      setShowSuccess(true);
      setTimeout(() => setShowSuccess(false), 2000);
      handleClear();
      fetchProducts();
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setSaving(false);
    }
  };

  // Clear form
  const handleClear = () => {
    setEditingId(null);
    setProductCode("");
    setProductName("");
    setCategory(productCategories[0] || "");
    setVendor("--Select Vendor--");
    setUom("");
    setVisibleIn("Both Billing and Inventory");
    setTaxGroupId(null);
    setSellingPrice("");
    setBarcode("");
    setSaveError("");
  };

  // Edit product
  const handleEdit = (product: ProductRecord) => {
    setEditingId(product.id);
    setProductCode(product.productCode || "");
    setProductName(product.productName);
    setCategory(product.category || "");
    setUom(product.unit);
    setTaxGroupId(product.gstMaster?.id || null);
    setSellingPrice(String(product.sellingPrice));
    setBarcode(product.barcode || "");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Delete product (soft delete)
  const handleDelete = async (id: number) => {
    try {
      const res = await fetch(`/api/products?id=${id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to delete product");
      fetchProducts();
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : "Failed to delete");
    }
  };

  // Add order type price
  const handleAddPrice = () => {
    if (!orderAmount) return;
    setOrderPrices((prev) => [
      ...prev,
      { orderType, taxGroup: orderTaxGroup, amount: orderAmount },
    ]);
    setOrderAmount("");
  };

  return (
    <div className="flex flex-col h-full p-4 gap-4">
      {/* Success Toast */}
      {showSuccess && (
        <div className="fixed top-4 right-4 bg-emerald-600 text-white px-6 py-3 rounded-lg shadow-lg z-50 text-sm font-medium">
          {editingId ? "Product updated successfully!" : "Product saved successfully!"}
        </div>
      )}
      {saveError && (
        <div className="fixed top-4 right-4 bg-red-600 text-white px-6 py-3 rounded-lg shadow-lg z-50 text-sm font-medium">
          {saveError}
        </div>
      )}
      {importMessage && (
        <div className="fixed top-16 right-4 bg-emerald-700 text-white px-6 py-3 rounded-lg shadow-lg z-50 text-sm font-medium max-w-xl">
          {importMessage}
        </div>
      )}

      {/* Top Section: Form + Image + Order Type Prices */}
      <div className="flex flex-col xl:flex-row gap-4">
        {/* Left: Product Form */}
        <div className="xl:flex-[7] bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
          {/* Title Bar */}
          <div className="bg-[#f2f5f9] px-6 py-3 flex items-center justify-between border-b border-gray-200">
            <div className="flex items-center gap-3">
              <h2 className="text-base font-semibold text-gray-800">Product Master</h2>
              <span className="text-sm text-gray-500">Details</span>
            </div>
            <div className="flex items-center gap-2">
              <button className="flex items-center gap-1.5 px-4 py-1.5 bg-blue-500 text-white rounded-md text-xs font-medium hover:bg-blue-600 transition-colors">
                <Lock className="w-3.5 h-3.5" />
                Bill Item Lock
              </button>
            </div>
          </div>

          {/* Form Content */}
          <div className="p-6 space-y-4">
            {/* Product Code + Name */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm text-gray-700 font-medium mb-1">Product Code</label>
                <input
                  type="text"
                  value={productCode}
                  onChange={(e) => setProductCode(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-sm text-gray-700 font-medium mb-1">
                  Product Name <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={productName}
                  onChange={(e) => setProductName(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                />
              </div>
            </div>

            {/* Category + Vendor */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm text-gray-700 font-medium mb-1">
                  Product Category <span className="text-red-500">*</span>
                </label>
                <select
                  value={category}
                  onChange={(e) => {
                    setCategory(e.target.value);
                  }}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                >
                  {productCategories.length === 0 && <option value="">No active categories available</option>}
                  {productCategories.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm text-gray-700 font-medium mb-1">Vendor</label>
                <select
                  value={vendor}
                  onChange={(e) => setVendor(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                >
                  <option value="--Select Vendor--">--Select Vendor--</option>
                  {vendorsList.map((v) => (
                    <option key={v.id} value={v.vendorName}>{v.vendorName}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* UOM + Visible In */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm text-gray-700 font-medium mb-1">
                  UOM <span className="text-red-500">*</span>
                </label>
                <select
                  value={uom}
                  onChange={(e) => setUom(e.target.value)}
                  disabled={unitsLoading}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:bg-gray-100"
                >
                  <option value="">
                    {unitsLoading ? "Loading units..." : units.length === 0 ? "No active units available" : "-- Select Unit --"}
                  </option>
                  {editingId && uom && !units.some((unit) => unit.shortName === uom) && (
                    <option value={uom}>{uom} (currently assigned; inactive unit)</option>
                  )}
                  {units.map((unit) => (
                    <option key={unit.id} value={unit.shortName}>
                      {unit.unitName} ({unit.shortName})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm text-gray-700 font-medium mb-1">Visible in</label>
                <select
                  value={visibleIn}
                  onChange={(e) => setVisibleIn(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                >
                  {visibleInOptions.map((o) => (
                    <option key={o} value={o}>{o}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Tax Group + Selling Price */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm text-gray-700 font-medium mb-1">
                  Tax Group Name <span className="text-red-500">*</span>
                </label>
                <select
                  value={taxGroupId ?? ""}
                  onChange={(e) => setTaxGroupId(e.target.value ? Number(e.target.value) : null)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                >
                  <option value="">--Select Tax Group Name</option>
                  {gstRates.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm text-gray-700 font-medium mb-1">
                  Selling Price <span className="text-red-500">*</span>
                </label>
                <input
                  type="number"
                  value={sellingPrice}
                  onChange={(e) => setSellingPrice(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                />
              </div>
            </div>

            {/* Barcode */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm text-gray-700 font-medium mb-1">
                  Barcode
                </label>
                <input
                  type="text"
                  value={barcode}
                  onChange={(e) => setBarcode(e.target.value)}
                  placeholder="Scan or enter barcode"
                  className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                />
              </div>
            </div>

            {/* Advanced Settings */}
            <div className="border border-gray-200 rounded-lg overflow-hidden">
              <button
                onClick={() => setShowAdvanced(!showAdvanced)}
                className="w-full px-4 py-3 flex items-center justify-between text-sm font-medium text-blue-600 hover:bg-gray-50 transition-colors"
              >
                Advanced Settings
                {showAdvanced ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>
              {showAdvanced && (
                <div className="px-4 pb-4 text-sm text-gray-500">
                  Advanced settings content will be implemented here.
                </div>
              )}
            </div>

            {/* Buttons */}
            <div className="flex items-center gap-3">
              <button
                onClick={handleSaveProduct}
                disabled={saving}
                className="px-6 py-2 bg-emerald-500 text-white rounded-md text-sm font-medium hover:bg-emerald-600 transition-colors disabled:opacity-50 flex items-center gap-2"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                {editingId ? "Update Product" : "Save Product"}
              </button>
              <button
                onClick={handleClear}
                className="px-6 py-2 bg-gray-200 text-gray-700 rounded-md text-sm font-medium hover:bg-gray-300 transition-colors"
              >
                Clear
              </button>
            </div>

            {/* Bulk Upload */}
            <div className="border-t border-gray-200 pt-4">
              <h3 className="text-sm font-medium text-gray-700 mb-3">Bulk Upload</h3>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleExcelUpload}
                  disabled={importingExcel}
                  className="px-5 py-2 bg-purple-500 text-white rounded-md text-sm font-medium hover:bg-purple-600 transition-colors disabled:opacity-60"
                >
                  {importingExcel ? "Uploading..." : "Upload Excel"}
                </button>
              </div>
              <div className="flex items-center gap-4 mt-3">
                <div className="flex items-center gap-2">
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={() => { setSaveError(""); setImportMessage(""); }}
                    accept=".xlsx,.xls"
                    className="text-sm text-gray-500 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-gray-300 file:text-sm file:bg-white file:text-gray-700 hover:file:bg-gray-50"
                  />
                </div>
              </div>
              <div className="flex items-center gap-4 mt-3">
                <button
                  type="button"
                  onClick={handleDownloadProducts}
                  className="flex items-center gap-1.5 text-blue-600 hover:text-blue-800 text-sm font-medium"
                >
                  <Download className="w-4 h-4" />
                  Download Products
                </button>
                <button
                  type="button"
                  onClick={handleDownloadProductTemplate}
                  className="flex items-center gap-1.5 text-blue-600 hover:text-blue-800 text-sm font-medium"
                >
                  <Download className="w-4 h-4" />
                  Template
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Right: Order Type Prices */}
        <div className="xl:flex-[3] flex flex-col gap-4">
          {/* Order Type Prices */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
            <div className="px-5 py-3 flex items-center justify-between border-b border-gray-200">
              <h3 className="text-sm font-semibold text-gray-800">Order Type Prices</h3>
              <button className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-500 text-white rounded-md text-xs font-medium hover:bg-blue-600 transition-colors">
                <Cloud className="w-3.5 h-3.5" />
                Cloud Sync
              </button>
            </div>
            <div className="p-5 space-y-3">
              <div>
                <label className="block text-sm text-gray-700 font-medium mb-1">Order Type</label>
                <select
                  value={orderType}
                  onChange={(e) => setOrderType(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                >
                  {orderTypes.map((o) => (
                    <option key={o} value={o}>{o}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm text-gray-700 font-medium mb-1">Tax Group</label>
                <select
                  value={orderTaxGroup}
                  onChange={(e) => setOrderTaxGroup(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                >
                  {gstRates.map((t) => (
                    <option key={t.id} value={t.name}>{t.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm text-gray-700 font-medium mb-1">Amount</label>
                <input
                  type="number"
                  value={orderAmount}
                  onChange={(e) => setOrderAmount(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                />
              </div>
              <div className="flex gap-2">
                <button
                  onClick={handleAddPrice}
                  className="flex-1 px-4 py-2 bg-emerald-500 text-white rounded-md text-sm font-medium hover:bg-emerald-600 transition-colors"
                >
                  Add Price
                </button>
                <button className="flex-1 px-4 py-2 bg-gray-200 text-gray-700 rounded-md text-sm font-medium hover:bg-gray-300 transition-colors">
                  Clear
                </button>
              </div>

              {/* Order Type Prices Table */}
              <div className="overflow-x-auto mt-3">
                <table className="w-full">
                  <thead>
                    <tr className="bg-[#3d9a7e] text-white">
                      <th className="px-3 py-2 text-left text-xs font-semibold">EDIT / DELETE</th>
                      <th className="px-3 py-2 text-left text-xs font-semibold">ORDER TYPE</th>
                      <th className="px-3 py-2 text-left text-xs font-semibold">TAX GROUP NAME</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orderPrices.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="px-3 py-4 text-center text-xs text-gray-500">
                          No data available in table
                        </td>
                      </tr>
                    ) : (
                      orderPrices.map((op, idx) => (
                        <tr key={idx} className="border-b border-gray-100 hover:bg-gray-50">
                          <td className="px-3 py-2">
                            <div className="flex items-center gap-1">
                              <button className="text-blue-600 hover:text-blue-800 text-xs">Edit</button>
                              <span className="text-gray-300">/</span>
                              <button className="text-red-600 hover:text-red-800 text-xs">Delete</button>
                            </div>
                          </td>
                          <td className="px-3 py-2 text-xs text-gray-700">{op.orderType}</td>
                          <td className="px-3 py-2 text-xs text-gray-700">{op.taxGroup}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-gray-500">
                Showing 0 to 0 of 0 entries
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Section: Product List */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
        {/* Tabs + Filters */}
        <div className="px-6 py-4 flex items-center justify-between border-b border-gray-200">
          <div className="flex items-center gap-4">
            <div className="flex">
              <button
                onClick={() => setActiveTab("active")}
                className={`px-5 py-2 rounded-l-md text-sm font-medium transition-colors ${
                  activeTab === "active"
                    ? "bg-blue-500 text-white"
                    : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                }`}
              >
                Active Products
              </button>
              <button
                onClick={() => setActiveTab("inactive")}
                className={`px-5 py-2 rounded-r-md text-sm font-medium transition-colors ${
                  activeTab === "inactive"
                    ? "bg-blue-500 text-white"
                    : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                }`}
              >
                Inactive Products
              </button>
            </div>
            <div className="flex items-center gap-2">
              <label className="text-sm text-gray-700 font-medium">Visible In</label>
              <select
                value={visibleFilter}
                onChange={(e) => setVisibleFilter(e.target.value)}
                className="px-3 py-1.5 border border-gray-300 rounded-md text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              >
                <option value="All">All</option>
                {visibleInOptions.map((o) => (
                  <option key={o} value={o}>{o}</option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <label className="text-sm text-gray-700 font-medium">Category</label>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="px-3 py-1.5 border border-gray-300 rounded-md text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              >
                <option value="All Categories">All Categories</option>
                {productCategories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Table Controls */}
        <div className="px-4 py-3 flex items-center justify-between border-b border-gray-200">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <span className="text-sm text-gray-600">Show</span>
              <select
                value={entriesPerPage}
                onChange={(e) => {
                  setEntriesPerPage(Number(e.target.value));
                  setCurrentPage(1);
                }}
                className="px-2 py-1 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              >
                <option value={10}>10</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
              <span className="text-sm text-gray-600">entries</span>
            </div>
            <div className="flex items-center gap-2 ml-4">
              <button className="bg-red-600 text-white px-3 py-1.5 rounded-md text-xs font-medium hover:bg-red-700 transition-colors">
                PDF
              </button>
              <button className="bg-emerald-600 text-white px-3 py-1.5 rounded-md text-xs font-medium hover:bg-emerald-700 transition-colors">
                Excel
              </button>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm text-gray-600">Search:</span>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              className="px-3 py-1.5 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
            />
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1200px]">
            <thead>
              <tr className="bg-[#3d9a7e] text-white">
                <th className="px-4 py-3 text-left text-xs font-semibold w-12">#</th>
                <th className="px-4 py-3 text-left text-xs font-semibold w-28">ACTION</th>
                <th className="px-4 py-3 text-left text-xs font-semibold">CODE</th>
                <th className="px-4 py-3 text-left text-xs font-semibold">NAME</th>
                <th className="px-4 py-3 text-left text-xs font-semibold">BARCODE</th>
                <th className="px-4 py-3 text-left text-xs font-semibold">CATEGORY</th>
                <th className="px-4 py-3 text-left text-xs font-semibold">PRICE</th>
                <th className="px-4 py-3 text-left text-xs font-semibold">TAX GROUP</th>
                <th className="px-4 py-3 text-left text-xs font-semibold">UOM</th>
                <th className="px-4 py-3 text-left text-xs font-semibold">STOCK</th>
                <th className="px-4 py-3 text-left text-xs font-semibold">STATUS</th>
              </tr>
            </thead>
            <tbody>
              {              loading ? (
                <tr>
                  <td colSpan={11} className="px-4 py-12 text-center text-sm text-gray-500">
                    <div className="flex items-center justify-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Loading products...
                    </div>
                  </td>
                </tr>
              ) : paginatedProducts.length === 0 ? (
                <tr>
                  <td colSpan={11} className="px-4 py-8 text-center text-sm text-gray-500">
                    No data available in table
                  </td>
                </tr>
              ) : (
                paginatedProducts.map((product, index) => (
                  <tr key={product.id} className="border-b border-gray-100 hover:bg-gray-50">
                    <td className="px-4 py-3 text-sm text-gray-700">{startIndex + index + 1}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => handleEdit(product)}
                          className="text-blue-600 hover:text-blue-800 text-xs font-medium"
                        >
                          Edit
                        </button>
                        <span className="text-gray-300">/</span>
                        <button
                          onClick={() => handleDelete(product.id)}
                          className="text-red-600 hover:text-red-800 text-xs font-medium"
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-sm text-gray-700">{product.productCode || "-"}</td>
                    <td className="px-4 py-3 text-sm text-gray-700">{product.productName}</td>
                    <td className="px-4 py-3 text-sm text-gray-700 font-mono">{product.barcode || "-"}</td>
                    <td className="px-4 py-3 text-sm text-gray-700">{product.category || "-"}</td>
                    <td className="px-4 py-3 text-sm text-gray-700">{Number(product.sellingPrice).toFixed(2)}</td>
                    <td className="px-4 py-3 text-sm text-gray-700">{product.gstMaster?.name || "-"}</td>
                    <td className="px-4 py-3 text-sm text-gray-700">{product.unit}</td>
                    <td className="px-4 py-3 text-sm text-gray-700">{Number(product.currentStock).toFixed(2)}</td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-1 rounded-full text-xs font-medium ${product.isActive ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700"}`}>
                        {product.isActive ? "Active" : "Inactive"}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Table Footer */}
        <div className="px-4 py-3 border-t border-gray-200 bg-gray-50 flex items-center justify-between">
          <span className="text-sm text-gray-600">
            Showing {filteredProducts.length > 0 ? startIndex + 1 : 0} to{" "}
            {Math.min(startIndex + entriesPerPage, filteredProducts.length)} of{" "}
            {filteredProducts.length} entries
          </span>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="px-3 py-1 border border-gray-300 rounded text-sm text-gray-600 hover:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Previous
            </button>
            <button
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages || totalPages === 0}
              className="px-3 py-1 border border-gray-300 rounded text-sm text-gray-600 hover:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between py-2 text-xs text-gray-400">
        <span>&copy; 2025 - POS - V5.06.Nov</span>
        <span className="text-emerald-600 font-medium">LICENSE DATE 01/01/2030</span>
      </div>
    </div>
  );
}
