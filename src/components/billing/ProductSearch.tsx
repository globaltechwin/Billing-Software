"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { ChevronDown, Search } from "lucide-react";

interface ProductSearchProduct {
  id: number;
  productName: string;
  productCode: string | null;
  category: string | null;
  sellingPrice: number;
  currentStock: number;
  barcode: string | null;
  gstApplicable?: boolean;
  gstMaster?: { totalPercentage: number; cgstPercentage?: number; sgstPercentage?: number; igstPercentage?: number } | null;
}

interface ProductSearchProps {
  onAddProduct: (product: ProductSearchProduct) => void;
}

export default function ProductSearch({ onAddProduct }: ProductSearchProps) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [showDropdown, setShowDropdown] = useState(false);
  const [products, setProducts] = useState<ProductSearchProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    try {
      // Always request the current company inventory; do not reuse a cached response.
      const response = await fetch("/api/products", { cache: "no-store" });
      if (!response.ok) throw new Error("Failed to load products");
      const data = await response.json();
      if (data.success && Array.isArray(data.products)) {
        setProducts(
          data.products.map((p: ProductSearchProduct) => ({
            id: Number(p.id),
            productName: p.productName,
            productCode: p.productCode ?? null,
            category: p.category ?? null,
            sellingPrice: Number(p.sellingPrice ?? 0),
            currentStock: Number(p.currentStock ?? 0),
            barcode: p.barcode ?? null,
            gstApplicable: p.gstApplicable,
            gstMaster: p.gstMaster,
          }))
        );
      }
    } catch (error) {
      console.error("Billing product search refresh failed:", error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProducts();

    // Refresh stock after a bill is saved and when the user returns to this tab.
    const handleInventoryUpdated = () => void loadProducts();
    const handleWindowFocus = () => void loadProducts();
    window.addEventListener("billora:inventory-updated", handleInventoryUpdated);
    window.addEventListener("focus", handleWindowFocus);
    return () => {
      window.removeEventListener("billora:inventory-updated", handleInventoryUpdated);
      window.removeEventListener("focus", handleWindowFocus);
    };
  }, [loadProducts]);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setShowDropdown(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  const categories = ["All", ...Array.from(new Set(products.map((p) => p.category).filter((c): c is string => c !== null)))];

  const filtered = products.filter(
    (p) =>
      (category === "All" || p.category === category) &&
      (p.productName.toLowerCase().includes(query.trim().toLowerCase()) ||
        (p.productCode && p.productCode.toLowerCase().includes(query.trim().toLowerCase())) ||
        (p.barcode && p.barcode.toLowerCase().includes(query.trim().toLowerCase())))
  );

  function handleSelect(product: ProductSearchProduct) {
    if (product.currentStock <= 0) return;
    onAddProduct(product);
    setQuery("");
    setShowDropdown(false);
  }

  return (
    <div className="flex items-center gap-3 flex-wrap">
      {/* Product search */}
      <div className="relative flex-1" ref={dropdownRef}>
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            placeholder="Search by product name, code, or barcode..."
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setShowDropdown(true);
            }}
            onFocus={() => setShowDropdown(true)}
            className="w-full border border-gray-300 rounded-lg pl-9 pr-3 py-2.5 text-sm text-gray-700 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500"
          />
        </div>
        {showDropdown && (
          <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-gray-200 rounded-lg shadow-lg z-10 max-h-60 overflow-y-auto">
            {loading ? (
              <div className="px-3 py-3 text-sm text-gray-500">Refreshing live products…</div>
            ) : filtered.length > 0 ? (
              filtered.map((product) => (
                <button
                  key={product.id}
                  onMouseDown={() => handleSelect(product)}
                  disabled={product.currentStock <= 0}
                  className="w-full text-left px-3 py-2 text-sm text-gray-700 hover:bg-purple-50 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-between"
                >
                  <span>
                    {product.productName}
                    <span className="ml-2 text-xs text-gray-400">{product.productCode || product.barcode || ""}</span>
                  </span>
                  <span className="text-xs text-gray-400">
                    Stock: {product.currentStock <= 0 ? "Out of stock" : product.currentStock}
                  </span>
                </button>
              ))
            ) : (
              <div className="px-3 py-3 text-sm text-gray-500">No matching products found.</div>
            )}
          </div>
        )}
      </div>

      {/* Category dropdown */}
      <div className="relative">
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="appearance-none border border-gray-300 rounded-lg px-3 py-2.5 pr-8 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500 cursor-pointer bg-white"
        >
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>
        <ChevronDown
          size={14}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none"
        />
      </div>

      {/* Loading indicator */}
      {loading && (
        <span className="text-xs text-gray-400">Loading...</span>
      )}
    </div>
  );
}
