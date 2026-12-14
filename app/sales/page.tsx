"use client";

import React, { useState, useEffect, useMemo, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import {
  ShoppingCart,
  Clock,
  Globe,
  Calendar,
  ArrowRightLeft,
  Handshake,
  Search,
  Plus,
  Trash2,
  Printer,
  CheckCircle,
  Truck,
  UserCheck,
  DollarSign,
  AlertCircle,
  ShieldCheck,
  Camera,
  Barcode,
  QrCode,
  Scan,
  ShoppingBag,
  X,
} from "lucide-react";
import { CameraBarcodeScannerModal } from "@/components/CameraBarcodeScannerModal";
import { ThermalReceiptModal } from "@/components/ThermalReceipt";
import {
  PaymentAllocationInput,
  PaymentAllocationState,
  createInitialPaymentState,
  getPaymentAllocatedTotal,
  buildPaymentAllocations,
} from "@/components/PaymentAllocationInput";

export type SalesMode = "POS" | "QUEUE" | "ONLINE" | "ADVANCE" | "RETURNS" | "TRADEIN";

function SalesWorkspaceContent() {
  const searchParams = useSearchParams();
  const router = useRouter();

  const modeParam = (searchParams.get("mode") as SalesMode) || "POS";
  const targetSaleIdParam = searchParams.get("targetSaleId");
  const [mode, setMode] = useState<SalesMode>(modeParam);

  // Master Data States
  const [locations, setLocations] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [salesmen, setSalesmen] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [currentUser, setCurrentUser] = useState<any | null>(null);
  const [loadingMaster, setLoadingMaster] = useState(true);
  const [catalogLoadError, setCatalogLoadError] = useState("");

  // Common Header State (Default to ALL for global visibility)
  const [selectedLocation, setSelectedLocation] = useState("ALL");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [selectedSalesman, setSelectedSalesman] = useState("ALL");

  const getDefaultOperatingLocationId = (locs: any[]): string => {
    if (!Array.isArray(locs) || locs.length === 0) return "";
    const warehouse = locs.find(
      (l) => l.type === "Warehouse" || /^warehouse$/i.test(l.name || "")
    );
    if (warehouse?._id) return warehouse._id;
    const normalBranch = locs.find(
      (l) =>
        l.type !== "Claim Godam" &&
        !/damage|claim|repair/i.test(l.name || "")
    );
    return normalBranch?._id || locs[0]?._id || "";
  };

  useEffect(() => {
    const urlMode = searchParams.get("mode") as SalesMode;
    if (urlMode && urlMode !== mode) {
      setMode(urlMode);
      if (urlMode === "QUEUE") {
        setSelectedLocation("ALL");
        setSelectedSalesman("ALL");
      } else {
        setSelectedLocation((prev) =>
          prev === "ALL" && locations.length > 0
            ? getDefaultOperatingLocationId(locations)
            : prev
        );
      }
    }
  }, [searchParams, locations]);

  const handleModeChange = (newMode: SalesMode) => {
    setMode(newMode);
    if (newMode === "QUEUE") {
      setSelectedLocation("ALL");
      setSelectedSalesman("ALL");
    } else if (selectedLocation === "ALL" && locations.length > 0) {
      setSelectedLocation(getDefaultOperatingLocationId(locations));
    }
    router.push(`/sales?mode=${newMode}`);
  };

  // Mode: POS State
  const [cartItems, setCartItems] = useState<any[]>([]);
  const [productSearch, setProductSearch] = useState("");
  const [posSearching, setPosSearching] = useState(false);
  const [posSearchNotice, setPosSearchNotice] = useState("");
  const [posPayment, setPosPayment] = useState<PaymentAllocationState>(() =>
    createInitialPaymentState("CASH", 0)
  );
  const [rentalPayment, setRentalPayment] = useState<PaymentAllocationState>(() =>
    createInitialPaymentState("CASH", 0)
  );
  const [returnPaymentMethod, setReturnPaymentMethod] = useState<"CASH" | "BANK_TRANSFER" | "CARD">("CASH");
  const [discountAmount, setDiscountAmount] = useState(0);
  const [deliveryCharges, setDeliveryCharges] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [receiptData, setReceiptData] = useState<any | null>(null);
  const [completedReceiptData, setCompletedReceiptData] = useState<any | null>(null);
  const [showReceiptModal, setShowReceiptModal] = useState(false);

  // POS Transaction Mode Switcher
  const [posType, setPosType] = useState<"STANDARD" | "RENTAL">("STANDARD");

  // Rental Booking Search & Partial Return States
  const [rentalSearchQuery, setRentalSearchQuery] = useState("");
  const [selectedRentalBooking, setSelectedRentalBooking] = useState<any | null>(null);
  const [selectedRentalReturnItems, setSelectedRentalReturnItems] = useState<string[]>([]);
  const [searchingRental, setSearchingRental] = useState(false);
  const [topUpModalOpen, setTopUpModalOpen] = useState(false);
  const [topUpAmountInput, setTopUpAmountInput] = useState(0);

  // Mode: Queue / Recent Sales State & Reassign Modal
  const [pendingSales, setPendingSales] = useState<any[]>([]);
  const [loadingQueue, setLoadingQueue] = useState(false);
  const [queueStatusFilter, setQueueStatusFilter] = useState<string>("PENDING");
  const [showReassignModal, setShowReassignModal] = useState(false);
  const [reassignSale, setReassignSale] = useState<any | null>(null);
  const [targetSalesmanId, setTargetSalesmanId] = useState("");

  // Queue Verification & Receipt States
  const [selectedQueueSale, setSelectedQueueSale] = useState<any | null>(null);
  const [showVerifyModal, setShowVerifyModal] = useState(false);
  const [queuePayment, setQueuePayment] = useState<PaymentAllocationState>(() =>
    createInitialPaymentState("CASH", 0)
  );
  const [queuePriceAdjustment, setQueuePriceAdjustment] = useState<number>(0);
  const [completingQueueSale, setCompletingQueueSale] = useState(false);
  const [queueItemSerials, setQueueItemSerials] = useState<Record<string, string[]>>({});
  const [queueAvailableSerials, setQueueAvailableSerials] = useState<Record<string, string[]>>({});
  const [queueSerialInputs, setQueueSerialInputs] = useState<Record<string, string>>({});
  const [queueFulfillLocationId, setQueueFulfillLocationId] = useState<string>("");
  const [reassigningQueueLocation, setReassigningQueueLocation] = useState(false);
  const [loadingQueueSerials, setLoadingQueueSerials] = useState(false);

  // Cancellation Modal States
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelSaleTarget, setCancelSaleTarget] = useState<any | null>(null);
  const [cancelReason, setCancelReason] = useState<string>("Customer Forfeited Advance (Non-refundable)");
  const [forfeitAdvanceInput, setForfeitAdvanceInput] = useState<boolean>(true);
  const [cancellingSale, setCancellingSale] = useState(false);

  const handleReassignSalesman = async () => {
    if (!reassignSale) return;
    try {
      const res = await fetch(`/api/sales/${reassignSale._id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ salesmanId: targetSalesmanId || undefined }),
      });
      const data = await res.json();
      if (data.success) {
        alert(data.message || "Salesman attribution updated!");
        setShowReassignModal(false);
        fetchQueue();
      } else {
        alert(data.error || "Failed to update salesman attribution.");
      }
    } catch (err: any) {
      alert(err.message || "Network error.");
    }
  };

  const openQueueVerifyModal = async (sale: any) => {
    setSelectedQueueSale(sale);
    setQueuePriceAdjustment(0);
    setQueuePayment(createInitialPaymentState((sale.paymentMethod as any) || "CASH", 0));
    const locId = (sale.location?._id || sale.location || "").toString();
    setQueueFulfillLocationId(locId);

    // Initialize existing serial numbers
    const initSerials: Record<string, string[]> = {};
    for (const item of sale.items || []) {
      const pId = (item.product?._id || item.product || "").toString();
      if (pId) {
        initSerials[pId] = Array.isArray(item.serialNumbers) ? [...item.serialNumbers] : [];
      }
    }
    setQueueItemSerials(initSerials);
    setQueueSerialInputs({});
    setShowVerifyModal(true);

    // Fetch available serial numbers for serialized items in this sale
    setLoadingQueueSerials(true);
    try {
      const availMap: Record<string, string[]> = {};
      for (const item of sale.items || []) {
        const pId = (item.product?._id || item.product || "").toString();
        if (!pId) continue;
        const prodMeta = products.find((p) => p._id === pId);
        const isTracked = prodMeta?.serialTracking ?? (item.serialNumbers && item.serialNumbers.length > 0);
        if (isTracked) {
          const res = await fetch(`/api/serial-numbers?product=${pId}&status=Available&limit=100`);
          const data = await res.json();
          if (data.success && Array.isArray(data.data)) {
            availMap[pId] = data.data.map((s: any) => s.serialNumber);
          }
        }
      }
      setQueueAvailableSerials(availMap);
    } catch (err) {
      console.error("Error fetching serials for queue sale:", err);
    } finally {
      setLoadingQueueSerials(false);
    }
  };

  const handleReassignQueueLocation = async (newLocationId: string) => {
    if (!selectedQueueSale || !newLocationId || newLocationId === queueFulfillLocationId) return;
    try {
      setReassigningQueueLocation(true);
      const res = await fetch(`/api/sales/${selectedQueueSale._id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locationId: newLocationId }),
      });
      const data = await res.json();
      if (data.success) {
        const targetLoc = locations.find((l) => l._id === newLocationId);
        const locName = targetLoc ? targetLoc.name : "Warehouse";
        setQueueFulfillLocationId(newLocationId);
        setSelectedQueueSale((prev: any) => prev ? { ...prev, location: newLocationId, locationName: locName } : null);
        setPendingSales((prev) =>
          prev.map((s) => (s._id === selectedQueueSale._id ? { ...s, location: newLocationId, locationName: locName } : s))
        );
      } else {
        alert(data.error || "Failed to reassign location.");
      }
    } catch (err: any) {
      alert(err.message || "Failed to reassign location.");
    } finally {
      setReassigningQueueLocation(false);
    }
  };

  const handleAddSerialToQueueItem = (productId: string, rawSerial: string, requiredQty: number) => {
    const clean = rawSerial.trim();
    if (!clean) return;

    const currentList = queueItemSerials[productId] || [];
    if (currentList.some((s) => s.toUpperCase() === clean.toUpperCase())) {
      alert(`Serial number '${clean}' is already assigned to this item.`);
      return;
    }
    for (const [otherPId, otherList] of Object.entries(queueItemSerials)) {
      if (otherPId !== productId && otherList.some((s) => s.toUpperCase() === clean.toUpperCase())) {
        alert(`Serial number '${clean}' is already assigned to another item in this order.`);
        return;
      }
    }

    if (currentList.length >= requiredQty) {
      alert(`This item only requires ${requiredQty} serial number(s). Remove one before adding another.`);
      return;
    }

    setQueueItemSerials((prev) => ({
      ...prev,
      [productId]: [...(prev[productId] || []), clean],
    }));
    setQueueSerialInputs((prev) => ({
      ...prev,
      [productId]: "",
    }));
  };

  const handleRemoveSerialFromQueueItem = (productId: string, serialToRemove: string) => {
    setQueueItemSerials((prev) => ({
      ...prev,
      [productId]: (prev[productId] || []).filter((s) => s !== serialToRemove),
    }));
  };

  const handleCompleteQueueCheckout = async () => {
    if (!selectedQueueSale) return;

    // Strict validation: Ensure all serialized products have required serials assigned
    for (const item of selectedQueueSale.items || []) {
      const pId = (item.product?._id || item.product || "").toString();
      const prodMeta = products.find((p) => p._id === pId);
      const isTracked = prodMeta?.serialTracking || (queueAvailableSerials[pId] && queueAvailableSerials[pId].length > 0) || (item.serialNumbers && item.serialNumbers.length > 0);
      const assigned = queueItemSerials[pId] || [];
      if (isTracked && assigned.length !== item.quantity) {
        alert(
          `Serial Number Required:\n'${item.productName || "Product"}' requires ${item.quantity} serial number(s), but only ${assigned.length} assigned.\n\nPlease scan or select all serial numbers before completing checkout.`
        );
        return;
      }
    }

    try {
      setCompletingQueueSale(true);

      const adjNum = Number(queuePriceAdjustment || 0);
      const remainingBalance =
        selectedQueueSale.balanceDue !== undefined
          ? Math.max(0, Number(selectedQueueSale.balanceDue))
          : Math.max(0, selectedQueueSale.totalAmount - (selectedQueueSale.totalPaid || 0));
      const finalCheckoutAmount = Math.max(0, remainingBalance + adjNum);

      const queueAllocations =
        finalCheckoutAmount <= 0 ? [] : buildPaymentAllocations(queuePayment, finalCheckoutAmount);

      const queueAllocatedSum = queueAllocations.reduce((sum, a) => sum + Number(a.amount || 0), 0);
      if (finalCheckoutAmount > 0 && queueAllocatedSum < finalCheckoutAmount - 0.5) {
        alert(
          `Split payment total (Rs. ${queueAllocatedSum.toLocaleString()}) is less than final collection amount (Rs. ${finalCheckoutAmount.toLocaleString()}).`
        );
        setCompletingQueueSale(false);
        return;
      }

      const noteText = adjNum !== 0
        ? (adjNum > 0
            ? `Price Adjustment / Late Fee: +Rs. ${adjNum}`
            : `Discount Adjustment: -Rs. ${Math.abs(adjNum)}`)
        : undefined;

      const itemSerialsPayload = Object.entries(queueItemSerials).map(([productId, serialNumbers]) => ({
        productId,
        serialNumbers,
      }));

      const res = await fetch(`/api/sales/${selectedQueueSale._id}/checkout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          paymentAllocations: queueAllocations,
          priceAdjustment: adjNum,
          notes: noteText,
          itemSerials: itemSerialsPayload,
        }),
      });
      const data = await res.json();
      if (data.success) {
        const locObj = locations.find(
          (l) => l._id === (selectedQueueSale.location?._id || selectedQueueSale.location)
        );
        const locName = locObj ? locObj.name : "Warehouse";

        if (data.receiptData) {
          setCompletedReceiptData(data.receiptData);
        } else {
          const revisedDiscount = (selectedQueueSale.discountAmount || 0) + (adjNum < 0 ? Math.abs(adjNum) : 0);
          const revisedAdditional = (selectedQueueSale.additionalCharges || 0) + (adjNum > 0 ? adjNum : 0);
          const revisedTotal = Math.max(0, selectedQueueSale.totalAmount + adjNum);

          setCompletedReceiptData({
            invoiceNumber: data.invoice?.invoiceNumber || selectedQueueSale.saleNumber,
            date: new Date().toLocaleString(),
            locationName: locName,
            cashierName: currentUser?.username || "Warehouse Cashier",
            salesmanName: selectedQueueSale.salesmanName || "Direct Counter",
            customerName: selectedQueueSale.customerName || "Walk-in Customer",
            customerPhone: selectedQueueSale.customerPhone || "N/A",
            items: (selectedQueueSale.items || []).map((it: any) => {
              const pId = (it.product?._id || it.product || "").toString();
              const assignedSns = queueItemSerials[pId] || it.serialNumbers || [];
              return {
                productName: it.productName || "Product Item",
                condition: it.condition || "New",
                quantity: it.quantity || 1,
                unitPrice: it.unitPrice || 0,
                lineTotal: it.lineTotal || (it.quantity * (it.unitPrice || 0)),
                serialNumbers: assignedSns,
              };
            }),
            subtotal: selectedQueueSale.subtotal || selectedQueueSale.totalAmount,
            discountAmount: revisedDiscount,
            deliveryCharges: selectedQueueSale.deliveryCharges || 0,
            additionalCharges: revisedAdditional,
            totalAmount: revisedTotal,
            paidAmount: revisedTotal,
            changeDue: 0,
            balanceDue: 0,
            payments:
              queueAllocations.length > 0
                ? queueAllocations
                : [{ method: "ADVANCE_SETTLED", amount: selectedQueueSale.totalPaid || revisedTotal }],
          });
        }

        setShowReceiptModal(true);
        setShowVerifyModal(false);
        setSelectedQueueSale(null);
        setQueuePriceAdjustment(0);
        setQueuePayment(createInitialPaymentState("CASH", 0));
        setQueueItemSerials({});
        setQueueAvailableSerials({});
        setQueueSerialInputs({});
        fetchQueue();
        if (mode === "ONLINE") fetchOnlineOrders();
        refreshProducts();
        broadcastOrderSync();
      } else {
        alert(data.error || "Failed to complete queue sale.");
      }
    } catch (err: any) {
      alert(err.message || "Failed to complete queue checkout.");
    } finally {
      setCompletingQueueSale(false);
    }
  };


  // Mode: Online State
  const [shippingAddress, setShippingAddress] = useState("");
  const [courierName, setCourierName] = useState("Bykea");
  const [riderName, setRiderName] = useState("");
  const [trackingNumber, setTrackingNumber] = useState("");
  const [onlineProductId, setOnlineProductId] = useState("");
  const [onlinePrice, setOnlinePrice] = useState(0);
  const [onlineOrders, setOnlineOrders] = useState<any[]>([]);
  const [loadingOnlineOrders, setLoadingOnlineOrders] = useState(false);

  const fetchOnlineOrders = async () => {
    try {
      setLoadingOnlineOrders(true);
      const res = await fetch("/api/sales/queue?locationId=ALL&status=PENDING", {
        cache: "no-store",
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.data)) {
        const onlineSources = new Set(["WEBSITE", "WHATSAPP", "INSTAGRAM", "PHONE"]);
        setOnlineOrders(data.data.filter((s: any) => onlineSources.has(s.saleSource)));
      }
    } catch {
      // ignore
    } finally {
      setLoadingOnlineOrders(false);
    }
  };

  const handleOnlineOrderAction = async (
    sale: any,
    action: "PICK_PACK" | "DISPATCH"
  ) => {
    try {
      setSubmitting(true);
      const payload: any = {
        saleId: sale._id,
        action,
        processedBy: currentUser?.username || "online-system",
      };
      if (action === "DISPATCH") {
        payload.courierName = courierName || "Bykea";
        payload.trackingNumber = trackingNumber || `TRK-${Date.now().toString().slice(-6)}`;
      }
      const res = await fetch("/api/sales/online", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data.success) {
        fetchOnlineOrders();
        broadcastOrderSync();
      } else {
        alert(data.error || "Failed to update online order.");
      }
    } catch (err: any) {
      alert(err.message || "Failed to update online order.");
    } finally {
      setSubmitting(false);
    }
  };

  // Mode: Advance State (Multi-Item Support)
  const [advanceItems, setAdvanceItems] = useState<any[]>([]);
  const [newAdvanceProdId, setNewAdvanceProdId] = useState("");
  const [newAdvanceQty, setNewAdvanceQty] = useState(1);
  const [newAdvancePrice, setNewAdvancePrice] = useState(0);
  const [newAdvanceSerial, setNewAdvanceSerial] = useState("");
  const [advancePayment, setAdvancePayment] = useState<PaymentAllocationState>(() =>
    createInitialPaymentState("CASH", 0)
  );
  const [expectedDate, setExpectedDate] = useState("");
  const [advanceNotes, setAdvanceNotes] = useState("");
  const [reserveSerial, setReserveSerial] = useState(true);

  // Mode: Returns & Exchange State (with Rental Swap option)
  const [returnSubMode, setReturnSubMode] = useState<"INVOICE" | "RENTAL_SWAP">("INVOICE");
  const [searchInvoiceNumber, setSearchInvoiceNumber] = useState("");
  const [searchingInvoice, setSearchingInvoice] = useState(false);
  const [foundSale, setFoundSale] = useState<any | null>(null);
  const [returnSelectedItems, setReturnSelectedItems] = useState<Record<string, any>>({});
  const [returnReplacementItems, setReturnReplacementItems] = useState<any[]>([]);
  const [returnNotes, setReturnNotes] = useState("");
  const [submittingReturn, setSubmittingReturn] = useState(false);
  const [newReplacementProdId, setNewReplacementProdId] = useState("");
  const [newReplacementSerial, setNewReplacementSerial] = useState("");
  const [newReplacementQty, setNewReplacementQty] = useState(1);
  const [newReplacementPrice, setNewReplacementPrice] = useState(0);
  const [returnError, setReturnError] = useState("");
  const [returnSuccessMsg, setReturnSuccessMsg] = useState("");

  // Rental Return & Game Swap specific state
  interface RentalReturnItemEntry {
    productId: string;
    productName: string;
    condition: string;
    serialNumber?: string;
    securityDeposit: number;
    feeDeducted: number;
    netCredit: number;
  }
  const [rentalReturnItems, setRentalReturnItems] = useState<RentalReturnItemEntry[]>([]);
  const [rentalReturnProdId, setRentalReturnProdId] = useState("");
  const [rentalReturnCondition, setRentalReturnCondition] = useState("Used");
  const [rentalReturnSerial, setRentalReturnSerial] = useState("");
  const [rentalSecurityDeposit, setRentalSecurityDeposit] = useState(0);
  const [rentalFeeDeducted, setRentalFeeDeducted] = useState(0);
  const [rentalTopUpCash, setRentalTopUpCash] = useState(0);

  const handleAddReturnedRentalItem = () => {
    if (!rentalReturnProdId) {
      alert("Please select a returned CD game first.");
      return;
    }
    if (rentalSecurityDeposit <= 0) {
      alert("Security deposit amount must be greater than 0.");
      return;
    }
    const selectedProd = products.find((p) => p._id === rentalReturnProdId);
    const deposit = Number(rentalSecurityDeposit || 0);
    const fee = Number(rentalFeeDeducted || 0);
    const netCredit = Math.max(0, deposit - fee);

    const newItem: RentalReturnItemEntry = {
      productId: rentalReturnProdId,
      productName: selectedProd?.name || "Returned CD Game",
      condition: rentalReturnCondition,
      serialNumber: rentalReturnSerial.trim() || undefined,
      securityDeposit: deposit,
      feeDeducted: fee,
      netCredit,
    };

    setRentalReturnItems((prev) => [...prev, newItem]);
    setRentalReturnProdId("");
    setRentalReturnSerial("");
    setRentalSecurityDeposit(0);
    setRentalFeeDeducted(0);
  };

  const handleRemoveReturnedRentalItem = (index: number) => {
    setRentalReturnItems((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleUpdateReturnItemFee = (index: number, newFee: number) => {
    setRentalReturnItems((prev) =>
      prev.map((it, idx) => {
        if (idx !== index) return it;
        const validFee = Math.max(0, Number(newFee || 0));
        return {
          ...it,
          feeDeducted: validFee,
          netCredit: Math.max(0, it.securityDeposit - validFee),
        };
      })
    );
  };

  const handleUpdateReturnItemDeposit = (index: number, newDeposit: number) => {
    setRentalReturnItems((prev) =>
      prev.map((it, idx) => {
        if (idx !== index) return it;
        const validDep = Math.max(0, Number(newDeposit || 0));
        return {
          ...it,
          securityDeposit: validDep,
          netCredit: Math.max(0, validDep - it.feeDeducted),
        };
      })
    );
  };

  // Mode: Direct Trade-In State
  const [tradeInProductId, setTradeInProductId] = useState("");
  const [tradeInCondition, setTradeInCondition] = useState("Used");
  const [tradeInSerial, setTradeInSerial] = useState("");
  const [tradeInValue, setTradeInValue] = useState(0);
  const [replacementProductId, setReplacementProductId] = useState("");

  // Barcode & Mobile Camera Scanner State
  const [showCameraModal, setShowCameraModal] = useState(false);
  const [activeScanTarget, setActiveScanTarget] = useState<
    "POS" | "ONLINE" | "ADVANCE" | "TRADEIN_IN" | "TRADEIN_OUT" | "RETURNS" | "RENTAL_IN" | "RENTAL_OUT"
  >("ONLINE");
  const [scanBarcodeInput, setScanBarcodeInput] = useState("");

  const mergeProductsIntoState = (incoming: any[]) => {
    if (!Array.isArray(incoming) || incoming.length === 0) return;
    const byId = new Map<string, any>();
    for (const p of incoming) {
      if (p?._id) byId.set(String(p._id), p);
    }

    setProducts((prev) => {
      const next = prev.map((p) => {
        const fresh = byId.get(String(p._id));
        return fresh ? { ...p, ...fresh } : p;
      });
      const existingIds = new Set(prev.map((p) => String(p._id)));
      const added = incoming.filter((p) => p?._id && !existingIds.has(String(p._id)));
      return added.length > 0 ? [...next, ...added] : next;
    });

    setCartItems((prev) =>
      prev.map((it) => {
        const fresh = byId.get(String(it.product?._id));
        if (!fresh) return it;
        return {
          ...it,
          product: {
            ...it.product,
            ...fresh,
            stockBreakdown: fresh.stockBreakdown || it.product?.stockBreakdown,
          },
        };
      })
    );
  };

  const refreshProducts = async (searchQuery?: string): Promise<any[]> => {
    try {
      const url = searchQuery?.trim()
        ? `/api/products?search=${encodeURIComponent(searchQuery.trim())}&limit=60`
        : `/api/products?limit=120`;
      const res = await fetch(url, { cache: "no-store" });
      const data = await res.json();
      if (data.success && Array.isArray(data.data)) {
        setCatalogLoadError("");
        if (searchQuery?.trim()) {
          mergeProductsIntoState(data.data);
        } else {
          setProducts(data.data);
          const freshById = new Map<string, any>(data.data.map((p: any) => [String(p._id), p]));
          setCartItems((prev) =>
            prev.map((it) => {
              const fresh = freshById.get(String(it.product?._id));
              return fresh ? { ...it, product: { ...it.product, ...fresh } } : it;
            })
          );
        }
        return data.data;
      }
      if (!searchQuery?.trim()) {
        setCatalogLoadError(data.error || "Failed to load products catalog.");
      }
    } catch (err: any) {
      console.error("Failed to refresh products", err);
      if (!searchQuery?.trim()) {
        setCatalogLoadError(err?.message || "Failed to load products catalog.");
      }
    }
    return [];
  };

  const handleResolveBarcode = async (
    codeValue: string,
    targetOverride?: string,
    options?: { suppressNotFoundAlert?: boolean }
  ): Promise<boolean> => {
    const code = codeValue.trim();
    if (!code) return false;

    const target = targetOverride || activeScanTarget;
    setScanBarcodeInput("");

    try {
      // 1. If target is RENTAL_IN or code starts with RENT-, check for active RentalBooking first
      if (target === "RENTAL_IN" || code.toUpperCase().startsWith("RENT-")) {
        const rentRes = await fetch(`/api/sales/rentals?query=${encodeURIComponent(code)}`);
        const rentData = await rentRes.json();
        if (rentData.success && Array.isArray(rentData.data) && rentData.data.length > 0) {
          const booking = rentData.data[0];
          setSelectedRentalBooking(booking);

          const activeRentedItems = (booking.items || []).filter(
            (it: any) => it.status === "ON_RENT" || !it.status
          );

          if (activeRentedItems.length > 0) {
            const now = new Date();

            // Ensure all scanned products exist in dropdown options
            activeRentedItems.forEach((it: any) => {
              const matchedProdId = (it.product?._id || it.product).toString();
              const prodObj = products.find((p) => p._id?.toString() === matchedProdId);
              if (!prodObj && it.productName) {
                setProducts((prev) => [
                  {
                    _id: matchedProdId,
                    name: it.productName,
                    sku: it.sku || "RENTAL-ITEM",
                    sellingPrice: it.depositPaid,
                  },
                  ...prev,
                ]);
              }
            });

            // Map all active rented CDs from this booking into loadedReturnEntries
            const loadedReturnEntries: RentalReturnItemEntry[] = activeRentedItems.map((it: any) => {
              const matchedProdId = (it.product?._id || it.product).toString();
              const rentedDate = new Date(it.rentedAt || booking.createdAt);
              const diffDays = Math.max(1, Math.ceil((now.getTime() - rentedDate.getTime()) / (1000 * 3600 * 24)));
              const rentCut = it.perDayRate > 0 ? diffDays * it.perDayRate : 0;
              const dep = Number(it.depositPaid || 0);
              const netCred = Math.max(0, dep - rentCut);

              return {
                productId: matchedProdId,
                productName: it.productName || "Rented DVD Game",
                condition: it.condition || "Used",
                serialNumber: it.serialNumber || undefined,
                securityDeposit: dep,
                feeDeducted: rentCut,
                netCredit: netCred,
              };
            });

            // Populate all rented CDs into the return list
            setRentalReturnItems(loadedReturnEntries);

            // Reset single-input fields
            setRentalReturnProdId("");
            setRentalReturnSerial("");
            setRentalSecurityDeposit(0);
            setRentalFeeDeducted(0);

            if (booking.customerName) setCustomerName(booking.customerName);
            if (booking.customerPhone) setCustomerPhone(booking.customerPhone);

            return true;
          }
        }
      }

      const scanRes = await fetch(`/api/barcodes/scan?barcode=${encodeURIComponent(code)}`);
      const scanData = await scanRes.json();

      let foundProduct: any = null;
      let scannedSerial: string | undefined = undefined;

      if (scanRes.ok && scanData.success && scanData.data?.product) {
        foundProduct = scanData.data.product;
        scannedSerial = scanData.data.serialDetails?.serialNumber || (scanData.data.type === "SERIAL" ? code : undefined);
      } else {
        foundProduct = products.find(
          (p) =>
            p.barcode?.toLowerCase() === code.toLowerCase() ||
            p.sku?.toLowerCase() === code.toLowerCase() ||
            p._id === code
        );
      }

      if (!foundProduct) {
        if (!options?.suppressNotFoundAlert) {
          alert(`Barcode / Product / Rental Invoice '${code}' not found.`);
        }
        return false;
      }

      // Sync scanned product (including live stockBreakdown) into master list
      mergeProductsIntoState([foundProduct]);

      if (target === "ONLINE") {
        setOnlineProductId(foundProduct._id);
        setOnlinePrice(foundProduct.sellingPrice || 0);
      } else if (target === "ADVANCE") {
        const existingIdx = advanceItems.findIndex((it) => it.productId === foundProduct._id);
        if (existingIdx >= 0) {
          const updated = [...advanceItems];
          const existingItem = updated[existingIdx];
          const currentSerials: string[] = Array.isArray(existingItem.serialNumbers)
            ? [...existingItem.serialNumbers]
            : existingItem.serialNumber
            ? [existingItem.serialNumber]
            : [];
          if (scannedSerial && currentSerials.includes(scannedSerial)) {
            alert(`Serial number '${scannedSerial}' is already in the booking list.`);
            return true;
          }
          if (scannedSerial) currentSerials.push(scannedSerial);
          updated[existingIdx] = {
            ...existingItem,
            quantity: existingItem.quantity + 1,
            serialNumbers: currentSerials,
            serialNumber: currentSerials[0] || "",
          };
          setAdvanceItems(updated);
        } else {
          setAdvanceItems([
            ...advanceItems,
            {
              productId: foundProduct._id,
              productName: foundProduct.name,
              condition: foundProduct.condition || "New",
              serialTracking: Boolean(foundProduct.serialTracking),
              quantity: 1,
              unitPrice: foundProduct.sellingPrice || 0,
              serialNumbers: scannedSerial ? [scannedSerial] : [],
              serialNumber: scannedSerial || "",
            },
          ]);
        }
      } else if (target === "TRADEIN_IN") {
        setTradeInProductId(foundProduct._id);
        if (scannedSerial) setTradeInSerial(scannedSerial);
      } else if (target === "TRADEIN_OUT") {
        setReplacementProductId(foundProduct._id);
      } else if (target === "RENTAL_IN") {
        setRentalReturnProdId(foundProduct._id);
        if (scannedSerial) setRentalReturnSerial(scannedSerial);
      } else if (target === "RENTAL_OUT") {
        setNewReplacementProdId(foundProduct._id);
        setNewReplacementPrice(foundProduct.sellingPrice || 0);
        if (scannedSerial) setNewReplacementSerial(scannedSerial);
      } else if (target === "POS") {
        addToCart(foundProduct, scannedSerial);
      }
      return true;
    } catch (err) {
      console.error("Failed to resolve barcode", err);
      if (!options?.suppressNotFoundAlert) {
        alert("Error scanning barcode.");
      }
      return false;
    }
  };

  const loadProductsCatalog = async () => {
    try {
      setLoadingMaster(true);
      setCatalogLoadError("");
      await refreshProducts();
    } finally {
      setLoadingMaster(false);
    }
  };

  useEffect(() => {
    // Fetch lightweight branch/staff/customer metadata independently so slow product pricing never blocks location defaults
    Promise.allSettled([
      fetch("/api/locations", { cache: "no-store" }).then((r) => r.json()),
      fetch("/api/users/active", { cache: "no-store" }).then((r) => r.json()),
      fetch("/api/customers", { cache: "no-store" }).then((r) => r.json()),
      fetch("/api/auth/me", { cache: "no-store" }).then((r) => r.json()),
    ]).then(([locResult, userResult, custResult, meResult]) => {
      if (locResult.status === "fulfilled" && locResult.value?.success && locResult.value.data?.length > 0) {
        setLocations(locResult.value.data);
        if (modeParam !== "QUEUE") {
          setSelectedLocation((prev) =>
            prev === "ALL" ? getDefaultOperatingLocationId(locResult.value.data) : prev
          );
        }
      }
      if (userResult.status === "fulfilled" && userResult.value?.success) {
        setSalesmen(userResult.value.data);
      }
      if (custResult.status === "fulfilled" && custResult.value?.success) {
        setCustomers(custResult.value.data);
      }
      if (meResult.status === "fulfilled" && meResult.value?.success) {
        setCurrentUser(meResult.value.data);
      }
    });

    loadProductsCatalog();
  }, []);

  // Debounced live server search for POS catalog beyond initial load
  useEffect(() => {
    if (mode !== "POS") return;
    const q = productSearch.trim();
    setPosSearchNotice("");
    if (q.length < 2) {
      setPosSearching(false);
      return;
    }

    let cancelled = false;
    setPosSearching(true);
    const timer = setTimeout(async () => {
      await refreshProducts(q);
      if (!cancelled) setPosSearching(false);
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [productSearch, mode]);

  const filteredPosProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return products;

    const tokens = q.split(/\s+/).filter(Boolean);
    const matches = products.filter((p) => {
      const haystack = [
        p.name,
        p.sku,
        p.barcode,
        p.brand,
        p.modelNumber,
        p.model,
        p.condition,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return tokens.every((tok) => haystack.includes(tok));
    });

    return matches.sort((a, b) => {
      const aExact = a.barcode?.toLowerCase() === q || a.sku?.toLowerCase() === q ? 0 : 1;
      const bExact = b.barcode?.toLowerCase() === q || b.sku?.toLowerCase() === q ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;

      const aStarts = a.name?.toLowerCase().startsWith(q) || a.sku?.toLowerCase().startsWith(q) ? 0 : 1;
      const bStarts = b.name?.toLowerCase().startsWith(q) || b.sku?.toLowerCase().startsWith(q) ? 0 : 1;
      if (aStarts !== bStarts) return aStarts - bStarts;

      const aStock = (a.totalStock || 0) > 0 ? 0 : 1;
      const bStock = (b.totalStock || 0) > 0 ? 0 : 1;
      return aStock - bStock;
    });
  }, [products, productSearch]);

  const broadcastOrderSync = () => {
    try {
      const channel = new BroadcastChannel("pgs_orders_sync");
      channel.postMessage({ type: "ORDER_UPDATED", timestamp: Date.now() });
      channel.close();
    } catch {}
  };

  const fetchQueue = async (silent = false) => {
    try {
      if (!silent) setLoadingQueue(true);
      const res = await fetch(
        `/api/sales/queue?locationId=${selectedLocation || "ALL"}&salesmanId=${selectedSalesman || "ALL"}&status=${queueStatusFilter}`,
        { cache: "no-store" }
      );
      const data = await res.json();
      if (data.success) {
        setPendingSales(data.data || []);
      }
    } catch (err) {
      console.error("Failed to fetch queue", err);
    } finally {
      if (!silent) setLoadingQueue(false);
    }
  };

  useEffect(() => {
    if (mode === "ONLINE") {
      fetchOnlineOrders();
    }
  }, [mode]);

  useEffect(() => {
    if (mode === "QUEUE") {
      fetchQueue(false);
      let lastQueueFetchMs = Date.now();
      const fetchQueueThrottled = () => {
        const now = Date.now();
        if (now - lastQueueFetchMs < 3000) return;
        lastQueueFetchMs = now;
        fetchQueue(true);
      };

      // Low-frequency fallback poll (45s) only when tab is active/visible
      const interval = setInterval(() => {
        if (document.visibilityState === "visible") {
          fetchQueueThrottled();
        }
      }, 45000);

      const onFocus = () => fetchQueueThrottled();
      const onVisibilityChange = () => {
        if (document.visibilityState === "visible") fetchQueueThrottled();
      };

      window.addEventListener("focus", onFocus);
      document.addEventListener("visibilitychange", onVisibilityChange);

      let channel: BroadcastChannel | null = null;
      try {
        channel = new BroadcastChannel("pgs_orders_sync");
        channel.onmessage = () => fetchQueue(true);
      } catch {}

      return () => {
        clearInterval(interval);
        window.removeEventListener("focus", onFocus);
        document.removeEventListener("visibilitychange", onVisibilityChange);
        if (channel) channel.close();
      };
    }
  }, [mode, selectedLocation, selectedSalesman, queueStatusFilter]);

  // Auto-focus and open verification modal if targetSaleId is specified in URL
  useEffect(() => {
    if (targetSaleIdParam && pendingSales.length > 0 && !showVerifyModal) {
      const found = pendingSales.find((s) => s._id === targetSaleIdParam);
      if (found && found.status !== "COMPLETED") {
        openQueueVerifyModal(found);
      }
    }
  }, [targetSaleIdParam, pendingSales, showVerifyModal]);

  const handleOpenCancelModal = (sale: any) => {
    const hasPaidDeposit = Number(sale.totalPaid || 0) > 0;
    setCancelSaleTarget(sale);
    setCancelReason(
      hasPaidDeposit
        ? "Customer Forfeited Advance (Non-refundable / Store Retains Deposit)"
        : "Customer Changed Mind / Other"
    );
    setForfeitAdvanceInput(
      hasPaidDeposit && (sale.saleSource === "ADVANCE_BOOKING" || sale.status === "PAYMENT_PENDING")
    );
    setShowCancelModal(true);
  };

  const handleExecuteSaleCancellation = async () => {
    if (!cancelSaleTarget) return;
    try {
      setCancellingSale(true);
      const hasPaidDeposit = Number(cancelSaleTarget.totalPaid || 0) > 0;
      const res = await fetch(`/api/sales/${cancelSaleTarget._id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          forfeitAdvance: hasPaidDeposit ? forfeitAdvanceInput : false,
          cancellationReason: cancelReason,
        }),
      });
      const data = await res.json();
      if (data.success) {
        alert(data.message || `Order ${cancelSaleTarget.saleNumber} cancelled successfully.`);
        setShowCancelModal(false);
        setCancelSaleTarget(null);
        fetchQueue();
        if (mode === "ONLINE") fetchOnlineOrders();
        refreshProducts();
        broadcastOrderSync();
      } else {
        alert(data.error || "Failed to cancel sale.");
      }
    } catch {
      alert("Error cancelling sale.");
    } finally {
      setCancellingSale(false);
    }
  };

  const addToCart = (product: any, scannedSerial?: string) => {
    const masterProd = products.find((p) => String(p._id) === String(product._id));
    const resolvedProduct =
      Array.isArray(product?.stockBreakdown) && product.stockBreakdown.length > 0
        ? product
        : masterProd || product;

    const existing = cartItems.find((item) => String(item.product._id) === String(resolvedProduct._id));
    if (existing) {
      const existingSerials = existing.serialNumbers || [];
      let newSerials = [...existingSerials];
      let newQty = existing.quantity;

      if (scannedSerial) {
        if (!newSerials.includes(scannedSerial)) {
          newSerials.push(scannedSerial);
          if (newSerials.length > existing.quantity) {
            newQty = newSerials.length;
          }
        }
      } else {
        newQty = existing.quantity + 1;
      }

      setCartItems(
        cartItems.map((item) =>
          String(item.product._id) === String(resolvedProduct._id)
            ? { ...item, product: resolvedProduct, quantity: newQty, serialNumbers: newSerials }
            : item
        )
      );
    } else {
      setCartItems([
        ...cartItems,
        {
          product: resolvedProduct,
          quantity: 1,
          unitPrice: resolvedProduct.sellingPrice,
          serialNumbers: scannedSerial ? [scannedSerial] : [],
          fulfillmentLocationId: "", // DEFAULT: NONE SELECTED to prevent mistakes
          fulfillmentLocationName: "",
        },
      ]);
    }
  };

  const removeFromCart = (index: number) => {
    setCartItems(cartItems.filter((_, i) => i !== index));
  };

  const cartSubtotal = cartItems.reduce((acc, item) => acc + item.unitPrice * item.quantity, 0);
  const cartTotal = Math.max(0, cartSubtotal - discountAmount + deliveryCharges);

  const handleCompletePOS = async () => {
    if (cartItems.length === 0) {
      alert("Cart is empty.");
      return;
    }
    if (!customerName.trim() || !customerPhone.trim()) {
      alert("Please enter both Customer Name and Phone Number to complete the POS sale.");
      return;
    }
    const itemLocIds = Array.from(
      new Set(cartItems.map((it) => it.fulfillmentLocationId).filter(Boolean))
    );
    const targetLocationId =
      selectedLocation && selectedLocation !== "ALL"
        ? selectedLocation
        : itemLocIds.length === 1
        ? itemLocIds[0]
        : getDefaultOperatingLocationId(locations);
    if (!targetLocationId) {
      alert("Please select a valid Store Location.");
      return;
    }

    // Explicit Branch Validation: Prevent mistakes by requiring a fulfilling branch for each item
    for (const it of cartItems) {
      if (!it.fulfillmentLocationId) {
        alert(
          `⚠️ Branch select nahi hui: "${it.product.name}"!\n\nGhalti se bachne ke liye please dropdown se select karein ke yeh product kis branch se uthaya gaya hai.`
        );
        return;
      }
    }

    const allocations = buildPaymentAllocations(posPayment, cartTotal);

    const totalAllocated = allocations.reduce((acc, p) => acc + p.amount, 0);
    if (totalAllocated < cartTotal - 0.5) {
      alert(
        `Split payment total (Rs. ${totalAllocated.toLocaleString()}) is less than total amount (Rs. ${cartTotal.toLocaleString()}).`
      );
      return;
    }

    const targetSalesmanId = (selectedSalesman && selectedSalesman !== "ALL" && selectedSalesman !== "DIRECT")
      ? selectedSalesman
      : undefined;
    const selectedSalesmanObj = targetSalesmanId ? salesmen.find((s) => s._id === targetSalesmanId) : undefined;

    try {
      setSubmitting(true);
      const idempotencyKey = `POS-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

      const res = await fetch("/api/sales", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-idempotency-key": idempotencyKey,
        },
        body: JSON.stringify({
          creationMode: "DIRECT_COUNTER",
          saleSource: targetSalesmanId ? "SALESMAN" : "DIRECT_COUNTER",
          locationId: targetLocationId,
          salesmanId: targetSalesmanId,
          salesmanName: selectedSalesmanObj ? selectedSalesmanObj.name : undefined,
          customerName: customerName || "Walk-in Customer",
          customerPhone: customerPhone || undefined,
          items: cartItems.map((it) => ({
            productId: it.product._id,
            condition: it.product.condition || "New",
            quantity: it.quantity,
            serialNumbers: it.serialNumbers,
            unitPrice: it.unitPrice,
            fulfillmentLocationId: it.fulfillmentLocationId,
            fulfillmentLocationName: it.fulfillmentLocationName,
          })),
          discountAmount,
          deliveryCharges,
          directComplete: true,
          paymentAllocations: allocations,
        }),
      });

      const data = await res.json();
      if (data.success) {
        setCompletedReceiptData({
          invoiceNumber: data.invoice?.invoiceNumber || data.data?.saleNumber,
          date: new Date(),
          locationName: locations.find((l) => l._id === targetLocationId)?.name || "Warehouse",
          cashierName: currentUser?.username || currentUser?.name || "Counter Staff",
          salesmanName: selectedSalesmanObj ? selectedSalesmanObj.name : undefined,
          customerName: customerName || "Walk-in Customer",
          customerPhone: customerPhone || undefined,
          items: cartItems.map((it) => ({
            productName: it.product.name,
            condition: it.product.condition || "New",
            quantity: it.quantity,
            unitPrice: it.unitPrice,
            lineTotal: it.unitPrice * it.quantity,
            serialNumbers: it.serialNumbers,
            fulfillmentLocationName: it.fulfillmentLocationName,
          })),
          subtotal: cartSubtotal,
          discountAmount,
          deliveryCharges,
          totalAmount: cartTotal,
          paidAmount: totalAllocated,
          changeDue: 0,
          payments: allocations,
        });
        setShowReceiptModal(true);
        setCartItems([]);
        setPosPayment(createInitialPaymentState("CASH", 0));
        setDiscountAmount(0);
        setDeliveryCharges(0);
        refreshProducts();
        broadcastOrderSync();
      } else {
        alert(data.error || "Failed to process sale.");
      }
    } catch (err: any) {
      alert(err.message || "Network error.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleOnlineSubmit = async () => {
    if (!onlineProductId) {
      alert("Please select a product for Online Order.");
      return;
    }

    try {
      setSubmitting(true);
      const idempotencyKey = `ONL-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
      const prod = products.find((p) => p._id === onlineProductId);

      const res = await fetch("/api/sales/online", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-idempotency-key": idempotencyKey,
        },
        body: JSON.stringify({
          saleSource: "WEBSITE",
          locationId: selectedLocation,
          customerName: customerName || "Online Customer",
          customerPhone: customerPhone || undefined,
          items: [
            {
              productId: onlineProductId,
              quantity: 1,
              unitPrice: onlinePrice || prod?.sellingPrice || 0,
            },
          ],
          deliveryCharges,
          notes: `Shipping Address: ${shippingAddress || "N/A"} • Courier/Rider: ${courierName} (${riderName || "N/A"}) • Tracking: ${trackingNumber || "N/A"}`,
          createdBy: "online-salesman",
        }),
      });

      const data = await res.json();
      if (data.success) {
        alert(`Online order ${data.data.saleNumber} created successfully!`);
        fetchOnlineOrders();
        broadcastOrderSync();
      } else {
        alert(data.error || "Failed to create online order.");
      }
    } catch (err: any) {
      alert(err.message || "Error creating online order.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddAdvanceItem = () => {
    if (!newAdvanceProdId) return;
    const selectedProd = products.find((p) => p._id === newAdvanceProdId);
    if (!selectedProd) return;

    const qty = newAdvanceQty > 0 ? Math.floor(newAdvanceQty) : 1;
    const price = newAdvancePrice > 0 ? newAdvancePrice : (selectedProd.sellingPrice || 0);
    if (price <= 0) {
      alert("Agreed Price must be greater than 0.");
      return;
    }

    const parsedSerials = Array.from(
      new Set(
        newAdvanceSerial
          .split(/[\s,]+/)
          .map((s) => s.trim())
          .filter(Boolean)
      )
    );

    if (parsedSerials.length > 0 && parsedSerials.length !== qty) {
      alert(
        `You entered ${parsedSerials.length} serial number(s) for Qty ${qty}. Either enter all ${qty} serials (comma-separated) or leave blank to assign at pickup.`
      );
      return;
    }

    const newItem = {
      productId: selectedProd._id,
      productName: selectedProd.name,
      condition: selectedProd.condition || "New",
      serialTracking: Boolean(selectedProd.serialTracking),
      quantity: qty,
      unitPrice: price,
      serialNumbers: parsedSerials,
      serialNumber: parsedSerials[0] || undefined,
    };

    setAdvanceItems([...advanceItems, newItem]);
    setNewAdvanceProdId("");
    setNewAdvanceQty(1);
    setNewAdvancePrice(0);
    setNewAdvanceSerial("");
  };

  const handleRemoveAdvanceItem = (index: number) => {
    setAdvanceItems(advanceItems.filter((_, idx) => idx !== index));
  };

  const advanceTotalPrice = advanceItems.reduce(
    (acc, item) => acc + (item.unitPrice || 0) * (item.quantity || 1),
    0
  );

  const handleAdvanceSubmit = async () => {
    if (advanceItems.length === 0) {
      alert("Please add at least one product to the Advance Booking list.");
      return;
    }
    if (!selectedLocation || selectedLocation === "ALL") {
      alert("Please select a specific Store Location (Branch / Warehouse) before saving Advance Booking.");
      return;
    }
    if (!customerName.trim() && !customerPhone.trim()) {
      alert("Please enter Customer Name and/or Phone Number for Advance Booking khata tracking.");
      return;
    }
    const effectiveAdvanceDeposit = getPaymentAllocatedTotal(advancePayment, 0, true);

    if (!effectiveAdvanceDeposit || effectiveAdvanceDeposit <= 0) {
      alert("Advance deposit amount must be greater than 0.");
      return;
    }
    if (effectiveAdvanceDeposit > advanceTotalPrice + 0.01) {
      alert(
        `Advance deposit (Rs. ${effectiveAdvanceDeposit.toLocaleString()}) cannot exceed total booking amount (Rs. ${advanceTotalPrice.toLocaleString()}).`
      );
      return;
    }

    const advanceAllocations = buildPaymentAllocations(advancePayment, 0, true);

    try {
      setSubmitting(true);
      const idempotencyKey = `ADV-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

      const targetLocationId = selectedLocation;
      const targetSalesmanId = (selectedSalesman && selectedSalesman !== "ALL" && selectedSalesman !== "DIRECT")
        ? selectedSalesman
        : undefined;
      const targetSalesmanObj = targetSalesmanId
        ? salesmen.find((s) => s._id === targetSalesmanId)
        : undefined;

      const res = await fetch("/api/sales/advance", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-idempotency-key": idempotencyKey,
        },
        body: JSON.stringify({
          locationId: targetLocationId,
          salesmanId: targetSalesmanId,
          salesmanName: targetSalesmanObj?.name,
          customerName: customerName.trim() || undefined,
          customerPhone: customerPhone.trim() || undefined,
          items: advanceItems.map((it) => ({
            productId: it.productId,
            quantity: it.quantity,
            unitPrice: it.unitPrice,
            condition: it.condition || "New",
            serialNumbers: Array.isArray(it.serialNumbers)
              ? it.serialNumbers
              : it.serialNumber
              ? [it.serialNumber]
              : [],
          })),
          advanceAmount: effectiveAdvanceDeposit,
          paymentMethod: advancePayment.singleMethod || "CASH",
          paymentAllocations: advanceAllocations,
          expectedDate: expectedDate || undefined,
          notes: advanceNotes.trim() || undefined,
          createdBy: currentUser?.username || currentUser?.name || "counter-staff",
        }),
      });

      const data = await res.json();
      if (data.success) {
        const saleDoc = data.data?.sale;
        alert(`Advance booking ${saleDoc?.saleNumber || ""} registered with ${advanceItems.length} item(s) successfully!`);
        setAdvanceItems([]);
        setAdvancePayment(createInitialPaymentState("CASH", 0));
        setExpectedDate("");
        setAdvanceNotes("");
        if (data.data?.receiptData) {
          setCompletedReceiptData(data.data.receiptData);
          setShowReceiptModal(true);
        }
        broadcastOrderSync();
      } else {
        alert(data.error || "Failed to register advance booking.");
      }
    } catch (err: any) {
      alert(err.message || "Error registering advance booking.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleTradeInSubmit = async () => {
    if (!tradeInProductId) {
      alert("Please select a Trade-In product.");
      return;
    }
    if (!tradeInValue || tradeInValue <= 0) {
      alert("Agreed Trade-In value must be greater than 0.");
      return;
    }

    try {
      setSubmitting(true);
      const idempotencyKey = `TRD-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

      const replacementItem = products.find((p) => p._id === replacementProductId);

      const targetTradeInLoc =
        selectedLocation && selectedLocation !== "ALL"
          ? selectedLocation
          : getDefaultOperatingLocationId(locations);

      const res = await fetch("/api/sales/returns", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-idempotency-key": idempotencyKey,
        },
        body: JSON.stringify({
          action: "DIRECT_TRADE_IN",
          locationId: targetTradeInLoc,
          customerName: customerName || "Walk-in Customer",
          customerPhone: customerPhone || undefined,
          tradeInItem: {
            productId: tradeInProductId,
            condition: tradeInCondition,
            quantity: 1,
            serialNumber: tradeInSerial || undefined,
            agreedTradeInValue: tradeInValue,
          },
          replacementItems: replacementItem
            ? [
                {
                  productId: replacementItem._id,
                  quantity: 1,
                  unitPrice: replacementItem.sellingPrice,
                  condition: replacementItem.condition || "New",
                },
              ]
            : [],
          paymentMethod: returnPaymentMethod,
          processedBy: currentUser?.username || currentUser?.name || "system",
        }),
      });

      const data = await res.json();
      if (data.success) {
        if (data.data?.receiptData) {
          setCompletedReceiptData(data.data.receiptData);
          setShowReceiptModal(true);
        }
        refreshProducts();
        alert(`Direct Trade-In ${data.data?.tradeInNumber || ""} completed successfully!`);
      } else {
        alert(data.error || "Failed to process Trade-In.");
      }
    } catch (err: any) {
      alert(err.message || "Error processing Trade-In.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSearchInvoice = async () => {
    if (!searchInvoiceNumber.trim()) return;
    setSearchingInvoice(true);
    setFoundSale(null);
    setReturnError("");

    try {
      const cleanTerm = searchInvoiceNumber.trim();
      const res = await fetch(`/api/sales?search=${encodeURIComponent(cleanTerm)}`);
      const data = await res.json();

      if (data.success && data.data && data.data.length > 0) {
        const cleanUpper = cleanTerm.toUpperCase();
        const hexSuffix = cleanUpper.replace(/^INV-/, "");
        const matched =
          data.data.find(
            (s: any) =>
              s._id === cleanTerm ||
              s._id?.toUpperCase().endsWith(hexSuffix) ||
              s.saleNumber?.toUpperCase() === cleanUpper ||
              s.invoiceNumber?.toUpperCase() === cleanUpper ||
              `INV-${s._id.slice(-6).toUpperCase()}` === cleanUpper ||
              s.items?.some((it: any) =>
                it.serialNumbers?.some((sn: string) => sn.toUpperCase() === cleanUpper)
              )
          ) || data.data[0];

        setFoundSale(matched);

        const initSelected: Record<string, any> = {};
        (matched.items || []).forEach((item: any, idx: number) => {
          initSelected[idx] = {
            selected: true,
            productId: item.product?._id || item.product,
            productTitle: item.productName || item.title || "Product Item",
            qty: item.quantity || 1,
            maxQty: item.quantity || 1,
            unitPrice: item.unitPrice || 0,
            condition: item.condition || "Used",
            serialNumber: item.serialNumber || (item.serialNumbers && item.serialNumbers[0]) || "",
          };
        });
        setReturnSelectedItems(initSelected);
      } else {
        setReturnError(`No completed sale invoice found matching "${searchInvoiceNumber}".`);
      }
    } catch {
      setReturnError("Failed to search invoice.");
    } finally {
      setSearchingInvoice(false);
    }
  };

  const handleAddReplacementItem = () => {
    if (!newReplacementProdId) return;
    const selectedProd = products.find((p) => p._id === newReplacementProdId);
    if (!selectedProd) return;

    const newItem = {
      productId: selectedProd._id,
      productName: selectedProd.name,
      condition: selectedProd.condition || "New",
      quantity: newReplacementQty,
      unitPrice: newReplacementPrice || selectedProd.sellingPrice || 0,
      serialNumbers: newReplacementSerial.trim() ? [newReplacementSerial.trim()] : [],
    };

    setReturnReplacementItems([...returnReplacementItems, newItem]);
    setNewReplacementProdId("");
    setNewReplacementSerial("");
    setNewReplacementQty(1);
    setNewReplacementPrice(0);
  };

  const handleRemoveReplacementItem = (index: number) => {
    setReturnReplacementItems(returnReplacementItems.filter((_, idx) => idx !== index));
  };

  const handleProcessInvoiceReturn = async () => {
    if (!foundSale) return;

    const returnedItems = Object.values(returnSelectedItems)
      .filter((it: any) => it.selected && it.qty > 0)
      .map((it: any) => ({
        productId: it.productId,
        quantity: it.qty,
        unitPrice: it.unitPrice,
        condition: it.condition,
        serialNumbers: it.serialNumber ? [it.serialNumber] : [],
      }));

    if (returnedItems.length === 0) {
      setReturnError("Please select at least 1 item to return.");
      return;
    }

    setSubmittingReturn(true);
    setReturnError("");

    try {
      const payload = {
        action: "INVOICE_RETURN",
        originalSaleId: foundSale._id,
        returnedItems,
        replacementItems: returnReplacementItems.map((it) => ({
          productId: it.productId,
          quantity: it.quantity,
          unitPrice: it.unitPrice,
          condition: it.condition,
          serialNumbers: it.serialNumbers,
        })),
        paymentMethod: returnPaymentMethod,
        processedBy: currentUser?.username || currentUser?.name || "system",
        notes: returnNotes || `Return/Exchange against Invoice ${foundSale.saleNumber}`,
      };

      const res = await fetch("/api/sales/returns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (data.success) {
        setReturnSuccessMsg("Return & Exchange processed successfully!");

        const returnedTotal = returnedItems.reduce((acc, it) => acc + it.unitPrice * it.quantity, 0);

        setCompletedReceiptData({
          invoiceNumber: data.data?.exchangeNumber || `RET-${foundSale.saleNumber || foundSale._id.slice(-6)}`,
          date: new Date(),
          locationName: locations.find((l) => l._id === selectedLocation)?.name || "Main Shop",
          cashierName: currentUser?.username || currentUser?.name || "Counter Staff",
          salesmanName: foundSale.salesmanName || "Direct Counter",
          customerName: foundSale.customerName || "Walk-in Customer",
          customerPhone: foundSale.customerPhone || "N/A",
          items: returnedItems.map((it: any) => ({
            productName: `[RETURN] ${it.productTitle || "Product Item"}`,
            condition: it.condition,
            quantity: it.quantity,
            unitPrice: it.unitPrice,
            lineTotal: it.unitPrice * it.quantity,
            serialNumbers: it.serialNumbers,
          })),
          subtotal: returnedTotal,
          discountAmount: 0,
          deliveryCharges: 0,
          totalAmount: returnedTotal,
          paidAmount: returnedTotal,
          changeDue: 0,
          payments: [{ method: returnPaymentMethod, amount: returnedTotal }],
        });

        setShowReceiptModal(true);
        setFoundSale(null);
        setSearchInvoiceNumber("");
        setReturnSelectedItems({});
        setReturnReplacementItems([]);
        setReturnNotes("");
        refreshProducts();
        setTimeout(() => setReturnSuccessMsg(""), 4000);
      } else {
        setReturnError(data.error || "Failed to process return.");
      }
    } catch {
      setReturnError("Failed to process return.");
    } finally {
      setSubmittingReturn(false);
    }
  };

  const handleCompleteRentalBooking = async () => {
    if (cartItems.length === 0) {
      alert("Cart is empty.");
      return;
    }
    if (!customerName.trim() || !customerPhone.trim()) {
      alert("Please enter both Customer Name and Phone Number to complete the rental booking.");
      return;
    }
    const rentalLocId =
      selectedLocation && selectedLocation !== "ALL"
        ? selectedLocation
        : cartItems.find((it) => it.fulfillmentLocationId)?.fulfillmentLocationId ||
          getDefaultOperatingLocationId(locations);
    if (!rentalLocId) {
      alert("Please select a valid Store Location.");
      return;
    }

    const rentalTotalDeposit = cartItems.reduce(
      (acc, it) =>
        acc +
        (it.depositPaid !== undefined
          ? Number(it.depositPaid)
          : it.product.originalPrice || it.unitPrice || 0) *
          it.quantity,
      0
    );
    const rentalAllocations = buildPaymentAllocations(rentalPayment, rentalTotalDeposit);
    const totalRentalAllocated = rentalAllocations.reduce((acc, p) => acc + p.amount, 0);
    if (rentalTotalDeposit > 0 && totalRentalAllocated < rentalTotalDeposit - 0.5) {
      alert(
        `Split deposit total (Rs. ${totalRentalAllocated.toLocaleString()}) is less than required security deposit (Rs. ${rentalTotalDeposit.toLocaleString()}).`
      );
      return;
    }

    const targetSalesmanId =
      selectedSalesman && selectedSalesman !== "ALL" && selectedSalesman !== "DIRECT"
        ? selectedSalesman
        : undefined;

    try {
      setSubmitting(true);
      const res = await fetch("/api/sales/rentals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          locationId: rentalLocId,
          salesmanId: targetSalesmanId,
          customerName: customerName || "Walk-in Rental Customer",
          customerPhone: customerPhone || undefined,
          paymentAllocations: rentalAllocations,
          items: cartItems.map((it) => ({
            productId: it.product._id,
            depositPaid: it.depositPaid !== undefined ? Number(it.depositPaid) : (it.product.originalPrice || it.unitPrice || 0),
            perDayRate: it.perDayRate !== undefined ? Number(it.perDayRate) : 200,
            serialNumber: (it.serialNumbers && it.serialNumbers[0]) ? it.serialNumbers[0] : undefined,
            condition: it.product.condition || "Used",
          })),
          processedBy: currentUser?.username || currentUser?.name || "system",
        }),
      });

      const data = await res.json();
      if (data.success && data.data) {
        const booking = data.data;
        const selectedSalesmanObj = targetSalesmanId ? salesmen.find((s) => s._id === targetSalesmanId) : undefined;

        setCompletedReceiptData({
          invoiceNumber: booking.bookingNumber,
          date: new Date(),
          locationName: locations.find((l) => l._id === rentalLocId)?.name || "Warehouse",
          cashierName: currentUser?.username || currentUser?.name || "Counter Staff",
          salesmanName: selectedSalesmanObj ? selectedSalesmanObj.name : "Direct Counter",
          customerName: customerName || "Walk-in Rental Customer",
          customerPhone: customerPhone || "N/A",
          items: booking.items.map((it: any) => ({
            productName: `[RENTAL DEPOSIT BOOKING] ${it.productName} (Rate: Rs. ${it.perDayRate}/day)`,
            condition: it.condition || "Used",
            quantity: 1,
            unitPrice: it.depositPaid,
            lineTotal: it.depositPaid,
            serialNumbers: it.serialNumber ? [it.serialNumber] : [],
          })),
          subtotal: booking.totalDepositHeld,
          discountAmount: 0,
          deliveryCharges: 0,
          totalAmount: booking.totalDepositHeld,
          paidAmount: booking.totalDepositHeld,
          changeDue: 0,
          payments:
            rentalAllocations.length > 0
              ? rentalAllocations
              : [{ method: "RENTAL_SECURITY_DEPOSIT", amount: booking.totalDepositHeld }],
        });

        setShowReceiptModal(true);
        setCartItems([]);
        setRentalPayment(createInitialPaymentState("CASH", 0));
        refreshProducts();
      } else {
        alert(data.error || "Failed to process rental booking.");
      }
    } catch {
      alert("Error processing rental booking.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSearchRentalBooking = async (queryText?: string) => {
    const q = queryText || rentalSearchQuery;
    if (!q) return;
    try {
      setSearchingRental(true);
      const res = await fetch(`/api/sales/rentals?query=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (data.success && Array.isArray(data.data) && data.data.length > 0) {
        setSelectedRentalBooking(data.data[0]);
        const activeItemIds = data.data[0].items
          .filter((it: any) => it.status === "ON_RENT")
          .map((it: any) => it._id);
        setSelectedRentalReturnItems(activeItemIds);
      } else {
        alert("No active rental booking found matching barcode/phone.");
        setSelectedRentalBooking(null);
      }
    } catch {
      alert("Error searching rental booking.");
    } finally {
      setSearchingRental(false);
    }
  };

  const handleProcessPartialRentalReturn = async () => {
    if (!selectedRentalBooking || selectedRentalReturnItems.length === 0) {
      alert("Please select at least one rented item to return.");
      return;
    }
    try {
      setSubmittingReturn(true);
      const res = await fetch(`/api/sales/rentals/${selectedRentalBooking._id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "PARTIAL_RETURN",
          returnedItemIds: selectedRentalReturnItems,
          paymentMethod: returnPaymentMethod,
          processedBy: currentUser?.username || currentUser?.name || "system",
        }),
      });
      const data = await res.json();
      if (data.success && data.data) {
        const { booking, totalAccruedRentRealized, totalNetRefundToCustomer, returnedItemsSummary } = data.data;
        setReturnSuccessMsg(`Rental Return Processed! Realized Rent: Rs. ${totalAccruedRentRealized}, Net Refund to Customer: Rs. ${totalNetRefundToCustomer}`);
        
        setCompletedReceiptData({
          invoiceNumber: booking.bookingNumber,
          date: new Date(),
          locationName: booking.locationName,
          cashierName: currentUser?.username || currentUser?.name || "Counter Staff",
          salesmanName: booking.salesmanName || "Direct Counter",
          customerName: booking.customerName || "Rental Customer",
          customerPhone: booking.customerPhone || "N/A",
          items: returnedItemsSummary.map((r: any) => ({
            productName: `[RENTAL RETURNED] ${r.productName} (${r.daysRented} days @ Rs. ${r.rentFee / (r.daysRented || 1)}/day)`,
            condition: "Used",
            quantity: 1,
            unitPrice: r.rentFee,
            lineTotal: r.rentFee,
          })),
          subtotal: totalAccruedRentRealized,
          discountAmount: 0,
          deliveryCharges: 0,
          totalAmount: totalAccruedRentRealized,
          paidAmount: totalAccruedRentRealized,
          changeDue: totalNetRefundToCustomer > 0 ? totalNetRefundToCustomer : 0,
          payments: [{ method: totalNetRefundToCustomer > 0 ? `REFUND_${returnPaymentMethod}` : returnPaymentMethod, amount: Math.abs(totalNetRefundToCustomer) }],
        });

        setShowReceiptModal(true);
        setSelectedRentalBooking(null);
        setSelectedRentalReturnItems([]);
        refreshProducts();
      } else {
        alert(data.error || "Failed to process rental return.");
      }
    } catch {
      alert("Error processing rental return.");
    } finally {
      setSubmittingReturn(false);
    }
  };

  const handleAddTopUpDeposit = async () => {
    if (!selectedRentalBooking || topUpAmountInput <= 0) {
      alert("Please enter a valid top-up deposit amount.");
      return;
    }
    try {
      const res = await fetch(`/api/sales/rentals/${selectedRentalBooking._id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ADD_TOP_UP",
          topUpAmount: topUpAmountInput,
          paymentMethod: returnPaymentMethod,
          processedBy: currentUser?.username || currentUser?.name || "system",
        }),
      });
      const data = await res.json();
      if (data.success && data.data) {
        alert(`Rs. ${topUpAmountInput} Top-Up Deposit added (${returnPaymentMethod}) successfully!`);
        setSelectedRentalBooking(data.data);
        setTopUpModalOpen(false);
        setTopUpAmountInput(0);
      } else {
        alert(data.error || "Failed to add top-up deposit.");
      }
    } catch {
      alert("Error adding top-up deposit.");
    }
  };

  const handleProcessRentalSwap = async () => {
    // Collect all returned items (from rentalReturnItems table + any active input if filled)
    const activeCurrentItem: RentalReturnItemEntry | null =
      rentalReturnProdId && rentalSecurityDeposit > 0
        ? {
            productId: rentalReturnProdId,
            productName: products.find((p) => p._id === rentalReturnProdId)?.name || "Returned CD Game",
            condition: rentalReturnCondition,
            serialNumber: rentalReturnSerial.trim() || undefined,
            securityDeposit: Number(rentalSecurityDeposit || 0),
            feeDeducted: Number(rentalFeeDeducted || 0),
            netCredit: Math.max(0, Number(rentalSecurityDeposit || 0) - Number(rentalFeeDeducted || 0)),
          }
        : null;

    const allReturnItems: RentalReturnItemEntry[] = [
      ...rentalReturnItems,
      ...(activeCurrentItem ? [activeCurrentItem] : []),
    ];

    if (allReturnItems.length === 0) {
      alert("Please select at least one returned rental product with a valid security deposit.");
      return;
    }

    const totalSecDeposit = allReturnItems.reduce((acc, it) => acc + (it.securityDeposit || 0), 0);
    const totalFeeCut = allReturnItems.reduce((acc, it) => acc + (it.feeDeducted || 0), 0);
    const totalNetCredit = Math.max(0, totalSecDeposit - totalFeeCut) + Number(rentalTopUpCash || 0);

    const repTotal = returnReplacementItems.reduce((acc, it) => acc + (it.unitPrice || 0) * (it.quantity || 1), 0);
    const netDiff = repTotal - totalNetCredit;
    const netCashPayable = netDiff > 0 ? netDiff : 0;
    const netCashRefund = netDiff < 0 ? Math.abs(netDiff) : 0;

    setSubmittingReturn(true);
    setReturnError("");

    try {
      const validLoc = locations.find((l) => l._id && l._id !== "ALL");
      const targetLocationId = (selectedLocation && selectedLocation !== "ALL")
        ? selectedLocation
        : (currentUser?.locationId && currentUser.locationId !== "ALL" ? currentUser.locationId : (validLoc?._id || ""));

      const payload = {
        action: "RENTAL_SWAP",
        locationId: targetLocationId,
        salesman: (selectedSalesman && selectedSalesman !== "ALL" && selectedSalesman !== "DIRECT") ? selectedSalesman : undefined,
        bookingId: selectedRentalBooking?._id || undefined,
        customerId: selectedRentalBooking?.customer || undefined,
        customerName: customerName || "Rental Customer",
        customerPhone: customerPhone || undefined,
        securityDepositPaid: totalSecDeposit,
        rentalFeeDeducted: totalFeeCut,
        additionalTopUpCash: Number(rentalTopUpCash || 0),
        paymentMethod: returnPaymentMethod,
        returnedItems: allReturnItems.map((it) => ({
          productId: it.productId,
          quantity: 1,
          condition: it.condition,
          serialNumber: it.serialNumber || undefined,
          agreedReturnValuation: it.netCredit,
        })),
        returnedItem: allReturnItems.length === 1 ? {
          productId: allReturnItems[0].productId,
          quantity: 1,
          condition: allReturnItems[0].condition,
          serialNumber: allReturnItems[0].serialNumber || undefined,
          agreedReturnValuation: allReturnItems[0].netCredit,
        } : undefined,
        replacementItems: returnReplacementItems.map((it) => ({
          productId: it.productId,
          quantity: it.quantity,
          unitPrice: it.unitPrice,
          condition: it.condition,
          serialNumbers: it.serialNumbers,
        })),
        processedBy: currentUser?.username || currentUser?.name || "system",
        notes: returnNotes || `Rental Return & Swap (${allReturnItems.length} returned CD(s), Deposit: Rs. ${totalSecDeposit}, Rent Fee: Rs. ${totalFeeCut}, Top-up: Rs. ${rentalTopUpCash})`,
      };

      const res = await fetch("/api/sales/returns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (data.success) {
        setReturnSuccessMsg("Rental Return & Settlement processed successfully!");

        const matchedSalesmanName = salesmen.find((s) => s._id === selectedSalesman)?.name || "Direct Counter";

        setCompletedReceiptData({
          invoiceNumber: data.data?.returnTxNumber || "RNT-1001",
          date: new Date(),
          locationName: locations.find((l) => l._id === targetLocationId)?.name || "Main Shop",
          cashierName: currentUser?.username || currentUser?.name || "Counter Staff",
          salesmanName: matchedSalesmanName,
          customerName: customerName || "Rental Customer",
          customerPhone: customerPhone || "N/A",
          items: [
            ...allReturnItems.map((it) => ({
              productName: `[RENTAL CD RETURNED] ${it.productName} (${it.condition}) (Deposit: Rs. ${it.securityDeposit.toLocaleString()} - Rent: Rs. ${it.feeDeducted.toLocaleString()})`,
              condition: it.condition,
              quantity: 1,
              unitPrice: it.netCredit,
              lineTotal: it.netCredit,
              serialNumbers: it.serialNumber ? [it.serialNumber] : undefined,
            })),
            ...(rentalTopUpCash > 0 ? [{
              productName: `[ADDITIONAL CASH TOP-UP]`,
              condition: "Cash",
              quantity: 1,
              unitPrice: Number(rentalTopUpCash),
              lineTotal: Number(rentalTopUpCash),
            }] : []),
            ...returnReplacementItems.map((it: any) => ({
              productName: `[ISSUED REPLACEMENT] ${it.productName}`,
              condition: it.condition,
              quantity: it.quantity,
              unitPrice: it.unitPrice,
              lineTotal: it.unitPrice * it.quantity,
              serialNumbers: it.serialNumbers,
            })),
          ],
          subtotal: repTotal,
          discountAmount: 0,
          deliveryCharges: 0,
          totalAmount: netCashPayable,
          paidAmount: netCashPayable,
          changeDue: netCashRefund,
          payments: [{
            method: netDiff !== 0 ? returnPaymentMethod : "RENTAL_CREDIT_SETTLEMENT",
            amount: Math.abs(netDiff),
          }],
        });

        setShowReceiptModal(true);
        setRentalReturnProdId("");
        setRentalReturnSerial("");
        setRentalSecurityDeposit(0);
        setRentalFeeDeducted(0);
        setRentalTopUpCash(0);
        setRentalReturnItems([]);
        setReturnReplacementItems([]);
        setReturnNotes("");
        refreshProducts();
        setTimeout(() => setReturnSuccessMsg(""), 4000);
      } else {
        setReturnError(data.error || "Failed to process rental settlement.");
      }
    } catch {
      setReturnError("Failed to process rental settlement.");
    } finally {
      setSubmittingReturn(false);
    }
  };

  const rentalCartDepositTotal = cartItems.reduce(
    (acc, it) =>
      acc +
      (it.depositPaid !== undefined
        ? Number(it.depositPaid)
        : it.product.originalPrice || it.unitPrice || 0) *
        it.quantity,
    0
  );

  const renderPaymentMethodPicker = (label: string) => {
    const methods: Array<{
      value: "CASH" | "BANK_TRANSFER" | "CARD";
      label: string;
    }> = [
      { value: "CASH", label: "Cash (Galla)" },
      { value: "BANK_TRANSFER", label: "Bank / Online" },
      { value: "CARD", label: "Card" },
    ];
    return (
      <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            {label}
          </span>
          <span className="text-[10px] text-slate-500">Syncs Cash / Online Diary</span>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {methods.map((m) => (
            <button
              key={m.value}
              type="button"
              onClick={() => setReturnPaymentMethod(m.value)}
              className={`px-2.5 py-2 rounded-lg text-xs font-bold border transition ${
                returnPaymentMethod === m.value
                  ? "bg-indigo-600 border-indigo-500 text-white shadow-sm shadow-indigo-600/30"
                  : "bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-4 md:p-6">
      <div className="max-w-7xl mx-auto space-y-6">
        
        {/* Workspace Top Header & Mode Selectors */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-900 border border-slate-800 p-4 rounded-2xl shadow-xl">
          <div>
            <h1 className="text-xl font-bold text-slate-100 flex items-center gap-2">
              <ShoppingCart className="w-6 h-6 text-indigo-400" />
              Sales Workspace
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Context-driven smart forms for sales, billing queues, online orders, advance deposits & trade-ins.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 bg-slate-950 p-1.5 rounded-xl border border-slate-800">
            <button
              onClick={() => handleModeChange("POS")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                mode === "POS"
                  ? "bg-indigo-600 text-white shadow-md shadow-indigo-600/30"
                  : "text-slate-400 hover:text-slate-200 hover:bg-slate-900"
              }`}
            >
              <ShoppingCart className="w-3.5 h-3.5" />
              <span>New Sale (POS)</span>
            </button>

            <button
              onClick={() => handleModeChange("QUEUE")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                mode === "QUEUE"
                  ? "bg-amber-600 text-white shadow-md shadow-amber-600/30"
                  : "text-slate-400 hover:text-slate-200 hover:bg-slate-900"
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>Pending Queue</span>
            </button>

            <button
              onClick={() => handleModeChange("ONLINE")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                mode === "ONLINE"
                  ? "bg-cyan-600 text-white shadow-md shadow-cyan-600/30"
                  : "text-slate-400 hover:text-slate-200 hover:bg-slate-900"
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              <span>Online Orders</span>
            </button>

            <button
              onClick={() => handleModeChange("ADVANCE")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                mode === "ADVANCE"
                  ? "bg-purple-600 text-white shadow-md shadow-purple-600/30"
                  : "text-slate-400 hover:text-slate-200 hover:bg-slate-900"
              }`}
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>Advance Bookings</span>
            </button>

            <button
              onClick={() => handleModeChange("RETURNS")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                mode === "RETURNS"
                  ? "bg-blue-600 text-white shadow-md shadow-blue-600/30"
                  : "text-slate-400 hover:text-slate-200 hover:bg-slate-900"
              }`}
            >
              <ArrowRightLeft className="w-3.5 h-3.5" />
              <span>Returns & Swaps</span>
            </button>

            <button
              onClick={() => handleModeChange("TRADEIN")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                mode === "TRADEIN"
                  ? "bg-emerald-600 text-white shadow-md shadow-emerald-600/30"
                  : "text-slate-400 hover:text-slate-200 hover:bg-slate-900"
              }`}
            >
              <Handshake className="w-3.5 h-3.5" />
              <span>Direct Trade-In</span>
            </button>
          </div>
        </div>

        {/* Common Attribution & Location Header */}
        <div className="bg-slate-900 border border-slate-800 p-4 rounded-2xl space-y-3">
          {mode === "POS" && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <span className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                <ShoppingBag className="w-3.5 h-3.5 text-indigo-400" /> POS Transaction Type:
              </span>
              <div className="flex items-center gap-1.5 bg-slate-950 p-1 rounded-xl border border-slate-800">
                <button
                  type="button"
                  onClick={() => setPosType("STANDARD")}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
                    posType === "STANDARD"
                      ? "bg-indigo-600 text-white shadow-md"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  🛒 Standard Counter Sale
                </button>
                <button
                  type="button"
                  onClick={() => setPosType("RENTAL")}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
                    posType === "RENTAL"
                      ? "bg-purple-600 text-white shadow-md shadow-purple-600/30"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  🎮 Rental Booking (Security Deposit)
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div>
              <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                Store Location *
              </label>
              <select
                value={selectedLocation}
                onChange={(e) => setSelectedLocation(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
              >
                <option value="ALL">🌐 All Store Locations</option>
                {locations.map((loc) => (
                  <option key={loc._id} value={loc._id}>
                    {loc.name}
                  </option>
                ))}
              </select>
            </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
              Customer Name *
            </label>
            <input
              type="text"
              placeholder="e.g. Imran Khan"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
              Customer Phone *
            </label>
            <input
              type="text"
              placeholder="e.g. 03001234567"
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
              Salesman Attribution
            </label>
            <select
              value={selectedSalesman}
              onChange={(e) => setSelectedSalesman(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">👥 All Staff / All Salesmen</option>
              <option value="DIRECT">Direct Counter / Self</option>
              {salesmen.map((s) => (
                <option key={s._id} value={s._id}>
                  {s.name} (@{s.username})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Dynamic Contextual Form Area */}
        {mode === "POS" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 bg-slate-900 border border-slate-800 p-4 rounded-2xl space-y-4">
              <div className="space-y-1.5">
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      placeholder="Search products by name, model, condition, SKU, or scan barcode..."
                      value={productSearch}
                      onChange={(e) => setProductSearch(e.target.value)}
                      onKeyDown={async (e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          const q = productSearch.trim();
                          if (!q) return;
                          const matched = await handleResolveBarcode(q, "POS", {
                            suppressNotFoundAlert: true,
                          });
                          if (matched) {
                            setProductSearch("");
                            setPosSearchNotice("");
                          } else {
                            setPosSearching(true);
                            const found = await refreshProducts(q);
                            setPosSearching(false);
                            if (found.length === 0) {
                              setPosSearchNotice(`No exact barcode or product found for "${q}".`);
                            } else {
                              setPosSearchNotice("");
                            }
                          }
                        }
                      }}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-9 pr-16 py-2 text-xs text-slate-200 focus:outline-none focus:border-indigo-500 font-mono"
                    />
                    {posSearching && (
                      <span className="absolute right-8 top-2.5 text-[10px] text-indigo-400 font-semibold">
                        Searching...
                      </span>
                    )}
                    {productSearch && (
                      <button
                        type="button"
                        onClick={() => {
                          setProductSearch("");
                          setPosSearchNotice("");
                        }}
                        className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-200 p-0.5"
                        title="Clear search"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveScanTarget("POS");
                      setShowCameraModal(true);
                    }}
                    className="flex items-center gap-1.5 px-3 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold transition shrink-0"
                    title="Scan product via Phone or Webcam Camera"
                  >
                    <Camera className="w-4 h-4 shrink-0" />
                    <span className="hidden sm:inline">Mobile Scan</span>
                  </button>
                </div>
                {posSearchNotice && (
                  <p className="text-[11px] text-amber-400 px-1">{posSearchNotice}</p>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-[460px] overflow-y-auto pr-1">
                {filteredPosProducts.length === 0 ? (
                  <div className="col-span-full py-10 text-center text-xs text-slate-400 space-y-2">
                    {posSearching || (loadingMaster && !productSearch.trim()) ? (
                      <p className="text-indigo-400 font-semibold">Loading catalog...</p>
                    ) : catalogLoadError && products.length === 0 ? (
                      <div className="space-y-2">
                        <p className="text-rose-400">{catalogLoadError}</p>
                        <button
                          type="button"
                          onClick={loadProductsCatalog}
                          className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold transition"
                        >
                          Retry Loading Catalog
                        </button>
                      </div>
                    ) : (
                      <p className="text-slate-500">
                        {productSearch.trim()
                          ? `No products match "${productSearch.trim()}".`
                          : "No products available in catalog."}
                      </p>
                    )}
                  </div>
                ) : (
                  filteredPosProducts.map((product) => (
                    <div
                      key={product._id}
                      onClick={() => addToCart(product)}
                      className="bg-slate-950 border border-slate-800 hover:border-indigo-500 p-3 rounded-xl cursor-pointer transition flex flex-col justify-between"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-1 flex-wrap">
                          <span className="text-[10px] font-semibold text-indigo-400 bg-indigo-950/60 px-1.5 py-0.5 rounded border border-indigo-800/40">
                            {product.sku}
                          </span>
                          <span className="text-[10px] font-medium text-slate-400 bg-slate-900 px-1.5 py-0.5 rounded border border-slate-800">
                            {product.condition || "New"}
                          </span>
                        </div>
                        <h4 className="text-xs font-bold text-slate-100 mt-1.5 line-clamp-2">
                          {product.name}
                        </h4>
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-1">
                        <div>
                          <span className="text-xs font-extrabold text-emerald-400 block">
                            Rs. {product.sellingPrice?.toLocaleString()}
                          </span>
                          <span
                            className={`text-[10px] font-semibold ${
                              (product.totalStock || 0) > 0
                                ? "text-slate-400"
                                : "text-rose-400"
                            }`}
                          >
                            Stock: {product.totalStock || 0}
                          </span>
                        </div>
                        <Plus className="w-4 h-4 text-slate-400 shrink-0" />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="lg:col-span-5 bg-slate-900 border border-slate-800 p-4 rounded-2xl flex flex-col justify-between space-y-4">
              <div>
                <h3 className="text-sm font-bold text-slate-200 mb-3 flex items-center gap-2">
                  <ShoppingCart className="w-4 h-4 text-indigo-400" />
                  POS Cart Items ({cartItems.length})
                </h3>

                <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
                  {cartItems.map((item, idx) => (
                    <div
                      key={idx}
                      className="bg-slate-950 border border-slate-800 hover:border-slate-700 p-2.5 rounded-xl text-xs space-y-2 transition-colors"
                    >
                      {/* Top Row: Name on left, Total price + Trash on right */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="font-semibold text-slate-200 truncate flex-1 min-w-0" title={item.product.name}>
                          {item.product.name}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-bold text-purple-400 font-mono text-xs">
                            Rs. {posType === "RENTAL"
                              ? ((item.depositPaid !== undefined ? item.depositPaid : (item.product.originalPrice || item.unitPrice || 0)) * item.quantity).toLocaleString()
                              : (item.unitPrice * item.quantity).toLocaleString()}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeFromCart(idx)}
                            className="text-slate-500 hover:text-rose-400 p-0.5 transition-colors"
                            title="Remove item"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Bottom Row: Editable Price / Rental details + Branch Picker + Quantity Stepper */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
                        <div className="flex items-center gap-2 flex-wrap">
                          {posType === "RENTAL" ? (
                            <div className="flex items-center gap-2 text-[11px] text-slate-400">
                              <div className="flex items-center gap-1">
                                <span className="text-[10px] text-slate-500 uppercase font-semibold">Deposit:</span>
                                <input
                                  type="number"
                                  value={item.depositPaid !== undefined ? item.depositPaid : (item.product.originalPrice || item.unitPrice || 0)}
                                  onChange={(e) => {
                                    const val = Number(e.target.value);
                                    setCartItems(
                                      cartItems.map((it, i) =>
                                        i === idx ? { ...it, depositPaid: val } : it
                                      )
                                    );
                                  }}
                                  className="w-16 bg-slate-900 border border-slate-700 text-purple-400 font-mono rounded px-1.5 py-0.5 text-xs text-right focus:outline-none focus:border-purple-500"
                                />
                              </div>
                              <div className="flex items-center gap-1">
                                <span className="text-[10px] text-slate-500 uppercase font-semibold">Rate/d:</span>
                                <input
                                  type="number"
                                  value={item.perDayRate !== undefined ? item.perDayRate : 200}
                                  onChange={(e) => {
                                    const val = Number(e.target.value);
                                    setCartItems(
                                      cartItems.map((it, i) =>
                                        i === idx ? { ...it, perDayRate: val } : it
                                      )
                                    );
                                  }}
                                  className="w-14 bg-slate-900 border border-slate-700 text-cyan-400 font-mono rounded px-1.5 py-0.5 text-xs text-right focus:outline-none focus:border-cyan-500"
                                />
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1 text-[11px] text-slate-400">
                              <span className="text-[10px] text-slate-500 uppercase font-semibold">Price:</span>
                              <input
                                type="number"
                                value={item.unitPrice}
                                onChange={(e) => {
                                  const newPrice = Number(e.target.value);
                                  setCartItems(
                                    cartItems.map((it, i) =>
                                      i === idx ? { ...it, unitPrice: Math.max(0, newPrice) } : it
                                    )
                                  );
                                }}
                                className="w-20 bg-slate-900 border border-slate-700 text-emerald-400 font-mono rounded px-1.5 py-0.5 text-xs text-right focus:outline-none focus:border-emerald-500"
                                title="Editable Unit Price"
                              />
                            </div>
                          )}

                          {/* Branch Selection */}
                          <div className="flex items-center gap-1 text-[11px]">
                            <span className="text-[10px] text-slate-500 uppercase font-semibold">Branch:</span>
                            <select
                              value={item.fulfillmentLocationId || ""}
                              onChange={(e) => {
                                const chosenId = e.target.value;
                                const chosenLoc = locations.find((l) => l._id === chosenId);
                                setCartItems(
                                  cartItems.map((it, i) =>
                                    i === idx
                                      ? {
                                          ...it,
                                          fulfillmentLocationId: chosenId,
                                          fulfillmentLocationName: chosenLoc ? chosenLoc.name : "",
                                        }
                                      : it
                                  )
                                );
                              }}
                              className={`bg-slate-900 text-xs rounded px-2 py-0.5 border focus:outline-none transition-colors ${
                                !item.fulfillmentLocationId
                                  ? "border-amber-500/70 text-amber-300 hover:border-amber-500"
                                  : "border-slate-700 text-slate-200 hover:border-slate-600"
                              }`}
                            >
                              <option value="" className="text-slate-400 bg-slate-900">
                                Select branch...
                              </option>
                              {locations.map((loc) => {
                                const stockQty = (item.product?.stockBreakdown || [])
                                  .filter((sb: any) => String(sb.locationId) === String(loc._id))
                                  .reduce((sum: number, sb: any) => sum + Number(sb.quantity || 0), 0);
                                return (
                                  <option
                                    key={loc._id}
                                    value={loc._id}
                                    className="text-slate-200 bg-slate-900"
                                  >
                                    {loc.name} ({stockQty})
                                  </option>
                                );
                              })}
                            </select>
                          </div>
                        </div>

                        {/* Quantity Stepper */}
                        <div className="flex items-center gap-1 shrink-0 ml-auto">
                          <button
                            type="button"
                            onClick={() => {
                              if (item.quantity > 1) {
                                setCartItems(
                                  cartItems.map((it, i) =>
                                    i === idx ? { ...it, quantity: it.quantity - 1 } : it
                                  )
                                );
                              } else {
                                removeFromCart(idx);
                              }
                            }}
                            className="w-5 h-5 rounded bg-slate-900 hover:bg-slate-800 text-slate-300 font-bold flex items-center justify-center border border-slate-700 text-xs transition-colors"
                          >
                            -
                          </button>
                          <span className="font-bold text-slate-200 w-5 text-center font-mono">{item.quantity}</span>
                          <button
                            type="button"
                            onClick={() => {
                              setCartItems(
                                cartItems.map((it, i) =>
                                  i === idx ? { ...it, quantity: it.quantity + 1 } : it
                                )
                              );
                            }}
                            className="w-5 h-5 rounded bg-slate-900 hover:bg-slate-800 text-slate-300 font-bold flex items-center justify-center border border-slate-700 text-xs transition-colors"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-slate-950 border border-slate-800 p-3.5 rounded-xl space-y-3 text-xs">
                {posType === "RENTAL" ? (
                  <div className="space-y-3">
                    <div className="flex justify-between font-bold text-purple-400">
                      <span>Total Rental Security Deposit Held</span>
                      <span>
                        Rs. {rentalCartDepositTotal.toLocaleString()}
                      </span>
                    </div>
                    <div className="pt-2 border-t border-slate-800">
                      <PaymentAllocationInput
                        value={rentalPayment}
                        onChange={setRentalPayment}
                        targetAmount={rentalCartDepositTotal}
                        includeExchangeCredit={false}
                        label="Deposit Payment Mode:"
                        accent="purple"
                      />
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex justify-between text-slate-400">
                      <span>Subtotal</span>
                      <span>Rs. {cartSubtotal.toLocaleString()}</span>
                    </div>
                    <div className="flex justify-between text-slate-400 items-center">
                      <span>Header Discount</span>
                      <input
                        type="number"
                        value={discountAmount || ""}
                        onChange={(e) => setDiscountAmount(Number(e.target.value))}
                        className="w-20 bg-slate-900 border border-slate-800 rounded px-2 py-1 text-right text-xs text-slate-200"
                      />
                    </div>

                    <div className="pt-2 border-t border-slate-800 space-y-2">
                      <PaymentAllocationInput
                        value={posPayment}
                        onChange={setPosPayment}
                        targetAmount={cartTotal}
                        includeExchangeCredit={true}
                        label="Payment Type:"
                        accent="indigo"
                      />

                      <div className="flex justify-between font-bold text-emerald-400 text-sm border-t border-slate-800 pt-2">
                        <span>Total Amount</span>
                        <span>Rs. {cartTotal.toLocaleString()}</span>
                      </div>
                    </div>
                  </>
                )}

                <button
                  type="button"
                  onClick={posType === "RENTAL" ? handleCompleteRentalBooking : handleCompletePOS}
                  disabled={submitting || cartItems.length === 0}
                  className={`w-full text-white py-3 rounded-xl font-bold transition shadow-lg uppercase text-xs tracking-wider flex items-center justify-center gap-2 pt-3 ${
                    posType === "RENTAL"
                      ? "bg-purple-600 hover:bg-purple-500 shadow-purple-600/30"
                      : "bg-indigo-600 hover:bg-indigo-500 shadow-indigo-600/30"
                  }`}
                >
                  {submitting
                    ? "Processing..."
                    : posType === "RENTAL"
                    ? "🖨️ Complete Booking & Print Deposit Slip"
                    : "Complete & Print Invoice"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Mode: QUEUE */}
        {mode === "QUEUE" && (
          <div className="bg-slate-900 border border-slate-800 p-4 rounded-2xl space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <h3 className="text-sm font-bold text-slate-200 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-amber-400" />
                  Warehouse Pending Billing Queue
                </h3>
                <span className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[10px] font-semibold">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  Live Instant Sync
                </span>
                {(selectedLocation !== "ALL" || selectedSalesman !== "ALL") && (
                  <button
                    onClick={() => {
                      setSelectedLocation("ALL");
                      setSelectedSalesman("ALL");
                    }}
                    className="bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-amber-300 text-[11px] px-2.5 py-0.5 rounded-lg flex items-center gap-1.5 transition"
                    title="Filters active. Click to view all orders across all branches and salesman checkouts"
                  >
                    <span>⚠️ Filter Active</span>
                    <span className="underline font-bold">Show All Orders</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-3">
                <div className="flex items-center gap-2 bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-xs">
                  <span className="text-slate-500 font-bold uppercase text-[10px]">Filter Status:</span>
                  <select
                    value={queueStatusFilter}
                    onChange={(e) => setQueueStatusFilter(e.target.value)}
                    className="bg-transparent text-slate-200 font-bold focus:outline-none cursor-pointer"
                  >
                    <option value="PENDING" className="bg-slate-900 text-amber-400">⏳ Pending Queue</option>
                    <option value="COMPLETED" className="bg-slate-900 text-emerald-400">✅ Completed Deals</option>
                    <option value="CANCELLED" className="bg-slate-900 text-rose-400">❌ Cancelled Deals</option>
                    <option value="ALL" className="bg-slate-900 text-indigo-400">🌐 All Orders</option>
                  </select>
                </div>

                <button
                  onClick={() => fetchQueue(false)}
                  className="bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs px-3 py-1.5 rounded-lg font-semibold transition flex items-center gap-1.5"
                >
                  <span>Refresh Queue</span>
                  <span>🔄</span>
                </button>
              </div>
            </div>

            {loadingQueue ? (
              <div className="text-xs text-slate-400 py-6 text-center">Loading pending sales...</div>
            ) : pendingSales.length === 0 ? (
              <div className="text-xs text-slate-500 py-6 text-center">
                No pending billing sales in queue.
              </div>
            ) : (
              <div className="space-y-4">
                {pendingSales.map((sale) => {
                  const isTarget = targetSaleIdParam === sale._id;
                  return (
                  <div
                    key={sale._id}
                    className={`bg-slate-950 border rounded-xl p-4 space-y-3 text-xs transition-all ${
                      isTarget
                        ? "border-amber-500 ring-2 ring-amber-500/40 shadow-lg shadow-amber-500/10"
                        : "border-slate-800"
                    }`}
                  >
                    <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-amber-400 text-sm">{sale.saleNumber}</span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                            sale.status === "COMPLETED"
                              ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                              : "bg-amber-500/10 text-amber-400 border border-amber-500/20"
                          }`}
                        >
                          {sale.status}
                        </span>
                        {sale.saleSource && (
                          <span className="bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 text-[10px] font-bold px-2 py-0.5 rounded">
                            Source: {sale.saleSource}
                          </span>
                        )}
                      </div>

                      <div className="text-[11px] text-slate-400">
                        Date: {new Date(sale.createdAt).toLocaleString()}
                      </div>
                    </div>

                    {/* Customer & Salesman Header */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 bg-slate-900/60 p-2.5 rounded-lg border border-slate-800/50">
                      <div>
                        <span className="text-slate-500 font-medium">Customer: </span>
                        <span className="text-slate-200 font-bold">{sale.customerName || "Walk-in Customer"}</span>
                        {sale.customerPhone && (
                          <span className="text-slate-400 font-mono ml-2">({sale.customerPhone})</span>
                        )}
                      </div>
                      <div>
                        <span className="text-slate-500 font-medium">Salesman: </span>
                        <span className="text-indigo-400 font-bold">{sale.salesmanName || "Direct Counter"}</span>
                      </div>
                    </div>

                    {/* Items List Table */}
                    <div className="overflow-x-auto border border-slate-800/80 rounded-lg">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-900 text-slate-400 text-[11px] font-semibold border-b border-slate-800">
                            <th className="p-2">Product Name</th>
                            <th className="p-2 text-center">Condition</th>
                            <th className="p-2 text-center">Qty</th>
                            <th className="p-2 text-right">Unit Price</th>
                            <th className="p-2 text-right">Total</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/60">
                          {(sale.items || []).map((item: any, idx: number) => (
                            <tr key={idx} className="hover:bg-slate-900/30">
                              <td className="p-2 font-medium text-slate-200">
                                <div>{item.productName || item.title || "Product"}</div>
                                {item.sku && <div className="text-[10px] text-slate-500 font-mono">SKU: {item.sku}</div>}
                                {item.serialNumbers && item.serialNumbers.length > 0 && (
                                  <div className="text-[10px] text-emerald-400 font-mono">
                                    S/N: {item.serialNumbers.join(", ")}
                                  </div>
                                )}
                              </td>
                              <td className="p-2 text-center text-slate-400">{item.condition || "New"}</td>
                              <td className="p-2 text-center font-bold text-slate-200">{item.quantity}</td>
                              <td className="p-2 text-right font-mono text-slate-300">
                                Rs. {(item.unitPrice || 0).toLocaleString()}
                              </td>
                              <td className="p-2 text-right font-mono font-bold text-indigo-400">
                                Rs. {(item.lineTotal || (item.unitPrice * item.quantity)).toLocaleString()}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* Shipping / Notes Info if available */}
                    {sale.notes && (
                      <div className="text-[11px] bg-slate-900/40 p-2 rounded border border-slate-800/40 text-slate-400 italic">
                        📝 {sale.notes}
                      </div>
                    )}

                    {/* Totals & Actions Footer */}
                    {(() => {
                      const cardPaid = sale.totalPaid ?? 0;
                      const cardDue = sale.balanceDue !== undefined && sale.balanceDue > 0
                        ? sale.balanceDue
                        : (sale.status === "COMPLETED" ? 0 : Math.max(0, (sale.totalAmount || 0) - cardPaid));
                      const isAdvance = sale.saleSource === "ADVANCE_BOOKING" || cardPaid > 0;

                      return (
                        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 border-t border-slate-800">
                          <div className="flex flex-wrap items-center gap-4 text-xs font-mono">
                            {sale.deliveryCharges > 0 && (
                              <span className="text-slate-400">
                                Delivery: <strong className="text-slate-200">Rs. {sale.deliveryCharges.toLocaleString()}</strong>
                              </span>
                            )}
                            <span className="text-slate-400">
                              Total: <strong className="text-slate-200">Rs. {sale.totalAmount?.toLocaleString()}</strong>
                            </span>
                            {cardPaid > 0 && (
                              <span className="text-purple-400 font-semibold">
                                Advance Paid: <strong>- Rs. {cardPaid.toLocaleString()}</strong>
                              </span>
                            )}
                            <span className="text-slate-200 font-bold">
                              {isAdvance ? "Remaining Balance Due:" : "Total Payable:"}{" "}
                              <span className="text-amber-400 font-extrabold text-sm">Rs. {cardDue.toLocaleString()}</span>
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => {
                                setReassignSale(sale);
                                setTargetSalesmanId(sale.salesman?._id || sale.salesman || "");
                                setShowReassignModal(true);
                              }}
                              className="bg-slate-800 hover:bg-slate-700 text-indigo-300 border border-slate-700 px-3 py-1.5 rounded-lg font-bold transition flex items-center gap-1"
                            >
                              ✏️ Edit Salesman
                            </button>
                            {sale.status !== "COMPLETED" && (
                              <button
                                onClick={() => openQueueVerifyModal(sale)}
                                className="bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1.5 rounded-lg font-bold shadow-lg shadow-emerald-600/20 transition flex items-center gap-1"
                              >
                                ✅ {cardDue > 0 ? `Collect Rs. ${cardDue.toLocaleString()} & Complete` : "Verify & Complete"}
                              </button>
                            )}
                            <button
                              onClick={() => handleOpenCancelModal(sale)}
                              className="bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 px-3 py-1.5 rounded-lg font-bold transition flex items-center gap-1"
                            >
                              🗑️ Cancel
                            </button>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Mode: ONLINE ORDERS */}
        {mode === "ONLINE" && (
          <div className="bg-slate-900 border border-slate-800 p-6 rounded-2xl space-y-6">
            <h3 className="text-sm font-bold text-slate-200 flex items-center gap-2">
              <Globe className="w-4 h-4 text-cyan-400" />
              Online Order Dispatch & Rider Assignment Form
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="bg-slate-950 border border-slate-800 p-4 rounded-xl space-y-3">
                <h4 className="text-xs font-bold text-cyan-400 uppercase tracking-wider">
                  Customer & Shipping Information
                </h4>

                {/* Barcode & Mobile Camera Scanner Box */}
                <div className="bg-slate-900 border border-slate-800 p-2.5 rounded-xl space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[10px] font-bold text-cyan-400 uppercase tracking-wider flex items-center gap-1.5">
                      <Barcode className="w-3.5 h-3.5 text-cyan-400" />
                      Quick Barcode / Mobile Camera Scanner
                    </label>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Scan barcode or SKU..."
                      value={scanBarcodeInput}
                      onChange={(e) => setScanBarcodeInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleResolveBarcode(scanBarcodeInput, "ONLINE");
                        }
                      }}
                      className="flex-1 bg-slate-950 border border-slate-700 text-slate-100 font-mono text-xs rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-cyan-500"
                    />
                    <button
                      type="button"
                      onClick={() => handleResolveBarcode(scanBarcodeInput, "ONLINE")}
                      className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-cyan-400 font-bold rounded-lg text-xs border border-slate-700"
                    >
                      Scan
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveScanTarget("ONLINE");
                        setShowCameraModal(true);
                      }}
                      className="flex items-center gap-1.5 px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-bold transition shrink-0"
                      title="Scan product via Phone Camera"
                    >
                      <Camera className="w-3.5 h-3.5 shrink-0" />
                      <span>Mobile</span>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Select Product *</label>
                  <select
                    value={onlineProductId}
                    onChange={(e) => {
                      setOnlineProductId(e.target.value);
                      const p = products.find((prod) => prod._id === e.target.value);
                      if (p) setOnlinePrice(p.sellingPrice);
                    }}
                    className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                  >
                    <option value="">-- Choose Product --</option>
                    {products.map((p) => (
                      <option key={p._id} value={p._id}>
                        {p.name} - Rs. {p.sellingPrice?.toLocaleString()}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Delivery Address *</label>
                  <textarea
                    rows={2}
                    placeholder="House #, Street, Area, City"
                    value={shippingAddress}
                    onChange={(e) => setShippingAddress(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                  />
                </div>
              </div>

              <div className="bg-slate-950 border border-slate-800 p-4 rounded-xl space-y-3">
                <h4 className="text-xs font-bold text-cyan-400 uppercase tracking-wider">
                  Courier & Delivery Details
                </h4>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Courier / Rider Service</label>
                    <select
                      value={courierName}
                      onChange={(e) => setCourierName(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                    >
                      <option value="Bykea">Bykea</option>
                      <option value="Rider Ali (Own)">Rider Ali (Own Staff)</option>
                      <option value="TCS">TCS Express</option>
                      <option value="Trax">Trax Courier</option>
                      <option value="Leopards">Leopards Courier</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Rider / Driver Name</label>
                    <input
                      type="text"
                      placeholder="Driver Name"
                      value={riderName}
                      onChange={(e) => setRiderName(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Tracking Number</label>
                    <input
                      type="text"
                      placeholder="e.g. BYK-99812"
                      value={trackingNumber}
                      onChange={(e) => setTrackingNumber(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Delivery Charges (PKR)</label>
                    <input
                      type="number"
                      placeholder="250"
                      value={deliveryCharges}
                      onChange={(e) => setDeliveryCharges(Number(e.target.value))}
                      className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 font-bold"
                    />
                  </div>
                </div>
              </div>
            </div>

            <button
              onClick={handleOnlineSubmit}
              disabled={submitting}
              className="w-full bg-cyan-600 hover:bg-cyan-500 text-white py-2.5 rounded-xl font-bold transition shadow-lg shadow-cyan-600/30 text-xs"
            >
              {submitting ? "Creating Order..." : "Create Online Order & Generate Dispatch Ticket"}
            </button>

            {/* Active Online Orders Fulfillment List (Pick, Dispatch & Complete COD) */}
            <div className="border-t border-slate-800 pt-5 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-cyan-400 uppercase tracking-wider">
                  Active Online Orders ({onlineOrders.length}) — Pick, Dispatch & COD Settlement
                </h4>
                <button
                  type="button"
                  onClick={fetchOnlineOrders}
                  className="text-xs px-3 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg font-semibold"
                >
                  {loadingOnlineOrders ? "Refreshing..." : "Refresh"}
                </button>
              </div>
              {onlineOrders.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">
                  No active pending online orders.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {onlineOrders.map((order) => (
                    <div
                      key={order._id}
                      className="bg-slate-950 border border-slate-800 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-bold text-cyan-400">{order.saleNumber}</span>
                          <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-[10px] font-bold text-amber-300">
                            {order.status}
                          </span>
                          <span className="text-slate-300 font-semibold">
                            {order.customerName || "Online Customer"}
                          </span>
                          {order.customerPhone && (
                            <span className="text-slate-500 font-mono">({order.customerPhone})</span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {(order.items || []).map((it: any) => `${it.productName} x${it.quantity}`).join(", ")} •{" "}
                          <span className="text-emerald-400 font-bold">
                            Rs. {(order.totalAmount || 0).toLocaleString()}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap">
                        {order.status === "DRAFT" && (
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => handleOnlineOrderAction(order, "PICK_PACK")}
                            className="px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg font-bold text-[11px]"
                          >
                            1. Pick &amp; Pack
                          </button>
                        )}
                        {(order.status === "DRAFT" || order.status === "CHECKOUT") && (
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => handleOnlineOrderAction(order, "DISPATCH")}
                            className="px-2.5 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg font-bold text-[11px]"
                          >
                            2. Dispatch
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openQueueVerifyModal(order)}
                          className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg font-bold text-[11px]"
                        >
                          3. Collect COD &amp; Complete
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenCancelModal(order)}
                          className="px-2.5 py-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 rounded-lg font-bold text-[11px]"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Mode: ADVANCE BOOKINGS */}
        {mode === "ADVANCE" && (
          <div className="bg-slate-900 border border-slate-800 p-6 rounded-2xl space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-200 flex items-center gap-2">
                <Calendar className="w-4 h-4 text-purple-400" />
                Multi-Item Advance Booking & Stock Reservation Form
              </h3>
              {(selectedLocation === "ALL" || (!customerName.trim() && !customerPhone.trim())) && (
                <span className="text-[11px] bg-amber-500/10 border border-amber-500/30 text-amber-300 px-3 py-1 rounded-lg font-medium">
                  ⚠️ Top bar mein Store Location, Customer Name aur Phone zaroor fill karein
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left Column: Add Products & Booking List */}
              <div className="lg:col-span-7 bg-slate-950 border border-slate-800 p-4 rounded-xl space-y-4">
                <h4 className="text-xs font-bold text-purple-400 uppercase tracking-wider">
                  Booked Items List ({advanceItems.length})
                </h4>

                {/* Barcode & Mobile Camera Scanner Box */}
                <div className="bg-slate-900 border border-slate-800 p-2.5 rounded-xl space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[10px] font-bold text-purple-400 uppercase tracking-wider flex items-center gap-1.5">
                      <Barcode className="w-3.5 h-3.5 text-purple-400" />
                      Quick Barcode / Mobile Camera Scanner
                    </label>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Scan barcode or SKU to add item..."
                      value={scanBarcodeInput}
                      onChange={(e) => setScanBarcodeInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleResolveBarcode(scanBarcodeInput, "ADVANCE");
                        }
                      }}
                      className="flex-1 bg-slate-950 border border-slate-700 text-slate-100 font-mono text-xs rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-purple-500"
                    />
                    <button
                      type="button"
                      onClick={() => handleResolveBarcode(scanBarcodeInput, "ADVANCE")}
                      className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-purple-400 font-bold rounded-lg text-xs border border-slate-700"
                    >
                      Scan
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveScanTarget("ADVANCE");
                        setShowCameraModal(true);
                      }}
                      className="flex items-center gap-1.5 px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-bold transition shrink-0"
                      title="Scan product via Phone Camera"
                    >
                      <Camera className="w-3.5 h-3.5 shrink-0" />
                      <span>Mobile</span>
                    </button>
                  </div>
                </div>

                {/* Add Item Form Controls */}
                <div className="bg-slate-900/80 border border-slate-800 p-3 rounded-xl space-y-3">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Select Product to Add *</label>
                    <select
                      value={newAdvanceProdId}
                      onChange={(e) => {
                        setNewAdvanceProdId(e.target.value);
                        const p = products.find((prod) => prod._id === e.target.value);
                        if (p) setNewAdvancePrice(p.sellingPrice || 0);
                      }}
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                    >
                      <option value="">-- Choose Product (e.g. FC25 / PS5 Slim) --</option>
                      {products.map((p) => (
                        <option key={p._id} value={p._id}>
                          {p.name} - Rs. {p.sellingPrice?.toLocaleString()} ({p.condition || "New"})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">Qty</label>
                      <input
                        type="number"
                        min="1"
                        value={newAdvanceQty}
                        onChange={(e) => setNewAdvanceQty(Number(e.target.value))}
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 text-xs text-slate-200"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">Agreed Price (PKR)</label>
                      <input
                        type="number"
                        placeholder="Price"
                        value={newAdvancePrice}
                        onChange={(e) => setNewAdvancePrice(Number(e.target.value))}
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 text-xs text-slate-200 font-bold text-emerald-400"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">Serial(s) Optional</label>
                      <input
                        type="text"
                        placeholder="S/N (or leave blank)"
                        value={newAdvanceSerial}
                        onChange={(e) => setNewAdvanceSerial(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 text-xs text-slate-200 font-mono text-[11px]"
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleAddAdvanceItem}
                    disabled={!newAdvanceProdId}
                    className="w-full bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white py-1.5 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Item to Booking List
                  </button>
                </div>

                {/* Booking List Table */}
                <div className="border border-slate-800 rounded-xl overflow-hidden">
                  <table className="w-full text-left text-xs text-slate-300">
                    <thead className="bg-slate-900 text-slate-400 uppercase text-[10px]">
                      <tr>
                        <th className="p-2.5">Product</th>
                        <th className="p-2.5 text-center">Qty</th>
                        <th className="p-2.5 text-right">Agreed Price</th>
                        <th className="p-2.5 text-right">Line Total</th>
                        <th className="p-2.5 text-center">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800 bg-slate-950">
                      {advanceItems.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="p-6 text-center text-slate-500">
                            No items added to advance booking list yet. Use the dropdown or barcode scanner above.
                          </td>
                        </tr>
                      ) : (
                        advanceItems.map((item, idx) => {
                          const serialsList: string[] = Array.isArray(item.serialNumbers)
                            ? item.serialNumbers
                            : item.serialNumber
                            ? [item.serialNumber]
                            : [];
                          return (
                            <tr key={idx} className="hover:bg-slate-900/50">
                              <td className="p-2.5">
                                <div className="font-semibold text-slate-200">
                                  {item.productName}{" "}
                                  <span className="text-[10px] text-slate-400 font-normal">({item.condition})</span>
                                </div>
                                {serialsList.length > 0 ? (
                                  <div className="text-[10px] text-amber-400 font-mono">
                                    Reserved S/N: {serialsList.join(", ")}
                                  </div>
                                ) : item.serialTracking ? (
                                  <div className="text-[10px] text-slate-500 italic">
                                    Serial will be assigned at pickup
                                  </div>
                                ) : null}
                              </td>
                              <td className="p-2.5 text-center font-bold">{item.quantity}</td>
                              <td className="p-2.5 text-right">
                                <input
                                  type="number"
                                  value={item.unitPrice}
                                  onChange={(e) => {
                                    const val = Math.max(0, Number(e.target.value));
                                    setAdvanceItems(
                                      advanceItems.map((it, i) =>
                                        i === idx ? { ...it, unitPrice: val } : it
                                      )
                                    );
                                  }}
                                  className="w-20 bg-slate-900 border border-slate-800 rounded px-1.5 py-0.5 text-right text-xs text-emerald-400 font-mono font-bold"
                                />
                              </td>
                              <td className="p-2.5 text-right font-bold text-slate-100">
                                Rs. {(item.unitPrice * item.quantity).toLocaleString()}
                              </td>
                              <td className="p-2.5 text-center">
                                <button
                                  type="button"
                                  onClick={() => handleRemoveAdvanceItem(idx)}
                                  className="text-rose-400 hover:text-rose-300 p-1 rounded hover:bg-rose-500/10"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Right Column: Customer Deposit & Financial Summary */}
              <div className="lg:col-span-5 bg-slate-950 border border-slate-800 p-4 rounded-xl space-y-4 flex flex-col justify-between">
                <div className="space-y-4">
                  <h4 className="text-xs font-bold text-purple-400 uppercase tracking-wider">
                    Advance Payment & Receipt Summary
                  </h4>

                  <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-2.5 text-[11px] space-y-1">
                    <div className="flex justify-between">
                      <span className="text-slate-400">Branch / Location:</span>
                      <span className={`font-bold ${selectedLocation === "ALL" ? "text-amber-400" : "text-slate-200"}`}>
                        {selectedLocation === "ALL"
                          ? "⚠️ Select Location above"
                          : locations.find((l) => l._id === selectedLocation)?.name || "Selected"}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Customer:</span>
                      <span className="font-bold text-slate-200">
                        {customerName.trim() || "—"} {customerPhone.trim() ? `(${customerPhone.trim()})` : ""}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Salesman:</span>
                      <span className="font-semibold text-indigo-400">
                        {selectedSalesman !== "ALL" && selectedSalesman !== "DIRECT"
                          ? salesmen.find((s) => s._id === selectedSalesman)?.name || "Salesman"
                          : "Direct Counter"}
                      </span>
                    </div>
                  </div>

                  <PaymentAllocationInput
                    value={advancePayment}
                    onChange={setAdvancePayment}
                    targetAmount={advanceTotalPrice}
                    allowEditableSingleAmount={true}
                    includeExchangeCredit={true}
                    label="Advance Deposit Payment *"
                    singleAmountLabel="Advance Deposit Received (PKR) *"
                    accent="purple"
                    showAllocatedSummary={false}
                  />

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Expected Pickup Date</label>
                      <input
                        type="date"
                        value={expectedDate}
                        onChange={(e) => setExpectedDate(e.target.value)}
                        className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Booking Notes (Optional)</label>
                      <input
                        type="text"
                        placeholder="e.g. Customer pickup evening"
                        value={advanceNotes}
                        onChange={(e) => setAdvanceNotes(e.target.value)}
                        className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                      />
                    </div>
                  </div>

                  {(() => {
                    const effectiveAdv = getPaymentAllocatedTotal(advancePayment, 0, true);
                    return (
                      <div className="bg-slate-900 border border-slate-800 p-4 rounded-xl text-xs space-y-2.5">
                        <div className="flex justify-between text-slate-400">
                          <span>Total Booked Items ({advanceItems.length})</span>
                          <span className="font-bold text-slate-200">Rs. {advanceTotalPrice.toLocaleString()}</span>
                        </div>
                        <div className="flex justify-between text-purple-400 font-semibold">
                          <span>Advance Deposit Paid Today</span>
                          <span>- Rs. {effectiveAdv.toLocaleString()}</span>
                        </div>
                        <div className="border-t border-slate-800 pt-2 flex justify-between font-extrabold text-sm text-amber-400">
                          <span>Remaining Balance Due</span>
                          <span>Rs. {Math.max(0, advanceTotalPrice - effectiveAdv).toLocaleString()}</span>
                        </div>
                      </div>
                    );
                  })()}
                </div>

                <button
                  onClick={handleAdvanceSubmit}
                  disabled={submitting || advanceItems.length === 0}
                  className="w-full bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white py-3 rounded-xl font-bold transition shadow-lg shadow-purple-600/30 text-xs uppercase tracking-wider flex items-center justify-center gap-2 mt-4"
                >
                  <Calendar className="w-4 h-4" />
                  {submitting ? "Saving Booking..." : "Save Advance Booking Ticket"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Mode: RETURNS & EXCHANGES */}
        {mode === "RETURNS" && (
          <div className="bg-slate-900 border border-slate-800 p-6 rounded-2xl space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
              <h3 className="text-sm font-bold text-slate-200 flex items-center gap-2">
                <ArrowRightLeft className="w-4 h-4 text-blue-400" />
                Returns, Swaps & Rental Settlement Workspace
              </h3>

              {/* Sub-Mode Selector */}
              <div className="flex items-center gap-1.5 bg-slate-950 p-1.5 rounded-xl border border-slate-800">
                <button
                  type="button"
                  onClick={() => setReturnSubMode("INVOICE")}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                    returnSubMode === "INVOICE"
                      ? "bg-blue-600 text-white shadow-md"
                      : "text-slate-400 hover:text-slate-200 hover:bg-slate-900"
                  }`}
                >
                  Invoice Return & Exchange
                </button>
                <button
                  type="button"
                  onClick={() => setReturnSubMode("RENTAL_SWAP")}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                    returnSubMode === "RENTAL_SWAP"
                      ? "bg-purple-600 text-white shadow-md shadow-purple-600/30"
                      : "text-slate-400 hover:text-slate-200 hover:bg-slate-900"
                  }`}
                >
                  🎮 Rental Deposit Return & Game Swap
                </button>
              </div>
            </div>

            {returnSuccessMsg && (
              <div className="flex items-center gap-2 p-3 bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs rounded-xl">
                <CheckCircle className="w-4 h-4 shrink-0" />
                <span>{returnSuccessMsg}</span>
              </div>
            )}

            {returnError && (
              <div className="flex items-center gap-2 p-3 bg-red-500/10 border border-red-500/20 text-red-400 text-xs rounded-xl">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{returnError}</span>
              </div>
            )}

            {returnSubMode === "INVOICE" && (
              <div className="space-y-6">
                <div className="bg-slate-950 border border-slate-800 p-4 rounded-xl space-y-3">
                  <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                    Original Invoice Lookup *
                  </label>
                  <div className="flex gap-3">
                    <input
                      type="text"
                      placeholder="Enter or scan Invoice Number (e.g. INV-C89C06 or SALE-...)"
                      value={searchInvoiceNumber}
                      onChange={(e) => setSearchInvoiceNumber(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleSearchInvoice();
                        }
                      }}
                      className="flex-1 bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200 font-mono focus:outline-none focus:border-blue-500"
                    />
                    <button
                      type="button"
                      onClick={handleSearchInvoice}
                      disabled={searchingInvoice}
                      className="bg-blue-600 hover:bg-blue-500 text-white px-5 py-2 rounded-lg font-bold text-xs disabled:opacity-50 transition"
                    >
                      {searchingInvoice ? "Searching..." : "Search Invoice"}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {returnSubMode === "RENTAL_SWAP" && (() => {
              const activeCurrentItem: RentalReturnItemEntry | null =
                rentalReturnProdId && rentalSecurityDeposit > 0
                  ? {
                      productId: rentalReturnProdId,
                      productName: products.find((p) => p._id === rentalReturnProdId)?.name || "Returned CD Game",
                      condition: rentalReturnCondition,
                      serialNumber: rentalReturnSerial.trim() || undefined,
                      securityDeposit: Number(rentalSecurityDeposit || 0),
                      feeDeducted: Number(rentalFeeDeducted || 0),
                      netCredit: Math.max(0, Number(rentalSecurityDeposit || 0) - Number(rentalFeeDeducted || 0)),
                    }
                  : null;

              const effectiveReturnItems: RentalReturnItemEntry[] =
                rentalReturnItems.length > 0
                  ? rentalReturnItems
                  : (activeCurrentItem ? [activeCurrentItem] : []);

              const calcTotalReturnDeposit = effectiveReturnItems.reduce((acc, it) => acc + (it.securityDeposit || 0), 0);
              const calcTotalFeeDeducted = effectiveReturnItems.reduce((acc, it) => acc + (it.feeDeducted || 0), 0);
              const calcTotalAvailableCredit = Math.max(0, calcTotalReturnDeposit - calcTotalFeeDeducted) + Number(rentalTopUpCash || 0);
              const calcReplacementTotal = returnReplacementItems.reduce((acc, it) => acc + (it.unitPrice || 0) * (it.quantity || 1), 0);
              const calcNetDiff = calcReplacementTotal - calcTotalAvailableCredit;

              return (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  {/* Left Column: Returned DVD & Deposit Inputs */}
                  <div className="lg:col-span-7 bg-slate-950 border border-slate-800 p-4 rounded-xl space-y-4">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold text-purple-400 uppercase tracking-wider flex items-center gap-2">
                        <ArrowRightLeft className="w-4 h-4 text-purple-400" />
                        RETURNED RENTAL DVD(s) & DEPOSIT CALCULATION
                      </h4>
                      <div className="flex items-center gap-2 flex-wrap">
                        {selectedRentalBooking && (
                          <button
                            type="button"
                            onClick={() => setTopUpModalOpen(true)}
                            className="text-[10px] bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-300 px-2.5 py-1 rounded-full border border-cyan-500/30 font-bold transition"
                          >
                            + Top-Up ({selectedRentalBooking.bookingNumber})
                          </button>
                        )}
                        {rentalReturnItems.length > 0 && (
                          <span className="text-[10px] bg-purple-900/60 text-purple-300 px-2 py-0.5 rounded-full border border-purple-500/30 font-bold">
                            {rentalReturnItems.length} CD(s) in Return List
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Barcode & Mobile Camera Scanner Box for Returned DVD */}
                    <div className="bg-slate-900 border border-slate-800 p-2.5 rounded-xl space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="text-[10px] font-bold text-purple-400 uppercase tracking-wider flex items-center gap-1.5">
                          <Barcode className="w-3.5 h-3.5 text-purple-400" />
                          QUICK BARCODE / MOBILE CAMERA SCANNER (RETURNED ITEM)
                        </label>
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          placeholder="Scan returned DVD barcode, SKU or Rental Invoice..."
                          value={scanBarcodeInput}
                          onChange={(e) => setScanBarcodeInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleResolveBarcode(scanBarcodeInput, "RENTAL_IN");
                            }
                          }}
                          className="flex-1 bg-slate-950 border border-slate-700 text-slate-100 font-mono text-xs rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-purple-500"
                        />
                        <button
                          type="button"
                          onClick={() => handleResolveBarcode(scanBarcodeInput, "RENTAL_IN")}
                          className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-purple-400 font-bold rounded-lg text-xs border border-slate-700"
                        >
                          Scan
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveScanTarget("RENTAL_IN");
                            setShowCameraModal(true);
                          }}
                          className="flex items-center gap-1.5 px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-bold transition shrink-0"
                          title="Scan returned DVD via Phone Camera"
                        >
                          <Camera className="w-3.5 h-3.5 shrink-0" />
                          <span>Mobile</span>
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Select Returned Rental Product *</label>
                      <select
                        value={rentalReturnProdId}
                        onChange={(e) => setRentalReturnProdId(e.target.value)}
                        className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                      >
                        <option value="">-- Choose Returned DVD Game --</option>
                        {products.map((p) => (
                          <option key={p._id} value={p._id}>
                            {p.name} ({p.condition || "Used"})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">Return Stock Condition</label>
                        <select
                          value={rentalReturnCondition}
                          onChange={(e) => setRentalReturnCondition(e.target.value)}
                          className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                        >
                          <option value="New">New / Unopened</option>
                          <option value="Used">Used / Rent Pool</option>
                          <option value="Like New">Like New</option>
                          <option value="Defective">Defective / Damaged</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">Serial Number (Optional)</label>
                        <input
                          type="text"
                          placeholder="S/N"
                          value={rentalReturnSerial}
                          onChange={(e) => setRentalReturnSerial(e.target.value)}
                          className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 font-mono"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 bg-slate-900/60 p-3 rounded-xl border border-slate-800 items-end">
                      <div className="sm:col-span-5">
                        <label className="block text-[11px] text-slate-400 mb-1">Security Deposit Paid (PKR) *</label>
                        <input
                          type="number"
                          placeholder="e.g. 8000"
                          value={rentalSecurityDeposit || ""}
                          onChange={(e) => setRentalSecurityDeposit(Number(e.target.value))}
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-emerald-400 font-bold"
                        />
                      </div>
                      <div className="sm:col-span-4">
                        <label className="block text-[11px] text-slate-400 mb-1">Rental Usage Fee Cut (PKR)</label>
                        <input
                          type="number"
                          placeholder="e.g. 1000"
                          value={rentalFeeDeducted || ""}
                          onChange={(e) => setRentalFeeDeducted(Number(e.target.value))}
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-rose-400 font-bold"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <button
                          type="button"
                          onClick={handleAddReturnedRentalItem}
                          disabled={!rentalReturnProdId || rentalSecurityDeposit <= 0}
                          className="w-full bg-purple-600 hover:bg-purple-500 disabled:opacity-40 text-white py-1.5 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1 shadow-md shadow-purple-600/20"
                          title="Add this returned CD to multi-return list"
                        >
                          <Plus className="w-3.5 h-3.5" /> Add CD
                        </button>
                      </div>
                    </div>

                    {/* Multi-CD Return Table */}
                    {rentalReturnItems.length > 0 && (
                      <div className="border border-purple-500/30 rounded-xl overflow-hidden bg-purple-950/20">
                        <div className="bg-purple-900/30 px-3 py-1.5 border-b border-purple-500/20 flex justify-between items-center">
                          <span className="text-[11px] font-bold text-purple-300 uppercase tracking-wider flex items-center gap-2">
                            <span>RETURNED GAME CDs ({rentalReturnItems.length})</span>
                            <span className="text-[10px] text-purple-400 font-normal normal-case">(editable fee & deposit)</span>
                          </span>
                          <span className="text-[11px] font-mono text-purple-200">
                            Net Credit: Rs. {rentalReturnItems.reduce((acc, it) => acc + it.netCredit, 0).toLocaleString()}
                          </span>
                        </div>
                        <table className="w-full text-left text-xs text-slate-300">
                          <thead className="bg-slate-900/80 text-slate-400 uppercase text-[10px]">
                            <tr>
                              <th className="p-2">Returned Game</th>
                              <th className="p-2 text-right w-32">Deposit (PKR)</th>
                              <th className="p-2 text-right w-32">Rental Fee Cut (PKR)</th>
                              <th className="p-2 text-right w-28">Net Credit</th>
                              <th className="p-2 text-center w-12">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800 bg-slate-950/60">
                            {rentalReturnItems.map((item, idx) => (
                              <tr key={idx} className="hover:bg-slate-900/40">
                                <td className="p-2 font-medium text-slate-200">
                                  <div className="font-semibold text-slate-100">{item.productName}</div>
                                  <div className="flex items-center gap-2 mt-0.5">
                                    <span className="text-[10px] bg-slate-800 text-slate-300 px-1.5 py-0.2 rounded border border-slate-700">
                                      {item.condition}
                                    </span>
                                    {item.serialNumber && (
                                      <span className="text-[10px] text-slate-400 font-mono">S/N: {item.serialNumber}</span>
                                    )}
                                  </div>
                                </td>
                                <td className="p-2 text-right">
                                  <div className="flex items-center justify-end gap-1">
                                    <span className="text-[10px] text-emerald-500 font-bold">Rs.</span>
                                    <input
                                      type="number"
                                      min="0"
                                      value={item.securityDeposit}
                                      onChange={(e) => {
                                        const val = e.target.value === "" ? 0 : Number(e.target.value);
                                        handleUpdateReturnItemDeposit(idx, val);
                                      }}
                                      className="w-24 bg-slate-900 border border-slate-700 hover:border-emerald-500/60 focus:border-emerald-500 rounded px-1.5 py-1 text-right text-xs font-bold text-emerald-400 focus:outline-none focus:ring-1 focus:ring-emerald-500/50"
                                      title="Edit Security Deposit for this CD"
                                    />
                                  </div>
                                </td>
                                <td className="p-2 text-right">
                                  <div className="flex items-center justify-end gap-1">
                                    <span className="text-[10px] text-rose-500 font-bold">- Rs.</span>
                                    <input
                                      type="number"
                                      min="0"
                                      value={item.feeDeducted}
                                      onChange={(e) => {
                                        const val = e.target.value === "" ? 0 : Number(e.target.value);
                                        handleUpdateReturnItemFee(idx, val);
                                      }}
                                      className="w-24 bg-slate-900 border border-slate-700 hover:border-rose-500/60 focus:border-rose-500 rounded px-1.5 py-1 text-right text-xs font-bold text-rose-400 focus:outline-none focus:ring-1 focus:ring-rose-500/50"
                                      title="Edit Rental Fee Cut for this CD"
                                    />
                                  </div>
                                </td>
                                <td className="p-2 text-right font-bold text-purple-300">
                                  Rs. {item.netCredit.toLocaleString()}
                                </td>
                                <td className="p-2 text-center">
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveReturnedRentalItem(idx)}
                                    className="text-rose-400 hover:text-rose-300 p-1.5 rounded hover:bg-rose-950/40 transition"
                                    title="Remove this returned CD"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    <div className="bg-slate-900/40 p-3 rounded-xl border border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3">
                      <div className="flex-1 w-full sm:w-auto">
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Additional Customer Cash Top-Up (PKR) <span className="text-slate-500">(if customer pays extra cash for upgrade)</span>
                        </label>
                        <input
                          type="number"
                          placeholder="e.g. 5000"
                          value={rentalTopUpCash || ""}
                          onChange={(e) => setRentalTopUpCash(Number(e.target.value))}
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-cyan-400 font-bold"
                        />
                      </div>
                      <div className="p-2.5 bg-purple-500/10 border border-purple-500/20 rounded-xl text-right shrink-0 w-full sm:w-auto">
                        <div className="text-[10px] text-purple-300 font-semibold uppercase">Total Available Swap Credit</div>
                        <div className="text-purple-400 font-extrabold text-sm font-mono">
                          Rs. {calcTotalAvailableCredit.toLocaleString()}
                        </div>
                      </div>
                    </div>

                    {/* Issued Game CD Replacement Input */}
                    <div className="border-t border-slate-800 pt-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <h5 className="text-[11px] font-bold text-slate-300 uppercase tracking-wider">
                          ADD ISSUED REPLACEMENT GAME CD (ITEM OUT)
                        </h5>
                        <span className="text-[10px] text-slate-400">
                          (Leave empty if customer is only returning CDs for cash refund)
                        </span>
                      </div>

                      {/* Barcode & Mobile Camera Scanner Box for Replacement Game */}
                      <div className="bg-slate-900 border border-slate-800 p-2.5 rounded-xl space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-[10px] font-bold text-cyan-400 uppercase tracking-wider flex items-center gap-1.5">
                            <Barcode className="w-3.5 h-3.5 text-cyan-400" />
                            QUICK BARCODE / MOBILE CAMERA SCANNER (REPLACEMENT GAME)
                          </label>
                        </div>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            placeholder="Scan replacement game barcode or SKU..."
                            value={scanBarcodeInput}
                            onChange={(e) => setScanBarcodeInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                handleResolveBarcode(scanBarcodeInput, "RENTAL_OUT");
                              }
                            }}
                            className="flex-1 bg-slate-950 border border-slate-700 text-slate-100 font-mono text-xs rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-cyan-500"
                          />
                          <button
                            type="button"
                            onClick={() => handleResolveBarcode(scanBarcodeInput, "RENTAL_OUT")}
                            className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-cyan-400 font-bold rounded-lg text-xs border border-slate-700"
                          >
                            Scan
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveScanTarget("RENTAL_OUT");
                              setShowCameraModal(true);
                            }}
                            className="flex items-center gap-1.5 px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-bold transition shrink-0"
                            title="Scan replacement game via Phone Camera"
                          >
                            <Camera className="w-3.5 h-3.5 shrink-0" />
                            <span>Mobile</span>
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                        <div className="sm:col-span-5">
                          <select
                            value={newReplacementProdId}
                            onChange={(e) => {
                              setNewReplacementProdId(e.target.value);
                              const p = products.find((prod) => prod._id === e.target.value);
                              if (p) setNewReplacementPrice(p.sellingPrice || 0);
                            }}
                            className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                          >
                            <option value="">-- Select Game CD --</option>
                            {products.map((p) => (
                              <option key={p._id} value={p._id}>
                                {p.name} - Rs. {p.sellingPrice?.toLocaleString()}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="sm:col-span-3">
                          <input
                            type="number"
                            placeholder="Agreed Price"
                            value={newReplacementPrice || ""}
                            onChange={(e) => setNewReplacementPrice(Number(e.target.value))}
                            className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 font-bold text-emerald-400"
                          />
                        </div>

                        <div className="sm:col-span-4">
                          <button
                            type="button"
                            onClick={handleAddReplacementItem}
                            disabled={!newReplacementProdId}
                            className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white py-1.5 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1"
                          >
                            <Plus className="w-3.5 h-3.5" /> Add to Swap
                          </button>
                        </div>
                      </div>

                      {/* Replacement Table */}
                      {returnReplacementItems.length > 0 && (
                        <div className="border border-slate-800 rounded-xl overflow-hidden">
                          <table className="w-full text-left text-xs text-slate-300">
                            <thead className="bg-slate-900 text-slate-400 uppercase text-[10px]">
                              <tr>
                                <th className="p-2">Issued Game</th>
                                <th className="p-2 text-right">Agreed Price</th>
                                <th className="p-2 text-center">Action</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800 bg-slate-950">
                              {returnReplacementItems.map((rep, idx) => (
                                <tr key={idx}>
                                  <td className="p-2 font-semibold text-slate-200">{rep.productName}</td>
                                  <td className="p-2 text-right font-bold text-emerald-400">
                                    Rs. {rep.unitPrice?.toLocaleString()}
                                  </td>
                                  <td className="p-2 text-center">
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveReplacementItem(idx)}
                                      className="text-rose-400 hover:text-rose-300 p-1"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right Column: Settlement Financial Summary */}
                  <div className="lg:col-span-5 bg-slate-950 border border-slate-800 p-4 rounded-xl space-y-4 flex flex-col justify-between">
                    <div className="space-y-4">
                      <h4 className="text-xs font-bold text-purple-400 uppercase tracking-wider flex items-center justify-between">
                        <span>NET SETTLEMENT SUMMARY</span>
                        <span className="text-[10px] text-slate-400 font-normal">
                          ({effectiveReturnItems.length} Returned CD{effectiveReturnItems.length !== 1 ? "s" : ""})
                        </span>
                      </h4>

                      <div className="bg-slate-900 border border-slate-800 p-4 rounded-xl text-xs space-y-2.5">
                        <div className="flex justify-between text-slate-400">
                          <span>Total Security Deposits Held</span>
                          <span className="font-bold text-emerald-400">+ Rs. {calcTotalReturnDeposit.toLocaleString()}</span>
                        </div>
                        <div className="flex justify-between text-slate-400">
                          <span>Less Total Rental Fee Cut</span>
                          <span className="font-bold text-rose-400">- Rs. {calcTotalFeeDeducted.toLocaleString()}</span>
                        </div>
                        {rentalTopUpCash > 0 && (
                          <div className="flex justify-between text-cyan-400">
                            <span>Additional Customer Cash Top-Up</span>
                            <span className="font-bold">+ Rs. {Number(rentalTopUpCash).toLocaleString()}</span>
                          </div>
                        )}
                        <div className="border-t border-slate-800 pt-2 flex justify-between font-semibold text-purple-300">
                          <span>Total Available Credit for Settlement</span>
                          <span>Rs. {calcTotalAvailableCredit.toLocaleString()}</span>
                        </div>
                        <div className="flex justify-between text-slate-400">
                          <span>Issued Replacement Game(s) Total ({returnReplacementItems.length})</span>
                          <span className="font-bold text-slate-200">
                            - Rs. {calcReplacementTotal.toLocaleString()}
                          </span>
                        </div>
                        {(() => {
                          if (calcNetDiff > 0) {
                            return (
                              <div className="border-t border-slate-800 pt-2 flex justify-between font-extrabold text-sm text-cyan-400">
                                <span>Net Cash Amount Payable (Customer Pays)</span>
                                <span>+ Rs. {calcNetDiff.toLocaleString()}</span>
                              </div>
                            );
                          } else if (calcNetDiff < 0) {
                            return (
                              <div className="border-t border-slate-800 pt-2 flex justify-between font-extrabold text-sm text-emerald-400">
                                <span>Net Cash Refund to Customer (Shop Pays)</span>
                                <span>- Rs. {Math.abs(calcNetDiff).toLocaleString()}</span>
                              </div>
                            );
                          } else {
                            return (
                              <div className="border-t border-slate-800 pt-2 flex justify-between font-extrabold text-sm text-purple-300">
                                <span>Net Settlement Difference</span>
                                <span>Rs. 0 (Even Swap)</span>
                              </div>
                            );
                          }
                        })()}
                      </div>
                    </div>

                    {(calcNetDiff !== 0 || rentalTopUpCash > 0) &&
                      renderPaymentMethodPicker(
                        calcNetDiff < 0 ? "Refund Payout Mode:" : "Settlement Collection Mode:"
                      )}

                    <button
                      onClick={handleProcessRentalSwap}
                      disabled={submittingReturn || effectiveReturnItems.length === 0 || calcTotalReturnDeposit <= 0}
                      className={`w-full py-3 rounded-xl font-bold transition shadow-lg text-xs uppercase tracking-wider flex items-center justify-center gap-2 mt-4 text-white disabled:opacity-40 ${
                        calcNetDiff < 0
                          ? "bg-emerald-600 hover:bg-emerald-500 shadow-emerald-600/30"
                          : calcNetDiff > 0
                          ? "bg-cyan-600 hover:bg-cyan-500 shadow-cyan-600/30"
                          : "bg-purple-600 hover:bg-purple-500 shadow-purple-600/30"
                      }`}
                    >
                      <ArrowRightLeft className="w-4 h-4" />
                      {submittingReturn
                        ? "Processing Settlement..."
                        : calcNetDiff < 0
                        ? (calcReplacementTotal === 0
                            ? `💸 COMPLETE RETURN & REFUND RS. ${Math.abs(calcNetDiff).toLocaleString()}`
                            : `🎮 COMPLETE SWAP & REFUND RS. ${Math.abs(calcNetDiff).toLocaleString()}`)
                        : calcNetDiff > 0
                        ? `🎮 COMPLETE SWAP & COLLECT RS. ${calcNetDiff.toLocaleString()}`
                        : "🎮 COMPLETE EVEN RENTAL SWAP"}
                    </button>
                  </div>
                </div>
              );
            })()}

            {/* Found Invoice Metadata & Items Form */}
            {foundSale && (
              <div className="space-y-6 border-t border-slate-800 pt-6">
                {/* Header Metadata */}
                <div className="bg-slate-950 border border-slate-800 p-4 rounded-xl text-xs space-y-2">
                  <div className="flex justify-between items-center border-b border-slate-800 pb-2">
                    <span className="font-bold text-slate-200">
                      Invoice #: {foundSale.invoiceNumber || foundSale.saleNumber}
                    </span>
                    <span className="text-slate-400">
                      Date: {new Date(foundSale.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-slate-400">
                    <div>
                      Customer: <strong className="text-slate-200">{foundSale.customerName || "Walk-in Customer"}</strong>
                    </div>
                    <div>
                      Salesman: <strong className="text-slate-200">{foundSale.salesmanName || "Direct Counter"}</strong>
                    </div>
                    <div>
                      Original Paid: <strong className="text-emerald-400 font-mono">Rs. {(foundSale.totalAmount || 0).toLocaleString()}</strong>
                    </div>
                  </div>
                </div>

                {/* Return Items Selection */}
                <div className="space-y-3">
                  <h4 className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                    Select Items To Return / Credit:
                  </h4>
                  <div className="overflow-x-auto border border-slate-800 rounded-xl">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-950 text-slate-400 font-semibold border-b border-slate-800">
                        <tr>
                          <th className="p-3">Return</th>
                          <th className="p-3">Product Item</th>
                          <th className="p-3">Condition</th>
                          <th className="p-3 text-center">Qty to Return</th>
                          <th className="p-3 text-right">Unit Price</th>
                          <th className="p-3 text-right">Return Credit</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60 font-mono">
                        {(foundSale.items || []).map((item: any, idx: number) => {
                          const stateItem = returnSelectedItems[idx] || {};
                          return (
                            <tr key={idx} className="hover:bg-slate-950/40">
                              <td className="p-3">
                                <input
                                  type="checkbox"
                                  checked={stateItem.selected || false}
                                  onChange={(e) =>
                                    setReturnSelectedItems({
                                      ...returnSelectedItems,
                                      [idx]: { ...stateItem, selected: e.target.checked },
                                    })
                                  }
                                  className="w-4 h-4 rounded border-slate-700 bg-slate-900 text-blue-600 focus:ring-0 cursor-pointer"
                                />
                              </td>
                              <td className="p-3 font-sans font-medium text-slate-200">
                                {stateItem.productTitle}
                              </td>
                              <td className="p-3 text-slate-400 font-sans">{stateItem.condition}</td>
                              <td className="p-3 text-center">
                                <input
                                  type="number"
                                  min={1}
                                  max={stateItem.maxQty || 1}
                                  value={stateItem.qty || 1}
                                  onChange={(e) =>
                                    setReturnSelectedItems({
                                      ...returnSelectedItems,
                                      [idx]: {
                                        ...stateItem,
                                        qty: Math.min(
                                          stateItem.maxQty || 1,
                                          Math.max(1, parseInt(e.target.value) || 1)
                                        ),
                                      },
                                    })
                                  }
                                  className="w-16 bg-slate-950 border border-slate-800 rounded px-2 py-1 text-center text-xs text-slate-200"
                                />
                              </td>
                              <td className="p-3 text-right text-slate-300">
                                Rs. {(stateItem.unitPrice || 0).toLocaleString()}
                              </td>
                              <td className="p-3 text-right text-emerald-400 font-bold">
                                Rs. {((stateItem.qty || 1) * (stateItem.unitPrice || 0)).toLocaleString()}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Replacement Items (For Swaps / Exchanges) */}
                <div className="space-y-3 bg-slate-950 border border-slate-800 p-4 rounded-xl">
                  <h4 className="text-xs font-bold text-blue-400 uppercase tracking-wider">
                    Add Replacement Product (Optional - For Exchange / Swap)
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <div className="sm:col-span-2">
                      <select
                        value={newReplacementProdId}
                        onChange={(e) => {
                          setNewReplacementProdId(e.target.value);
                          const p = products.find((x) => x._id === e.target.value);
                          if (p) setNewReplacementPrice(p.sellingPrice || 0);
                        }}
                        className="w-full bg-slate-900 border border-slate-800 rounded-lg p-2 text-xs text-slate-200"
                      >
                        <option value="">-- Choose Replacement Item --</option>
                        {products.map((p) => (
                          <option key={p._id} value={p._id}>
                            {p.name} (Rs. {p.sellingPrice})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <input
                        type="text"
                        placeholder="Serial Number"
                        value={newReplacementSerial}
                        onChange={(e) => setNewReplacementSerial(e.target.value)}
                        className="w-full bg-slate-900 border border-slate-800 rounded-lg p-2 text-xs text-slate-200"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={handleAddReplacementItem}
                      className="bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-lg px-3 py-2 text-xs"
                    >
                      + Add Replacement
                    </button>
                  </div>

                  {returnReplacementItems.length > 0 && (
                    <div className="space-y-2 pt-2">
                      {returnReplacementItems.map((rep, idx) => (
                        <div
                          key={idx}
                          className="flex justify-between items-center bg-slate-900 p-2.5 rounded-lg border border-slate-800 text-xs"
                        >
                          <div>
                            <span className="font-bold text-slate-200">{rep.productName}</span>{" "}
                            <span className="text-slate-400">({rep.condition})</span>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="font-mono font-bold text-blue-400">
                              Rs. {(rep.unitPrice * rep.quantity).toLocaleString()}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleRemoveReplacementItem(idx)}
                              className="text-red-400 hover:text-red-300"
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Financial Balance Summary */}
                {(() => {
                  const retVal = Object.values(returnSelectedItems)
                    .filter((it: any) => it.selected)
                    .reduce((acc: number, it: any) => acc + (it.qty || 1) * (it.unitPrice || 0), 0);

                  const repVal = returnReplacementItems.reduce(
                    (acc, it) => acc + it.unitPrice * it.quantity,
                    0
                  );

                  const netDiff = repVal - retVal;

                  return (
                    <div className="bg-slate-950 border border-slate-800 p-4 rounded-xl space-y-2 text-xs">
                      <div className="flex justify-between text-slate-400">
                        <span>Return Credit Total:</span>
                        <span className="font-mono font-bold text-emerald-400">
                          Rs. {retVal.toLocaleString()}
                        </span>
                      </div>
                      <div className="flex justify-between text-slate-400">
                        <span>Replacement Items Total:</span>
                        <span className="font-mono font-bold text-blue-400">
                          Rs. {repVal.toLocaleString()}
                        </span>
                      </div>
                      <div className="flex justify-between text-sm font-black border-t border-slate-800 pt-2 text-slate-100">
                        <span>Settlement Balance:</span>
                        <span
                          className={`font-mono ${
                            netDiff > 0
                              ? "text-rose-400"
                              : netDiff < 0
                              ? "text-emerald-400"
                              : "text-slate-300"
                          }`}
                        >
                          {netDiff > 0
                            ? `Customer Pays +Rs. ${netDiff.toLocaleString()}`
                            : netDiff < 0
                            ? `Refund Customer Rs. ${Math.abs(netDiff).toLocaleString()}`
                            : "Even Exchange (No Cash Changed)"}
                        </span>
                      </div>
                      {netDiff !== 0 && (
                        <div className="pt-2 border-t border-slate-800">
                          {renderPaymentMethodPicker(
                            netDiff < 0 ? "Refund Payout Mode:" : "Extra Payment Mode:"
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}

                <button
                  type="button"
                  onClick={handleProcessInvoiceReturn}
                  disabled={submittingReturn}
                  className="w-full bg-blue-600 hover:bg-blue-500 text-white font-bold py-3 rounded-xl transition text-xs shadow-lg shadow-blue-600/30 disabled:opacity-50"
                >
                  {submittingReturn
                    ? "Processing Return..."
                    : "Complete Return / Swap & Print Slip"}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Mode: DIRECT TRADE-IN */}
        {mode === "TRADEIN" && (
          <div className="bg-slate-900 border border-slate-800 p-6 rounded-2xl space-y-6">
            <h3 className="text-sm font-bold text-slate-200 flex items-center gap-2">
              <Handshake className="w-4 h-4 text-emerald-400" />
              Direct Walk-In Trade-In (Swap) Form
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="bg-slate-950 border border-slate-800 p-4 rounded-xl space-y-3">
                <h4 className="text-xs font-bold text-amber-400 uppercase tracking-wider">
                  Item Given by Customer (IN)
                </h4>

                {/* Barcode & Mobile Camera Scanner Box for Intake Item */}
                <div className="bg-slate-900 border border-slate-800 p-2.5 rounded-xl space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[10px] font-bold text-amber-400 uppercase tracking-wider flex items-center gap-1.5">
                      <Barcode className="w-3.5 h-3.5 text-amber-400" />
                      Quick Barcode / Mobile Camera Scanner
                    </label>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Scan trade-in product barcode..."
                      value={scanBarcodeInput}
                      onChange={(e) => setScanBarcodeInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleResolveBarcode(scanBarcodeInput, "TRADEIN_IN");
                        }
                      }}
                      className="flex-1 bg-slate-950 border border-slate-700 text-slate-100 font-mono text-xs rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-amber-500"
                    />
                    <button
                      type="button"
                      onClick={() => handleResolveBarcode(scanBarcodeInput, "TRADEIN_IN")}
                      className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-amber-400 font-bold rounded-lg text-xs border border-slate-700"
                    >
                      Scan
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveScanTarget("TRADEIN_IN");
                        setShowCameraModal(true);
                      }}
                      className="flex items-center gap-1.5 px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-bold transition shrink-0"
                      title="Scan product via Phone Camera"
                    >
                      <Camera className="w-3.5 h-3.5 shrink-0" />
                      <span>Mobile</span>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Select Product *</label>
                  <select
                    value={tradeInProductId}
                    onChange={(e) => setTradeInProductId(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                  >
                    <option value="">-- Choose Product --</option>
                    {products.map((p) => (
                      <option key={p._id} value={p._id}>
                        {p.name} ({p.sku})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Condition</label>
                    <select
                      value={tradeInCondition}
                      onChange={(e) => setTradeInCondition(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                    >
                      <option value="Used">Used</option>
                      <option value="Refurbished">Refurbished</option>
                      <option value="Defective">Defective</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Serial Number</label>
                    <input
                      type="text"
                      placeholder="Serial #"
                      value={tradeInSerial}
                      onChange={(e) => setTradeInSerial(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Agreed Trade-In Value (PKR) *</label>
                  <input
                    type="number"
                    placeholder="e.g. 40000"
                    value={tradeInValue}
                    onChange={(e) => setTradeInValue(Number(e.target.value))}
                    className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs font-bold text-amber-400"
                  />
                </div>
              </div>

              <div className="bg-slate-950 border border-slate-800 p-4 rounded-xl space-y-3">
                <h4 className="text-xs font-bold text-emerald-400 uppercase tracking-wider">
                  Replacement Item Issued (OUT)
                </h4>

                {/* Barcode & Mobile Camera Scanner Box for Replacement Item */}
                <div className="bg-slate-900 border border-slate-800 p-2.5 rounded-xl space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider flex items-center gap-1.5">
                      <Barcode className="w-3.5 h-3.5 text-emerald-400" />
                      Quick Barcode / Mobile Camera Scanner
                    </label>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Scan replacement barcode..."
                      value={scanBarcodeInput}
                      onChange={(e) => setScanBarcodeInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleResolveBarcode(scanBarcodeInput, "TRADEIN_OUT");
                        }
                      }}
                      className="flex-1 bg-slate-950 border border-slate-700 text-slate-100 font-mono text-xs rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-emerald-500"
                    />
                    <button
                      type="button"
                      onClick={() => handleResolveBarcode(scanBarcodeInput, "TRADEIN_OUT")}
                      className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-emerald-400 font-bold rounded-lg text-xs border border-slate-700"
                    >
                      Scan
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveScanTarget("TRADEIN_OUT");
                        setShowCameraModal(true);
                      }}
                      className="flex items-center gap-1.5 px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-bold transition shrink-0"
                      title="Scan product via Phone Camera"
                    >
                      <Camera className="w-3.5 h-3.5 shrink-0" />
                      <span>Mobile</span>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Select Replacement Product</label>
                  <select
                    value={replacementProductId}
                    onChange={(e) => setReplacementProductId(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                  >
                    <option value="">-- Choose Replacement --</option>
                    {products.map((p) => (
                      <option key={p._id} value={p._id}>
                        {p.name} - Rs. {p.sellingPrice?.toLocaleString()}
                      </option>
                    ))}
                  </select>
                </div>

                {replacementProductId && (
                  <div className="bg-slate-900 border border-slate-800 p-3 rounded-lg text-xs space-y-1">
                    <div className="flex justify-between text-slate-300">
                      <span>Replacement Price</span>
                      <span>
                        Rs.{" "}
                        {products
                          .find((p) => p._id === replacementProductId)
                          ?.sellingPrice?.toLocaleString()}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-400">
                      <span>Less Trade-In Credit</span>
                      <span>- Rs. {tradeInValue.toLocaleString()}</span>
                    </div>
                    <div className="border-t border-slate-800 pt-1 flex justify-between font-extrabold text-emerald-400">
                      <span>Net Customer Difference</span>
                      <span>
                        Rs.{" "}
                        {(
                          (products.find((p) => p._id === replacementProductId)?.sellingPrice || 0) -
                          tradeInValue
                        ).toLocaleString()}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {renderPaymentMethodPicker("Trade-In Settlement Mode:")}

            <button
              onClick={handleTradeInSubmit}
              disabled={submitting}
              className="w-full bg-emerald-600 hover:bg-emerald-500 text-white py-2.5 rounded-xl font-bold transition shadow-lg shadow-emerald-600/30 text-xs"
            >
              {submitting ? "Saving Trade-In..." : "Save Trade-In & Print Receipt"}
            </button>
          </div>
        )}

        {/* Mobile / Webcam Camera Barcode & Serial Scanner Modal */}
        <CameraBarcodeScannerModal
          isOpen={showCameraModal}
          onClose={() => setShowCameraModal(false)}
          onScanSuccess={(scannedCode) => {
            setShowCameraModal(false);
            handleResolveBarcode(scannedCode);
          }}
        />

        {/* Printable Thermal Receipt Modal */}
        {showReceiptModal && completedReceiptData && (
          <ThermalReceiptModal
            receiptData={completedReceiptData}
            onClose={() => setShowReceiptModal(false)}
          />
        )}

        {/* Re-assign Salesman Modal */}
        {showReassignModal && reassignSale && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-slate-900 border border-slate-800 p-6 rounded-2xl max-w-md w-full space-y-4 shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-indigo-400" />
                  Edit Salesman for Order #{reassignSale.saleNumber}
                </h3>
              </div>
              <p className="text-xs text-slate-400">
                Re-attribute this sale to credit the salesman's sales & profit report:
              </p>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Select Salesman Attribution:
                </label>
                <select
                  value={targetSalesmanId}
                  onChange={(e) => setTargetSalesmanId(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-indigo-500 font-semibold"
                >
                  <option value="">Direct Counter / Self</option>
                  {salesmen.map((s) => (
                    <option key={s._id} value={s._id}>
                      {s.name} (@{s.username})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowReassignModal(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold rounded-xl transition"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleReassignSalesman}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl shadow-lg shadow-indigo-600/30 transition"
                >
                  Save Attribution
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Queue Order Verification & Final Payment Modal */}
        {showVerifyModal && selectedQueueSale && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-slate-900 border border-slate-800 p-6 rounded-2xl max-w-xl w-full max-h-[92vh] flex flex-col shadow-2xl space-y-4">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3 shrink-0">
                <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                  <CheckCircle className="w-4 h-4 text-emerald-400" />
                  Verify & Complete Order #{selectedQueueSale.saleNumber}
                </h3>
                <button
                  onClick={() => {
                    setShowVerifyModal(false);
                    setSelectedQueueSale(null);
                  }}
                  className="text-slate-400 hover:text-slate-200 text-sm font-bold"
                >
                  ✕
                </button>
              </div>

              <div className="space-y-4 text-xs overflow-y-auto pr-1">
                {(() => {
                  const mTotal = selectedQueueSale.totalAmount || 0;
                  const mPaid = selectedQueueSale.totalPaid || 0;
                  const mDue = selectedQueueSale.balanceDue !== undefined && selectedQueueSale.balanceDue > 0
                    ? selectedQueueSale.balanceDue
                    : (selectedQueueSale.status === "COMPLETED" ? 0 : Math.max(0, mTotal - mPaid));
                  const mFinal = Math.max(0, mDue + Number(queuePriceAdjustment || 0));

                  return (
                    <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800 space-y-1.5">
                      <div className="flex justify-between text-slate-300">
                        <span>Customer:</span>
                        <span className="font-bold text-slate-100">{selectedQueueSale.customerName || "Walk-in Customer"}</span>
                      </div>
                      {selectedQueueSale.customerPhone && (
                        <div className="flex justify-between text-slate-400">
                          <span>Phone:</span>
                          <span className="font-mono text-slate-300">{selectedQueueSale.customerPhone}</span>
                        </div>
                      )}
                      <div className="flex justify-between text-slate-400">
                        <span>Salesman:</span>
                        <span className="text-indigo-400 font-semibold">{selectedQueueSale.salesmanName || "Direct Counter"}</span>
                      </div>
                      <div className="pt-2 border-t border-slate-800 space-y-1">
                        <div className="flex justify-between text-slate-400 font-mono">
                          <span>Original Booked Price:</span>
                          <span className="text-slate-200">Rs. {mTotal.toLocaleString()}</span>
                        </div>
                        {mPaid > 0 && (
                          <div className="flex justify-between text-purple-400 font-mono font-semibold">
                            <span>Advance Deposit Paid:</span>
                            <span>- Rs. {mPaid.toLocaleString()}</span>
                          </div>
                        )}
                        <div className="flex justify-between text-slate-300 font-mono font-bold text-xs">
                          <span>Base Balance Due:</span>
                          <span className="font-extrabold text-amber-400">Rs. {mDue.toLocaleString()}</span>
                        </div>
                        {queuePriceAdjustment !== 0 && (
                          <>
                            <div className="flex justify-between font-mono font-bold text-xs">
                              <span>{queuePriceAdjustment > 0 ? "Additional Charge / Late Fee:" : "Discount Adjustment:"}</span>
                              <span className={queuePriceAdjustment > 0 ? "text-amber-400" : "text-emerald-400"}>
                                {queuePriceAdjustment > 0 ? `+ Rs. ${queuePriceAdjustment.toLocaleString()}` : `- Rs. ${Math.abs(queuePriceAdjustment).toLocaleString()}`}
                              </span>
                            </div>
                            <div className="flex justify-between font-mono text-xs text-indigo-300 font-semibold pt-1 border-t border-slate-800/80">
                              <span>Revised Total Order Amount:</span>
                              <span className="font-bold">Rs. {Math.max(0, mTotal + queuePriceAdjustment).toLocaleString()}</span>
                            </div>
                          </>
                        )}
                      </div>
                      <div className="flex justify-between text-slate-100 font-mono font-bold pt-2 border-t border-slate-800 text-sm">
                        <span>Final Collection Today:</span>
                        <span className="text-emerald-400 text-base font-black">
                          Rs. {mFinal.toLocaleString()}
                        </span>
                      </div>
                    </div>
                  );
                })()}

                {/* Fulfillment Location Reassignment */}
                <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 space-y-1.5">
                  <div className="flex justify-between items-center">
                    <label className="text-[11px] font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                      <Truck className="w-3.5 h-3.5 text-indigo-400" />
                      <span>Fulfilling Branch / Location:</span>
                    </label>
                    {reassigningQueueLocation && (
                      <span className="text-[10px] text-amber-400 font-semibold animate-pulse">
                        Updating location...
                      </span>
                    )}
                  </div>
                  <select
                    value={queueFulfillLocationId}
                    disabled={reassigningQueueLocation}
                    onChange={(e) => handleReassignQueueLocation(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-indigo-500 font-medium"
                  >
                    {locations.map((loc) => (
                      <option key={loc._id} value={loc._id}>
                        {loc.name} {loc._id === (selectedQueueSale.location?._id || selectedQueueSale.location) ? "(Current Location)" : ""}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Ordered Items & Serial Number Tracking */}
                <div className="space-y-2">
                  <div className="flex justify-between items-center">
                    <label className="text-[11px] font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                      <Barcode className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Ordered Items & Serial Numbers</span>
                    </label>
                    {loadingQueueSerials && (
                      <span className="text-[10px] text-slate-400">Loading stock serials...</span>
                    )}
                  </div>

                  <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                    {(selectedQueueSale.items || []).map((item: any, idx: number) => {
                      const pId = (item.product?._id || item.product || "").toString();
                      const prodMeta = products.find((p) => p._id === pId);
                      const isTracked = prodMeta?.serialTracking || (queueAvailableSerials[pId] && queueAvailableSerials[pId].length > 0) || (item.serialNumbers && item.serialNumbers.length > 0);
                      const assignedSerials = queueItemSerials[pId] || [];
                      const isComplete = assignedSerials.length === item.quantity;
                      const availList = (queueAvailableSerials[pId] || []).filter((sn) => !assignedSerials.includes(sn));

                      return (
                        <div
                          key={idx}
                          className="bg-slate-950 p-3 rounded-xl border border-slate-800 space-y-2"
                        >
                          <div className="flex justify-between items-start gap-2">
                            <div>
                              <div className="font-bold text-slate-100 text-xs">
                                {item.productName || "Product Item"}
                              </div>
                              <div className="text-[11px] text-slate-400">
                                Condition: <span className="text-slate-300">{item.condition || "New"}</span> | Qty: <span className="font-bold text-emerald-400">{item.quantity}</span> | Rate: Rs. {(item.unitPrice || 0).toLocaleString()}
                              </div>
                            </div>

                            {isTracked ? (
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                  isComplete
                                    ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                                    : "bg-amber-500/10 text-amber-400 border-amber-500/30"
                                }`}
                              >
                                {isComplete ? "✅ Serials Assigned" : `⚠️ ${assignedSerials.length}/${item.quantity} Required`}
                              </span>
                            ) : (
                              <span className="text-[10px] text-slate-500 bg-slate-900 px-2 py-0.5 rounded-full border border-slate-800">
                                Non-serialized
                              </span>
                            )}
                          </div>

                          {isTracked && (
                            <div className="pt-2 border-t border-slate-900 space-y-2">
                              {/* Scanned / Assigned Serial Chips */}
                              {assignedSerials.length > 0 && (
                                <div className="flex flex-wrap gap-1.5 items-center">
                                  {assignedSerials.map((sn, sIdx) => (
                                    <span
                                      key={sIdx}
                                      className="inline-flex items-center gap-1 bg-emerald-950/60 border border-emerald-600/40 text-emerald-300 text-[11px] font-mono px-2 py-0.5 rounded-md font-semibold"
                                    >
                                      <span>{sn}</span>
                                      <button
                                        type="button"
                                        onClick={() => handleRemoveSerialFromQueueItem(pId, sn)}
                                        className="text-emerald-400 hover:text-rose-400 transition ml-0.5"
                                        title="Remove Serial"
                                      >
                                        ✕
                                      </button>
                                    </span>
                                  ))}
                                </div>
                              )}

                              {/* Serial Input & Available Selector if more needed */}
                              {assignedSerials.length < item.quantity && (
                                <div className="space-y-1.5">
                                  <div className="flex gap-1.5 items-center">
                                    <div className="relative flex-1">
                                      <input
                                        type="text"
                                        placeholder="Scan barcode or type serial..."
                                        value={queueSerialInputs[pId] || ""}
                                        onChange={(e) =>
                                          setQueueSerialInputs((prev) => ({
                                            ...prev,
                                            [pId]: e.target.value,
                                          }))
                                        }
                                        onKeyDown={(e) => {
                                          if (e.key === "Enter") {
                                            e.preventDefault();
                                            handleAddSerialToQueueItem(
                                              pId,
                                              queueSerialInputs[pId] || "",
                                              item.quantity
                                            );
                                          }
                                        }}
                                        className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1 text-xs font-mono text-slate-200 placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                                      />
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleAddSerialToQueueItem(
                                          pId,
                                          queueSerialInputs[pId] || "",
                                          item.quantity
                                        )
                                      }
                                      className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg transition"
                                    >
                                      Add
                                    </button>
                                  </div>

                                  {/* Quick Select from Available Stock */}
                                  {availList.length > 0 && (
                                    <div className="flex items-center gap-2 text-[11px]">
                                      <span className="text-slate-400 text-[10px] shrink-0">Quick Pick:</span>
                                      <select
                                        defaultValue=""
                                        onChange={(e) => {
                                          if (e.target.value) {
                                            handleAddSerialToQueueItem(pId, e.target.value, item.quantity);
                                            e.target.value = "";
                                          }
                                        }}
                                        className="bg-slate-900 border border-slate-800 rounded-md px-2 py-0.5 text-[11px] font-mono text-slate-300 focus:outline-none focus:border-indigo-500"
                                      >
                                        <option value="" disabled>
                                          Select Available S/N ({availList.length} in stock)...
                                        </option>
                                        {availList.map((availSn) => (
                                          <option key={availSn} value={availSn}>
                                            {availSn}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* +/- Price Adjustment Input Field */}
                <div className="space-y-1.5 bg-slate-950 p-3 rounded-xl border border-slate-800">
                  <label className="block text-[11px] font-bold text-amber-400 uppercase tracking-wider flex items-center justify-between">
                    <span>Discount (-) or Extra Charge (+) PKR</span>
                    <span className="text-[10px] text-slate-400 font-normal">e.g. -500 for discount, +1000 for fee</span>
                  </label>
                  <div className="flex gap-2 items-center">
                    <input
                      type="number"
                      placeholder="e.g. 1000 or -500"
                      value={queuePriceAdjustment || ""}
                      onChange={(e) => setQueuePriceAdjustment(Number(e.target.value))}
                      className="flex-1 bg-slate-900 border border-slate-800 rounded-lg px-3 py-1.5 text-xs font-mono text-amber-400 font-bold focus:outline-none focus:border-amber-500"
                    />
                    <div className="flex flex-wrap gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setQueuePriceAdjustment((prev) => prev - 1000)}
                        className="px-2 py-1 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/20 rounded-lg text-[10px] font-bold"
                        title="Give Rs. 1000 Discount"
                      >
                        -1,000
                      </button>
                      <button
                        type="button"
                        onClick={() => setQueuePriceAdjustment((prev) => prev - 500)}
                        className="px-2 py-1 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/20 rounded-lg text-[10px] font-bold"
                        title="Give Rs. 500 Discount"
                      >
                        -500
                      </button>
                      <button
                        type="button"
                        onClick={() => setQueuePriceAdjustment((prev) => prev + 500)}
                        className="px-2 py-1 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/20 rounded-lg text-[10px] font-bold"
                        title="Add Rs. 500 Surcharge"
                      >
                        +500
                      </button>
                      <button
                        type="button"
                        onClick={() => setQueuePriceAdjustment((prev) => prev + 1000)}
                        className="px-2 py-1 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/20 rounded-lg text-[10px] font-bold"
                        title="Add Rs. 1000 Surcharge"
                      >
                        +1,000
                      </button>
                      <button
                        type="button"
                        onClick={() => setQueuePriceAdjustment(0)}
                        className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-400 rounded-lg text-[10px] font-bold"
                      >
                        Reset
                      </button>
                    </div>
                  </div>
                </div>

                {(() => {
                  const mDue =
                    selectedQueueSale.balanceDue !== undefined
                      ? Math.max(0, Number(selectedQueueSale.balanceDue))
                      : Math.max(0, (selectedQueueSale.totalAmount || 0) - (selectedQueueSale.totalPaid || 0));
                  const mFinal = Math.max(0, mDue + Number(queuePriceAdjustment || 0));
                  return (
                    <PaymentAllocationInput
                      value={queuePayment}
                      onChange={setQueuePayment}
                      targetAmount={mFinal}
                      includeExchangeCredit={true}
                      label="Select Payment Collection Method:"
                      accent="indigo"
                    />
                  );
                })()}
              </div>

              {(() => {
                let missingCount = 0;
                for (const it of selectedQueueSale.items || []) {
                  const pId = (it.product?._id || it.product || "").toString();
                  const prodMeta = products.find((p) => p._id === pId);
                  const isTracked = prodMeta?.serialTracking || (queueAvailableSerials[pId] && queueAvailableSerials[pId].length > 0) || (it.serialNumbers && it.serialNumbers.length > 0);
                  if (isTracked) {
                    const assigned = (queueItemSerials[pId] || []).length;
                    if (assigned < it.quantity) {
                      missingCount += (it.quantity - assigned);
                    }
                  }
                }

                return (
                  <div className="flex justify-end gap-3 pt-3 border-t border-slate-800 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setShowVerifyModal(false);
                        setSelectedQueueSale(null);
                        setQueuePriceAdjustment(0);
                      }}
                      className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold rounded-xl transition"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={completingQueueSale || missingCount > 0}
                      onClick={handleCompleteQueueCheckout}
                      className={`px-5 py-2.5 text-white text-xs font-bold rounded-xl shadow-lg transition flex items-center gap-2 ${
                        missingCount > 0
                          ? "bg-slate-800 text-slate-500 border border-slate-700 cursor-not-allowed opacity-80"
                          : "bg-emerald-600 hover:bg-emerald-500 shadow-emerald-600/20"
                      }`}
                    >
                      {completingQueueSale ? (
                        <span>Processing...</span>
                      ) : missingCount > 0 ? (
                        <span>⚠️ Assign Serials ({missingCount} needed)</span>
                      ) : (
                        <span>Complete & Print Invoice 🖨️</span>
                      )}
                    </button>
                  </div>
                );
              })()}
            </div>
          </div>
        )}

        {/* Cancellation Reason & Non-refundable Advance Modal */}
        {showCancelModal && cancelSaleTarget && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-slate-900 border border-slate-800 p-6 rounded-2xl max-w-md w-full space-y-5 shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="text-sm font-bold text-rose-400 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-400" />
                  Cancel Order #{cancelSaleTarget.saleNumber}
                </h3>
                <button
                  onClick={() => {
                    setShowCancelModal(false);
                    setCancelSaleTarget(null);
                  }}
                  className="text-slate-400 hover:text-slate-200 text-sm font-bold"
                >
                  ✕
                </button>
              </div>

              <div className="space-y-4 text-xs">
                <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800 space-y-1 font-mono">
                  <div className="flex justify-between text-slate-300">
                    <span>Customer:</span>
                    <span className="font-bold text-slate-100">{cancelSaleTarget.customerName || "Walk-in Customer"}</span>
                  </div>
                  <div className="flex justify-between text-slate-400">
                    <span>Total Order Bill:</span>
                    <span className="font-bold text-slate-200">Rs. {cancelSaleTarget.totalAmount?.toLocaleString()}</span>
                  </div>
                  {(cancelSaleTarget.totalPaid || 0) > 0 && (
                    <div className="flex justify-between text-purple-400 font-bold">
                      <span>Advance Paid:</span>
                      <span>Rs. {cancelSaleTarget.totalPaid?.toLocaleString()}</span>
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                    Select Cancellation Reason *
                  </label>
                  <select
                    value={cancelReason}
                    onChange={(e) => {
                      const nextReason = e.target.value;
                      setCancelReason(nextReason);
                      if (nextReason === "Customer Requested Refund & Cancel") {
                        setForfeitAdvanceInput(false);
                      } else if (
                        nextReason === "Customer Forfeited Advance (Non-refundable / Store Retains Deposit)" &&
                        Number(cancelSaleTarget.totalPaid || 0) > 0
                      ) {
                        setForfeitAdvanceInput(true);
                      }
                    }}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-rose-500"
                  >
                    {(cancelSaleTarget.totalPaid || 0) > 0 && (
                      <option value="Customer Forfeited Advance (Non-refundable / Store Retains Deposit)">
                        🚫 Customer Forfeited Advance (Non-refundable Deposit)
                      </option>
                    )}
                    <option value="Customer Requested Refund & Cancel">
                      🔄 Customer Requested Refund & Cancel
                    </option>
                    <option value="Out of Stock / Product Unavailable">
                      📦 Out of Stock / Product Unavailable
                    </option>
                    <option value="Customer Changed Mind / Other">
                      ❓ Customer Changed Mind / Other
                    </option>
                  </select>
                </div>

                {/* Non-refundable Advance Deposit Toggle Option */}
                {(cancelSaleTarget.totalPaid || 0) > 0 && (
                  <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800 space-y-2">
                    <label className="flex items-center gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={forfeitAdvanceInput}
                        onChange={(e) => setForfeitAdvanceInput(e.target.checked)}
                        className="w-4 h-4 rounded text-rose-600 focus:ring-rose-500 border-slate-700 bg-slate-900"
                      />
                      <span className="text-xs font-bold text-rose-400">
                        Retain Advance Deposit as Store Income (Non-refundable Policy)
                      </span>
                    </label>
                    <p className="text-[11px] text-slate-400 pl-6">
                      {forfeitAdvanceInput
                        ? `✓ Customer's deposit of Rs. ${cancelSaleTarget.totalPaid?.toLocaleString()} will NOT be refunded. Store retains cash as income.`
                        : `✓ Advance deposit will be refunded to customer ledger / cash.`}
                    </p>
                  </div>
                )}
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowCancelModal(false);
                    setCancelSaleTarget(null);
                  }}
                  className="flex-1 py-2.5 rounded-xl border border-slate-800 bg-slate-950 text-slate-300 text-xs font-semibold hover:bg-slate-800 transition"
                >
                  Dismiss
                </button>
                <button
                  type="button"
                  onClick={handleExecuteSaleCancellation}
                  disabled={cancellingSale}
                  className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-bold shadow-lg shadow-rose-600/20 transition flex items-center justify-center gap-2"
                >
                  {cancellingSale ? "Processing..." : "Confirm Cancel Order"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Top-Up Deposit Modal */}
      {topUpModalOpen && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 p-6 rounded-2xl w-full max-w-md space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-slate-200 flex items-center gap-2">
                <Plus className="w-4 h-4 text-cyan-400" />
                Add Rental Deposit Top-Up
              </h3>
              <button
                type="button"
                onClick={() => setTopUpModalOpen(false)}
                className="text-slate-400 hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-400 mb-1">Top-Up Amount (PKR) *</label>
              <input
                type="number"
                placeholder="e.g. 14000"
                value={topUpAmountInput || ""}
                onChange={(e) => setTopUpAmountInput(Number(e.target.value))}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm text-cyan-400 font-bold font-mono focus:outline-none focus:border-cyan-500"
              />
            </div>
            {renderPaymentMethodPicker("Top-Up Payment Mode:")}
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setTopUpModalOpen(false)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold rounded-xl text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleAddTopUpDeposit}
                disabled={topUpAmountInput <= 0}
                className="px-5 py-2 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white font-bold rounded-xl text-xs shadow-lg shadow-cyan-600/30"
              >
                Confirm Top-Up Deposit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Camera Barcode Scanner Modal */}
      {showCameraModal && (
        <CameraBarcodeScannerModal
          isOpen={showCameraModal}
          onClose={() => setShowCameraModal(false)}
          onScanSuccess={(scannedCode) => {
            handleResolveBarcode(scannedCode);
            setShowCameraModal(false);
          }}
        />
      )}
      </div>
    </div>
  );
}

export default function SalesWorkspacePage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-950 text-slate-100 p-6">Loading Sales Workspace...</div>}>
      <SalesWorkspaceContent />
    </Suspense>
  );
}
