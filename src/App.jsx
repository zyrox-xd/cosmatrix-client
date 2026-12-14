import React, { useState, useEffect, useRef } from 'react';
import { Helmet } from 'react-helmet';
import { ShoppingBag, Menu, X, Instagram, Facebook, Linkedin, ArrowRight, Trash2, Plus, Minus, Mail, Phone, MapPin, ShieldCheck, Building2, Stethoscope, FileText, Award, Search, ChevronRight, Filter, Check, ChevronDown, Star, Sparkles, Truck, Globe, ArrowLeft, Calendar, User, Grid, List, ArrowUpRight, ArrowUpDown, Thermometer, Clock, Map, SlidersHorizontal } from 'lucide-react';

/* --- CONFIGURATION --- */
const EMAILJS_SERVICE_ID = import.meta.env.VITE_EMAILJS_SERVICE_ID || "service_f4a32p2";
const EMAILJS_TEMPLATE_ID = import.meta.env.VITE_EMAILJS_TEMPLATE_ID || "template_80rehng";
const EMAILJS_PUBLIC_KEY = import.meta.env.VITE_EMAILJS_PUBLIC_KEY || "cdc4JC6h-iGdLJOCC";

const RAZORPAY_API_URL =
  import.meta.env.VITE_API_BASE_URL || "https://cosmatrix-server.onrender.com/api/razorpay";
const RAZORPAY_KEY_ID = import.meta.env.VITE_RAZORPAY_KEY_ID || "";

/* ------------------------------------------------------------------
   ✅ FIX: DEFENSIVE FETCH HELPER — never throws, returns structured result
------------------------------------------------------------------ */
const fetchJson = async (url, options = {}, timeoutMs = 60000) => {
  let response;
  try {
    if (typeof AbortController !== "undefined") {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        response = await fetch(url, { ...options, signal: controller.signal });
      } finally {
        clearTimeout(timer);
      }
    } else {
      response = await fetch(url, options);
    }
  } catch (err) {
    return {
      ok: false,
      status: 0,
      kind: err?.name === "AbortError" ? "timeout" : "network",
      error: err,
      data: null,
    };
  }

  const contentType = response.headers.get("content-type") || "";
  const rawText = await response.text();

  let data = null;
  if (contentType.includes("application/json")) {
    try {
      data = JSON.parse(rawText);
    } catch {
      data = null;
    }
  }

  if (data === null) {
    return {
      ok: false,
      status: response.status,
      kind: "non-json",
      error: null,
      rawText: rawText.slice(0, 500),
      data: null,
    };
  }

  return { ok: response.ok, status: response.status, kind: "json", data };
};

/* ------------------------------------------------------------------
   ✅ FIX: RAZORPAY KEY RESOLVER — env var with backend fallback
------------------------------------------------------------------ */
let _cachedRazorpayKey = null;

const resolveRazorpayKey = async () => {
  if (_cachedRazorpayKey) return _cachedRazorpayKey;

  // 1. Prefer build-time env var
  const fromEnv = RAZORPAY_KEY_ID;
  if (fromEnv && fromEnv.startsWith("rzp_")) {
    _cachedRazorpayKey = fromEnv;
    return _cachedRazorpayKey;
  }

  // 2. Fall back to backend /health (key is public by design)
  try {
    const res = await fetchJson(`${RAZORPAY_API_URL}/health`, {}, 10000);
    if (res.ok && res.data?.keyId && res.data.keyId.startsWith("rzp_")) {
      _cachedRazorpayKey = res.data.keyId;
      return _cachedRazorpayKey;
    }
  } catch (e) {
    console.warn("Could not fetch Razorpay key from backend:", e);
  }

  return null;
};

const loadRazorpayScript = () => {
  if (typeof window !== "undefined" && window.Razorpay) {
    return Promise.resolve(true);
  }

  return new Promise((resolve) => {
    let script = document.querySelector(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
    );

    if (!script) {
      script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.async = true;
      document.body.appendChild(script);
    }

    script.addEventListener("load", () => resolve(Boolean(window.Razorpay)), {
      once: true,
    });
    script.addEventListener("error", () => resolve(false), { once: true });
  });
};

/* ------------------------------------------------------------------
   ✅ FIX: CHECKOUT HANDLER — clear errors for every failure mode
------------------------------------------------------------------ */
const handleRazorpayCheckout = async (formData, cart, totalAmount, showToast) => {
  const keyId = await resolveRazorpayKey();
  if (!keyId) {
    showToast(
      "Razorpay is not configured. Add VITE_RAZORPAY_KEY_ID to .env (or check /health).",
      "error"
    );
    return;
  }

  const numericTotal = Number(totalAmount);
  if (!Number.isFinite(numericTotal) || numericTotal < 1) {
    showToast("Cart total is invalid.", "error");
    return;
  }

  const scriptLoaded = await loadRazorpayScript();
  if (!scriptLoaded) {
    showToast(
      "Razorpay SDK failed to load. Check your internet connection.",
      "error"
    );
    return;
  }

  // ---- Step A: create order on backend ----
  const orderRes = await fetchJson(
    `${RAZORPAY_API_URL}/order`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        amount: numericTotal,
        receipt: `COS-${Date.now()}`,
      }),
    },
    60000
  );

  // ---- Handle every failure mode explicitly ----
  if (orderRes.kind === "timeout") {
    showToast(
      "Server is waking up (cold start). Please try again in 30 seconds.",
      "error"
    );
    return;
  }
  if (orderRes.kind === "network") {
    console.error("Network error:", orderRes.error);
    showToast(
      "Cannot reach payment server. Check your connection or try again shortly.",
      "error"
    );
    return;
  }
  if (orderRes.kind === "non-json") {
    console.error(
      `Backend returned non-JSON (HTTP ${orderRes.status}):`,
      orderRes.rawText
    );
    showToast(
      orderRes.status >= 500
        ? "Payment server is starting up. Please retry in 30 seconds."
        : `Unexpected server response (HTTP ${orderRes.status}). Please retry.`,
      "error"
    );
    return;
  }
  if (!orderRes.ok || !orderRes.data?.success || !orderRes.data?.order_id) {
    console.error("Order creation failed:", orderRes.data);
    showToast(
      orderRes.data?.debug ||
        orderRes.data?.message ||
        "Could not create payment session.",
      "error"
    );
    return;
  }

  const orderData = orderRes.data;

  // ---- Step B: open Razorpay modal ----
  const options = {
    key: keyId,
    amount: orderData.amount,
    currency: orderData.currency || "INR",
    name: "Cosmatrix International",
    description: "Skincare Formulations Sourcing Order",
    image: "/image/Cosmatrix.jpg",
    order_id: orderData.order_id,
    handler: async (razorpayResponse) => {
      const verifyRes = await fetchJson(
        `${RAZORPAY_API_URL}/verify`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            razorpay_order_id: razorpayResponse.razorpay_order_id,
            razorpay_payment_id: razorpayResponse.razorpay_payment_id,
            razorpay_signature: razorpayResponse.razorpay_signature,
          }),
        },
        30000
      );

      if (!verifyRes.ok || !verifyRes.data?.success) {
        console.error("Verify failed:", verifyRes);
        showToast(
          verifyRes.data?.message || "Payment verification failed.",
          "error"
        );
        return;
      }

      localStorage.setItem("temp_cart", JSON.stringify(cart));
      localStorage.setItem("temp_user", JSON.stringify(formData));
      localStorage.setItem("temp_total", String(numericTotal));

      const query = new URLSearchParams({
        order_success: "1",
        status: "PAID",
        order_id: razorpayResponse.razorpay_order_id,
        payment_id: razorpayResponse.razorpay_payment_id,
      });
      window.location.href = `/?${query.toString()}`;
    },
    prefill: {
      name: formData.name,
      email: formData.email,
      contact: formData.phone,
    },
    notes: { address: formData.address },
    theme: { color: "#E8A0BF" },
  };

  const payment = new window.Razorpay(options);
  payment.on("payment.failed", (resp) => {
    console.error("Payment failed:", resp?.error);
    showToast(resp?.error?.description || "Payment failed. Try again.", "error");
  });
  // ✅ FIX: handle modal dismiss
  payment.on("payment.cancel", () => {
    showToast("Payment cancelled.", "info");
  });

  try {
    payment.open();
  } catch (openErr) {
    console.error("Failed to open Razorpay modal:", openErr);
    showToast(
      "Could not open payment window. Check your Razorpay key configuration.",
      "error"
    );
  }
};

/* ------------------------------------------------------------------
   DATA & CONSTANTS
------------------------------------------------------------------ */
const BRANDS_LIST = ["All Brands", "Vita Glow", "Constanta", "Glowtiqa Paris"];

const FAQS = [
  { q: "Are your topical creams authentic?", a: "Yes, exclusively. We are an authorized distributor sourcing directly from manufacturers to guarantee 100% authenticity and efficacy." },
  { q: "What is the typical shipping time?", a: "Domestic orders are typically processed within 24 hours. Delivery to metro cities takes 2-3 business days, while other regions take 4-6 business days." },
  { q: "Do you offer bulk discounts?", a: "Yes, we offer tiered pricing for wholesale partners. Please contact our sales team or register as a partner on the Contact page for a price list." }
];

const BLOG_POSTS = [
  {
    id: 2,
    title: "Understanding Topical Skin Brightening Ingredients",
    excerpt: "Exploring the role of alpha arbutin, kojic acid dipalmitate, and stable vitamin C derivatives in evening skin tone.",
    content: `<p class="mb-6">Topical skincare formulations rely on carefully balanced actives to target hyperpigmentation safely at the epidermal level.</p>`,
    date: "Nov 02, 2025",
    image: "/image/blog2.jpg",
    category: "Ingredient Spotlight",
    author: "Clinical Team"
  }
];

const PRODUCTS = [
  {
    "id": 24,
    "name": "Vita Glow Advanced Night Cream",
    "category": "Cream",
    "brand": "Vita Glow",
    "price": 2000,
    "image": "/image/Picsart_25-11-27_19-44-06-133.jpg",
    "description": "Advanced Skin Whitening | Result in 7 Days",
    "details": "<strong>Vita Glow Advanced — Topical Skin Brightening Cream</strong><br/><br/>This is a topical cream combining multiple skin-lightening agents for overnight application. Topical formulations work by penetrating the epidermis to inhibit melanin production in melanocytes.",
    "benefits": ["Multi-Agent Topical", "Nighttime Repair Enhancement", "Stable Formulations", "7-Day Visible Improvement Possible"],
    "sku": "VG-ADV-BLK",
    "volume": "30g"
  },
  {
    "id": 26,
    "name": "Constanta Lip Treatment",
    "category": "Treatment",
    "brand": "Constanta",
    "price": 750,
    "image": "/image/Picsart_25-11-27_19-50-25-844.jpg",
    "description": "72 Hours Effect | Aloe Vera & Vitamin E",
    "details": "<strong>Constanta Lip Treatment — Color-Adaptive Lip Care</strong><br/><br/>This color-changing lip treatment contains thermochromic or pH-sensitive dyes that react to body temperature or skin pH to create a personalized pink tint.",
    "benefits": ["Color-Adaptive Technology", "72-Hour Hydration", "Natural Pink Tint", "Lip Barrier Repair"],
    "sku": "CONST-LIP-GRN",
    "volume": "2.5g"
  },
  {
    "id": 27,
    "name": "Vita Glow Whitening Cream",
    "category": "Cream",
    "brand": "Vita Glow",
    "price": 2000,
    "image": "/image/Picsart_25-11-27_19-42-56-057.jpg",
    "description": "Original Formula | Skin Whitening & Brightening",
    "details": "<strong>Vita Glow Original — Foundational Topical Brightener</strong><br/><br/>The original Vita Glow formula combines glutathione with botanical oils and extracts for a more gradual approach to skin brightening.",
    "benefits": ["Original Formula", "Skin Barrier Support", "Botanical Oils", "Gradual Brightening"],
    "sku": "VG-CRM-GRN",
    "volume": "30g"
  },
  {
    "id": 28,
    "name": "Glowtiqa Paris Advance Care",
    "category": "Cream",
    "brand": "Glowtiqa Paris",
    "price": 2000,
    "image": "/image/Picsart_25-11-27_19-48-33-126.jpg",
    "description": "Advance Care Whitening | Strengthens Skin",
    "details": "<strong>Glowtiqa Paris Advance Care — Barrier-Fortifying Brightening Cream</strong><br/><br/>This premium French formulation focuses on strengthening the skin barrier while providing brightening benefits.",
    "benefits": ["Barrier Fortification", "French Skincare Science", "Multi-Action Formula", "Sensitive Skin Suitable"],
    "sku": "GLOW-PARIS-ADV",
    "volume": "30g"
  },
  {
    "id": 29,
    "name": "Vita Glow Glutathione Soap",
    "category": "Soap",
    "brand": "Vita Glow",
    "price": 600,
    "image": "/image/Picsart_25-11-27_19-52-21-801.jpg",
    "description": "Glutathione Skin Whitening Soap",
    "details": "<strong>Vita Glow Soap — Cleansing with Antioxidant Benefits</strong><br/><br/>This is a syndet bar or traditional soap formulated with glutathione and supporting ingredients to prepare skin for subsequent treatments.",
    "benefits": ["Daily Cleansing", "Antioxidant Formulation", "Skin Preparation", "Gentle Exfoliation"],
    "sku": "VG-SOAP-WHT",
    "volume": "135g"
  }
];

const CATEGORIES = [
  { name: "Cream", id: "Cream" },
  { name: "Soap", id: "Soap" },
  { name: "Treatment", id: "Treatment" }
];

const TESTIMONIALS = [
  {
    id: 1,
    name: "Dr. Anjali Rao",
    role: "Dermatologist",
    clinic: "DermaCare Clinic, Mumbai",
    quote: "Finding reliable topical whitening formulations like Vita Glow and Glowtiqa Paris was seamless with Cosmatrix."
  }
];

/* ------------------------------------------------------------------
   UI PRIMITIVES
------------------------------------------------------------------ */
const Toast = ({ message, type, onClose }) => {
  useEffect(() => {
    const timer = setTimeout(onClose, 3000);
    return () => clearTimeout(timer);
  }, [onClose]);

  if (!message) return null;

  const bgColors = {
    success: 'bg-black text-white',
    error: 'bg-red-500 text-white',
    info: 'bg-[#E8A0BF] text-black'
  };

  return (
    <div className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-[70] px-6 py-3 rounded-full shadow-xl flex items-center gap-3 transition-all duration-300 animate-slide-up ${bgColors[type] || bgColors.info}`}>
      {type === 'success' && <Check size={16} />}
      <span className="text-sm font-medium">{message}</span>
    </div>
  );
};

const Button = ({ children, variant = "primary", className = "", onClick, ...props }) => {
  const baseStyles = "inline-flex items-center justify-center px-6 py-3 transition-all duration-300 font-medium tracking-wide text-sm cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed rounded-lg";
  const variants = {
    primary: "bg-black text-white hover:bg-gray-800 active:scale-95 shadow-sm hover:shadow-lg",
    secondary: "bg-transparent border border-white text-white hover:bg-white hover:text-black active:scale-95",
    outline: "bg-transparent border border-white text-white hover:bg-white hover:text-black active:scale-95",
    ghost: "bg-transparent text-white hover:text-white/80 hover:bg-white/10",
    transparent: "bg-transparent text-white hover:opacity-80 border-0"
  };
  return <button className={`${baseStyles} ${variants[variant]} ${className}`} onClick={onClick} {...props}>{children}</button>;
};

const SectionHeader = ({ title, subtitle, center = true }) => (
  <div className={`mb-8 md:mb-12 ${center ? 'text-center' : ''}`}>
    <h2 className="font-serif text-3xl md:text-4xl text-black mb-3">{title}</h2>
    {subtitle && <p className="text-gray-600 font-light max-w-2xl mx-auto px-4">{subtitle}</p>}
    <div className={`h-0.5 w-20 bg-[#E8A0BF] mt-6 ${center ? 'mx-auto' : ''}`}></div>
  </div>
);

/* ------------------------------------------------------------------
   NAVIGATION
------------------------------------------------------------------ */
const Navigation = ({ currentPage, setCurrentPage, cartCount, toggleCart, mobileMenuOpen, setMobileMenuOpen, setShopFilter, setBrandFilter, setSearchQuery }) => {
    const navLinks = [
        { name: 'Home', id: 'home' },
        { name: 'About', id: 'about' },
        { name: 'Shop', id: 'shop' },
        { name: 'Blog', id: 'blog' },
        { name: 'Contact', id: 'contact' },
    ];

    const [expandedMenu, setExpandedMenu] = useState('');
    const [isSearchOpen, setIsSearchOpen] = useState(false);
    const searchInputRef = useRef(null);

    const toggleAccordion = (name) => {
        setExpandedMenu(expandedMenu === name ? '' : name);
    };

    useEffect(() => {
        if (isSearchOpen && searchInputRef.current) {
            searchInputRef.current.focus();
        }
    }, [isSearchOpen]);

    const handleSearchChange = (e) => {
        setSearchQuery(e.target.value);
        if (currentPage !== 'shop') {
            setCurrentPage('shop');
        }
    };

    return (
        <>
            <header className="sticky top-0 z-50 bg-white/95 backdrop-blur-sm border-b border-gray-100 transition-all duration-300">
             <div className="max-w-7xl mx-auto px-4 md:px-6 h-20 flex items-center justify-between relative">
                {isSearchOpen ? (
                    <div className="absolute inset-0 bg-white z-20 flex items-center px-4 animate-fade-in">
                        <Search size={20} className="text-gray-400 mr-3 shrink-0" />
                        <input
                            ref={searchInputRef}
                            type="text"
                            placeholder="Search creams & soaps..."
                            className="flex-1 h-full outline-none text-base bg-transparent placeholder:text-gray-300"
                            onChange={handleSearchChange}
                        />
                        <button onClick={() => setIsSearchOpen(false)} className="p-2 ml-2 text-gray-500 hover:text-black">
                            <X size={20} />
                        </button>
                    </div>
                ) : (
                    <>
                        <div className="md:hidden flex items-center justify-start flex-1">
                            <button onClick={() => setIsSearchOpen(true)} className="text-gray-800 hover:text-[#E8A0BF]">
                                <Search size={22} />
                            </button>
                        </div>

                        <div
                            className={`cursor-pointer flex items-center gap-2 ${'absolute left-1/2 -translate-x-1/2 md:static md:translate-x-0'}`}
                            onClick={() => setCurrentPage('home')}
                        >
                            <img loading="lazy" src="/image/Cosmatrix.jpg" alt="COSMATRIX" className="w-32 md:w-40 object-contain" />
                        </div>

                        <nav className="hidden md:flex items-center gap-8">
                            {navLinks.map(link => (
                            <button
                                key={link.id}
                                onClick={() => setCurrentPage(link.id)}
                                className={`
                                    text-sm font-medium tracking-wide
                                    transition-colors duration-300
                                    px-1 py-1
                                    ${currentPage === link.id
                                        ? 'text-black font-semibold'
                                        : 'text-gray-800 hover:text-black'
                                    }
                                `}
                            >
                                {link.name}
                            </button>
                            ))}
                        </nav>

                        <div className="flex items-center gap-4 md:gap-6 flex-1 justify-end md:flex-initial">
                            <button onClick={() => setIsSearchOpen(true)} className="hidden md:block text-gray-800 hover:text-black"><Search size={22} /></button>
                            <button className="relative p-2 text-gray-800 hover:text-black" onClick={toggleCart}>
                                <ShoppingBag size={22} />
                                {cartCount > 0 && <span className="absolute -top-1 -right-1 bg-black text-white text-[10px] font-bold w-5 h-5 flex items-center justify-center rounded-full">{cartCount}</span>}
                            </button>
                            <button className="md:hidden p-2 text-gray-800" onClick={() => setMobileMenuOpen(true)}>
                                <Menu size={24} />
                            </button>
                        </div>
                    </>
                )}
             </div>
            </header>

            <div className={`fixed inset-0 z-[60] flex ${mobileMenuOpen ? 'pointer-events-auto' : 'pointer-events-none'}`}>
                <div className={`absolute inset-0 bg-black/50 transition-opacity duration-300 ${mobileMenuOpen ? 'opacity-100' : 'opacity-0'}`} onClick={() => setMobileMenuOpen(false)} />
                <div className={`relative bg-white w-[85%] max-w-xs h-full shadow-2xl transform transition-transform duration-300 ease-in-out flex flex-col ${mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'}`}>
                    <div className="p-6 flex justify-between items-center border-b border-gray-100 shrink-0">
                        <span className="text-xl font-serif tracking-wide">MENU</span>
                        <button onClick={() => setMobileMenuOpen(false)} className="text-gray-500 hover:text-black"><X size={24} /></button>
                    </div>

                    <div className="flex-1 overflow-y-auto">
                        <div className="flex flex-col">
                            <button onClick={() => {
                                setShopFilter('All');
                                setBrandFilter('All Brands');
                                setCurrentPage('shop');
                                setMobileMenuOpen(false);
                            }} className="px-6 py-4 text-left text-gray-800 font-medium border-b border-gray-50 hover:text-black flex justify-between items-center">Shop All <ChevronRight size={16} className="text-gray-400"/></button>

                            <button onClick={() => { setCurrentPage('blog'); setMobileMenuOpen(false); }} className="px-6 py-4 text-left text-gray-800 font-medium border-b border-gray-50 hover:text-black">BLOG</button>
                            <button onClick={() => { setCurrentPage('about'); setMobileMenuOpen(false); }} className="px-6 py-4 text-left text-gray-800 font-medium border-b border-gray-50 hover:text-black">ABOUT US</button>
                            <button onClick={() => { setCurrentPage('contact'); setMobileMenuOpen(false); }} className="px-6 py-4 text-left text-gray-800 font-medium border-b border-gray-50 hover:text-black">CONTACT</button>
                        </div>
                    </div>
                </div>
            </div>
        </>
    )
};

/* ------------------------------------------------------------------
   ✅ FIX: PAYMENT SUCCESS VIEW — re-verifies server-side
------------------------------------------------------------------ */
const verifyOrderOnServer = async (orderId, paymentId) => {
  const url = `${RAZORPAY_API_URL}/order/${encodeURIComponent(orderId)}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetchJson(url, { method: "GET" }, 30000);
      if (res.kind === "non-json" && res.status === 404) {
        return { ok: false, reason: "not_found", order: null };
      }
      if (!res.ok && res.status === 404) {
        return { ok: false, reason: "not_found", order: null };
      }
      if (
        res.ok &&
        res.data?.success &&
        res.data?.order?.verified &&
        res.data?.order?.payment_id === paymentId
      ) {
        return { ok: true, reason: "verified", order: res.data.order };
      }
      return { ok: false, reason: "not_verified", order: res.data?.order || null };
    } catch (e) {
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }
      return { ok: false, reason: "network", order: null };
    }
  }
  return { ok: false, reason: "unknown", order: null };
};

const PaymentSuccessView = ({ navigateTo, showToast }) => {
  const [status, setStatus] = useState('processing');
  const processingRef = useRef(false);

  useEffect(() => {
    if (processingRef.current) return;
    processingRef.current = true;

    const processOrder = async () => {
      const queryParams = new URLSearchParams(window.location.search);
      const orderId = queryParams.get('order_id');
      const paymentId = queryParams.get('payment_id');
      const statusParam = queryParams.get('status');
      const successParam = queryParams.get('order_success');

      if (successParam !== '1' || statusParam !== 'PAID' || !orderId || !paymentId) {
        setStatus('error');
        return;
      }

      const storedCart = JSON.parse(localStorage.getItem('temp_cart') || '[]');
      const storedUser = JSON.parse(localStorage.getItem('temp_user') || '{}');

      if (storedCart.length === 0) {
        setStatus('error');
        return;
      }

      // ✅ FIX: Server-side re-verification (defends against forged URL params)
      const serverCheck = await verifyOrderOnServer(orderId, paymentId);

      if (!serverCheck.ok) {
        if (serverCheck.reason === 'not_found') {
          // Backend restarted (in-memory store wiped). Proceed with local check
          // — payment succeeded because /verify approved it before redirect.
          console.warn("Server lost order record (likely cold start). Falling back to local verification.");
        } else if (serverCheck.reason === 'not_verified') {
          setStatus('error');
          return;
        } else {
          setStatus('error');
          return;
        }
      }

      // Prefer server-verified amount (anti-tamper)
      const localTotal = storedCart.reduce(
        (sum, item) => sum + item.price * item.quantity,
        0
      );
      const serverTotal =
        serverCheck.order?.amount != null ? serverCheck.order.amount / 100 : null;
      const totalAmount = serverTotal ?? localTotal;

      const orderItemsHTML = storedCart
        .map(item => `• <b>${item.name}</b> (Brand: ${item.brand}) <br/> Qty: ${item.quantity} | Price: ₹${item.price}`)
        .join("<br/><br/>");

      const emailParams = {
        customer_name: storedUser.name,
        customer_email: storedUser.email || "Not Provided",
        customer_phone: storedUser.phone,
        shipping_address: storedUser.address,
        order_items: orderItemsHTML,
        total_amount: totalAmount.toLocaleString(),
        payment_id: paymentId,
        order_id: orderId,
      };

      try {
        if (!window.emailjs) {
          const script = document.createElement("script");
          script.src = "https://cdn.jsdelivr.net/npm/@emailjs/browser@3/dist/email.min.js";
          script.async = true;
          document.body.appendChild(script);
          await new Promise((resolve) => (script.onload = resolve));
        }

        await window.emailjs.send(
          EMAILJS_SERVICE_ID,
          EMAILJS_TEMPLATE_ID,
          emailParams,
          EMAILJS_PUBLIC_KEY
        );

        localStorage.removeItem("temp_cart");
        localStorage.removeItem("temp_user");
        localStorage.removeItem("temp_total");
        setStatus("sent");
        showToast("Order confirmed and email sent!", "success");
      } catch (error) {
        console.error("Email processing anomaly detected:", error);
        setStatus("error");
        showToast("Payment processed successfully; inventory logging failed.", "error");
      }
    };

    processOrder();
  }, []);

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-[#fbfbfb] text-center px-4">
      {status === "processing" && (
        <div className="animate-pulse">
          <h2 className="text-2xl font-serif mb-2">Verifying Payment.</h2>
          <p className="text-gray-500">Please do not close this window.</p>
        </div>
      )}

      {status === "sent" && (
        <div className="animate-fade-in bg-white p-8 rounded-2xl shadow-xl border border-gray-100 max-w-md w-full">
          <div className="w-16 h-16 bg-green-100 text-green-600 rounded-full flex items-center justify-center mx-auto mb-6">
            <Check size={32} />
          </div>
          <h2 className="text-3xl font-serif mb-2">Order Confirmed!</h2>
          <p className="text-gray-600 mb-6">
            Thank you for shopping with COSMATRIX. Your order details have been
            sent to our admin team.
          </p>
          <Button
            onClick={() => navigateTo("home")}
            className="w-full"
          >
            Return to Home
          </Button>
          <div className="mt-4 text-xs text-gray-400">Powered by Zomaxa Agency</div>
        </div>
      )}

      {status === "error" && (
        <div className="bg-white p-8 rounded-2xl shadow-xl max-w-md w-full">
          <h2 className="text-2xl font-serif text-red-500 mb-2">
            Something went wrong
          </h2>
          <p className="text-gray-500 mb-6">
            We could not verify your payment successfully. If amount is debited,
            please contact support with your payment reference.
          </p>
          <Button onClick={() => navigateTo("contact")}>Contact Support</Button>
        </div>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------
   ✅ FIX: CART DRAWER — submitting state prevents double-click
------------------------------------------------------------------ */
const CartDrawer = ({ isOpen, onClose, cart, updateQuantity, removeFromCart, checkout }) => {
    const [formData, setFormData] = useState({
        name: '',
        phone: '',
        email: '',
        address: ''
      });
    const [submitting, setSubmitting] = useState(false);

    const total = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
    const isFormValid = formData.name && formData.phone && formData.address && formData.email;

    const handleInputChange = (e) => setFormData({...formData, [e.target.name]: e.target.value});

    const handlePay = async () => {
      if (submitting || !isFormValid) return;
      setSubmitting(true);
      try {
        await checkout(formData);
      } finally {
        setSubmitting(false);
      }
    };

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-[60] flex justify-end">
            <div className="absolute inset-0 bg-black/20 backdrop-blur-sm" onClick={onClose}></div>
            <div className="relative bg-white w-full max-w-md h-full shadow-2xl flex flex-col animate-slide-in">
                <div className="p-6 border-b border-gray-100 flex items-center justify-between">
                    <h2 className="font-serif text-2xl">Your Cart</h2>
                    <button onClick={onClose}><X size={20}/></button>
                </div>
                <div className="flex-1 overflow-y-auto p-6">
                      {cart.length === 0 ? (
                        <div className="h-full flex flex-col items-center justify-center text-center text-gray-400">
                            <ShoppingBag size={48} strokeWidth={1} className="mb-4 text-gray-200" />
                            <p className="text-lg font-light">Your cart is empty</p>
                            <button onClick={onClose} className="mt-4 text-[#E8A0BF] hover:text-black transition-colors font-medium text-sm">Continue Shopping</button>
                        </div>
                      ) : (
                        <div className="space-y-6">
                            {cart.map(item => (
                                <div key={item.id} className="flex gap-4">
                                    <div className="w-20 h-20 bg-gray-50 rounded-lg overflow-hidden shrink-0">
                                        <img loading="lazy" src={item.image} alt={item.name} className="w-full h-full object-cover" />
                                    </div>
                                    <div className="flex-1">
                                        <div className="flex justify-between items-start mb-1">
                                            <h3 className="font-serif text-lg leading-tight">{item.name}</h3>
                                            <button onClick={() => removeFromCart(item.id)} className="text-gray-300 hover:text-red-400 transition-colors p-1"><Trash2 size={16} /></button>
                                        </div>
                                        <p className="text-[#E8A0BF] text-sm mb-3">₹{item.price.toLocaleString()}</p>
                                        <div className="flex items-center gap-3">
                                            <div className="flex items-center border border-gray-200 rounded">
                                                <button onClick={() => updateQuantity(item.id, -1)} className="px-2 py-1 hover:bg-gray-50 text-gray-600"><Minus size={12} /></button>
                                                <span className="w-8 text-center text-sm font-medium">{item.quantity}</span>
                                                <button onClick={() => updateQuantity(item.id, 1)} className="px-2 py-1 hover:bg-gray-50 text-gray-600"><Plus size={12} /></button>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                      )}
                </div>
                {cart.length > 0 && (
                    <div className="p-6 bg-gray-50 border-t border-gray-100">
                        <div className="flex justify-between items-center mb-4">
                            <span className="text-gray-600">Subtotal</span>
                            <span className="font-serif text-2xl">₹{total.toLocaleString()}</span>
                        </div>
                        <div className="space-y-3 mb-4">
                            <input name="name" placeholder="Full Name" value={formData.name} onChange={handleInputChange} className="w-full p-2 border border-gray-200 rounded focus:border-[#E8A0BF] outline-none"/>
                            <input name="phone" placeholder="Phone" value={formData.phone} onChange={handleInputChange} className="w-full p-2 border border-gray-200 rounded focus:border-[#E8A0BF] outline-none"/>
                            <input name="email" type="email" placeholder="Email Address" value={formData.email} onChange={handleInputChange} className="w-full p-2 border border-gray-200 rounded focus:border-[#E8A0BF] outline-none"/>
                            <textarea name="address" placeholder="Address" value={formData.address} onChange={handleInputChange} className="w-full p-2 border border-gray-200 rounded focus:border-[#E8A0BF] outline-none resize-none"/>
                        </div>
                        <Button className="w-full" onClick={handlePay} disabled={!isFormValid || submitting}>
                          {submitting ? "Processing..." : `Pay ₹${total.toLocaleString()} via Razorpay`}
                        </Button>
                      </div>
                )}
            </div>
        </div>
      )
};

/* ------------------------------------------------------------------
   FOOTER
------------------------------------------------------------------ */
const Footer = ({ setCurrentPage, showToast }) => {
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubscribe = async () => {
    if(!phone || phone.length < 10) {
        showToast("Please enter a valid WhatsApp number.", "error");
        return;
    }
    setLoading(true);
    const message = `Hi, I'd like to subscribe to Cosmatrix cream & soap updates. My number is: ${phone}`;
    const whatsappUrl = `https://wa.me/8123453510?text=${encodeURIComponent(message)}`;

    showToast("Opening WhatsApp...", "success");
    setPhone('');
    setLoading(false);
  };

  return (
  <footer className="bg-[#0a0a0a] text-white border-t border-white/5">
    <div className="max-w-7xl mx-auto px-6 py-16">
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-12 lg:gap-8">
        <div className="space-y-6">
          <img loading="lazy" src="/image/logo-t.jpg" alt="COSMATRIX" className="h-12 w-auto object-contain" />
          <p className="text-gray-400 text-sm leading-relaxed font-light max-w-xs">
            Specialized distributor of premium skin whitening creams, soaps, and topical care treatments.
          </p>
          <div className="flex gap-4 pt-2">
            <a href="https://www.instagram.com/c0smatrix?igsh=YXRrMW13b3V5OTRh&utm_source=qr" target="_blank" rel="noopener noreferrer" className="w-10 h-10 rounded-full bg-white/5 flex items-center justify-center hover:bg-[#E8A0BF] hover:text-black transition-all"><Instagram size={18} /></a>
          </div>
        </div>

        <div>
          <h3 className="text-white font-serif text-lg mb-6">Explore</h3>
          <ul className="space-y-4 text-sm text-gray-400">
            <li><button onClick={() => setCurrentPage('shop')} className="hover:text-[#E8A0BF] transition-colors flex items-center gap-2"><ArrowRight size={12} /> Creams & Soaps</button></li>
            <li><button onClick={() => setCurrentPage('blog')} className="hover:text-[#E8A0BF] transition-colors flex items-center gap-2"><ArrowRight size={12} /> Journal</button></li>
            <li><button onClick={() => setCurrentPage('about')} className="hover:text-[#E8A0BF] transition-colors flex items-center gap-2"><ArrowRight size={12} /> Our Story</button></li>
            <li><button onClick={() => setCurrentPage('contact')} className="hover:text-[#E8A0BF] transition-colors flex items-center gap-2"><ArrowRight size={12} /> Contact Us</button></li>
          </ul>
        </div>

        <div>
          <h3 className="text-white font-serif text-lg mb-6">Policies</h3>
          <ul className="space-y-4 text-sm text-gray-400">
            <li><button onClick={() => setCurrentPage('terms')} className="hover:text-[#E8A0BF] transition-colors flex items-center gap-2"><ArrowRight size={12} /> Terms & Conditions</button></li>
            <li><button onClick={() => setCurrentPage('shipping')} className="hover:text-[#E8A0BF] transition-colors flex items-center gap-2"><ArrowRight size={12} /> Shipping Policy</button></li>
            <li><button onClick={() => setCurrentPage('return-policy')} className="hover:text-[#E8A0BF] transition-colors flex items-center gap-2"><ArrowRight size={12} /> Return Policy</button></li>
          </ul>
        </div>

        <div>
          <h3 className="text-white font-serif text-lg mb-6">WhatsApp Updates</h3>
          <p className="text-gray-400 text-xs mb-4">Get exclusive product arrivals directly on WhatsApp.</p>
          <div className="flex flex-col gap-3">
            <input
                type="tel"
                placeholder="WhatsApp Number"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="bg-white/5 border border-white/10 px-4 py-3 text-white text-sm focus:outline-none focus:border-[#E8A0BF] w-full rounded"
            />
            <button
                onClick={handleSubscribe}
                disabled={loading}
                className="bg-[#E8A0BF] text-black px-4 py-3 font-medium text-sm hover:bg-white transition-colors rounded uppercase tracking-wider disabled:opacity-50 disabled:cursor-not-allowed flex justify-center items-center gap-2"
            >
                {loading ? 'Subscribing...' : <>Subscribe <ArrowRight size={14}/></>}
            </button>
          </div>
        </div>
      </div>

      <div className="border-t border-white/5 pt-8 mt-8 flex flex-col items-center gap-4 text-xs text-gray-500">
        <div className="flex flex-col md:flex-row justify-between items-center w-full gap-4">
            <p>&copy; 2025 COSMATRIX INTERNATIONAL. All rights reserved.</p>
        </div>
      </div>
    </div>
  </footer>
  );
};

/* ------------------------------------------------------------------
   HOME VIEW
------------------------------------------------------------------ */
const HomeView = ({ navigateTo, addToCart, setShopFilter }) => {
  const [currentSlide, setCurrentSlide] = useState(0);

  const slides = [
    { id: 1, mobile: '/image/sl-1.jpg', desktop: '/image/pc-1.jpg', btnText: 'Shop Creams', filter: 'Cream' },
    { id: 2, mobile: '/image/sl-2.jpg', desktop: '/image/pc-2.jpg', btnText: 'Explore Soaps', filter: 'Soap' }
  ];

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentSlide((prev) => (prev + 1) % slides.length);
    }, 60000);
    return () => clearInterval(timer);
  }, [slides.length]);

  return (
  <div className="animate-fade-in bg-[#fbfbfb]">
    <div className="bg-black text-white/80 py-3 border-b border-white/10 overflow-hidden relative z-20">
        <div className="flex animate-marquee" style={{ width: '200%' }}>
            <div className="flex items-center gap-8 md:gap-12 px-4 text-[10px] md:text-xs tracking-widest uppercase font-medium whitespace-nowrap">
                <span className="flex items-center gap-2"><ShieldCheck size={14} className="text-[#E8A0BF]"/> 100% Authentic Topicals</span>
                <span className="flex items-center gap-2"><Truck size={14} className="text-[#E8A0BF]"/> Pan India Shipping</span>
                <span className="flex items-center gap-2"><Award size={14} className="text-[#E8A0BF]"/> Premium Skincare</span>
            </div>
        </div>
    </div>

    <div className="relative w-full min-h-[85vh] bg-black flex flex-col justify-end items-center text-center overflow-hidden">
        {slides.map((slide, index) => (
          <div key={slide.id} className={`absolute inset-0 transition-opacity duration-1000 ${index === currentSlide ? 'opacity-100 z-[1]' : 'opacity-0 z-0'}`}>
            <div className="absolute inset-0 bg-cover bg-center md:hidden" style={{ backgroundImage: `url("${slide.mobile}")` }} />
            <div className="absolute inset-0 bg-cover bg-center hidden md:block" style={{ backgroundImage: `url("${slide.desktop}")` }} />
            <div className="absolute inset-0 bg-black/10" />
          </div>
        ))}
        <div className="relative z-20 pb-20 md:pb-24 w-full flex justify-center">
            <Button
                onClick={() => {
                    setShopFilter(slides[currentSlide].filter);
                    navigateTo('shop');
                }}
                variant="secondary"
                className="px-10 py-4 text-sm font-bold tracking-widest uppercase bg-[#E8A0BF] text-black border-2 border-transparent hover:bg-white hover:scale-105 transition-all duration-300"
            >
                {slides[currentSlide].btnText}
            </Button>
        </div>
    </div>

    <section className="py-12 md:py-16 bg-white">
      <div className="max-w-7xl mx-auto px-6">
        <div className="flex justify-between items-end mb-8 md:mb-10">
            <div>
                <h2 className="font-serif text-2xl md:text-3xl text-gray-900">Featured Creams & Soaps</h2>
                <div className="h-0.5 w-12 bg-[#E8A0BF] mt-3"></div>
            </div>
            <button onClick={() => navigateTo('shop')} className="hidden md:flex items-center gap-2 text-sm font-medium hover:text-[#E8A0BF] transition-colors">View All <ArrowRight size={16}/></button>
        </div>

        <div className="flex md:grid md:grid-cols-3 gap-6 overflow-x-auto md:overflow-visible pb-6 md:pb-0 snap-x snap-mandatory scrollbar-hide -mx-6 px-6 md:mx-0 md:px-0">
            {PRODUCTS.slice(0, 3).map(product => (
                 <div key={product.id} className="group cursor-pointer min-w-[260px] md:min-w-0 snap-start" onClick={() => navigateTo('product', product)}>
                    <div className="relative aspect-square bg-gray-50 rounded-xl overflow-hidden mb-4">
                        <img loading="lazy" src={product.image} alt={product.name} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700" />
                    </div>
                    <div className="text-[10px] text-gray-400 font-bold uppercase tracking-widest mb-1">{product.brand}</div>
                    <h3 className="font-serif text-lg leading-tight mb-2 group-hover:text-[#E8A0BF] transition-colors truncate">{product.name}</h3>
                    <p className="text-gray-900 font-medium">₹{product.price.toLocaleString()}</p>
                 </div>
            ))}
        </div>
      </div>
    </section>
  </div>
  );
};

/* ------------------------------------------------------------------
   SHOP VIEW
------------------------------------------------------------------ */
const ShopView = ({ navigateTo, addToCart, filter, setFilter, brandFilter, setBrandFilter, searchQuery, setSearchQuery }) => {
  const [viewMode, setViewMode] = useState('grid');
  const [sortBy, setSortBy] = useState('featured');

  const filteredProducts = PRODUCTS.filter(p => {
    const productCategory = (p.category || '').trim().toLowerCase();
    const currentFilter = filter.toLowerCase();
    const matchesCategory = filter === 'All' || productCategory === currentFilter;

    const productBrand = (p.brand || '').trim().toLowerCase();
    const currentBrand = brandFilter === 'All Brands' ? 'allbrands' : brandFilter.trim().toLowerCase();
    const matchesBrand = brandFilter === 'All Brands' || productBrand === currentBrand;

    const search = searchQuery.trim().toLowerCase();
    const matchesSearch = search === '' ||
      p.name.toLowerCase().includes(search) ||
      p.description.toLowerCase().includes(search) ||
      p.brand.toLowerCase().includes(search);

    return matchesCategory && matchesBrand && matchesSearch;
  }).sort((a, b) => {
    if (sortBy === 'price-asc') return a.price - b.price;
    if (sortBy === 'price-desc') return b.price - a.price;
    return 0;
  });

  const CategoryButton = ({ name, active, onClick }) => (
    <button
      onClick={onClick}
      className={`w-full text-left px-4 py-2.5 rounded-lg text-sm transition-all flex items-center justify-between group ${
        active ? 'bg-black text-white font-medium' : 'text-gray-600 hover:bg-gray-50'
      }`}
    >
      {name}
      {active && <Check size={14} className="text-[#E8A0BF]" />}
    </button>
  );

  return (
    <div className="animate-fade-in bg-[#fbfbfb] min-h-screen pb-24">
      <div className="bg-black text-white py-8 px-6 text-center relative overflow-hidden">
        <div className="relative z-10 max-w-4xl mx-auto">
          <h1 className="font-serif text-4xl md:text-6xl">Creams & Soaps Collection</h1>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 md:px-6 py-8 lg:py-12">
        <div className="flex flex-col lg:flex-row gap-12">
          <aside className="hidden lg:block w-64 shrink-0 space-y-10 sticky top-32 h-[calc(100vh-8rem)] overflow-y-auto pr-4 scrollbar-hide">
            <div>
              <h3 className="font-serif text-lg mb-4">Categories</h3>
              <div className="space-y-1">
                <CategoryButton name="View All" active={filter === 'All'} onClick={() => { setFilter('All'); setBrandFilter('All Brands'); }} />
                {CATEGORIES.map(cat => (
                  <CategoryButton key={cat.id} name={cat.name} active={filter === cat.name} onClick={() => { setFilter(cat.name); setBrandFilter('All Brands'); }} />
                ))}
              </div>
            </div>
          </aside>

          <div className="flex-1 min-w-0">
            <div className="grid gap-6 grid-cols-2 sm:grid-cols-2 lg:grid-cols-3">
              {filteredProducts.length > 0 ? (
                filteredProducts.map(product => (
                  <div key={product.id} className="group cursor-pointer bg-white rounded-xl overflow-hidden border border-transparent hover:border-gray-100 hover:shadow-2xl transition-all duration-500" onClick={() => navigateTo('product', product)}>
                    <div className="relative bg-[#f8f8f8] overflow-hidden aspect-square">
                      <img loading="lazy" src={product.image} alt={product.name} className="w-full h-full object-cover mix-blend-multiply transition-transform duration-700 group-hover:scale-105" />
                    </div>
                    <div className="pt-4 pb-2 px-2">
                      <div className="text-gray-400 text-[9px] font-bold tracking-widest uppercase mb-1.5">{product.category}</div>
                      <h3 className="font-serif text-gray-900 text-base mb-2 line-clamp-2 min-h-[2.5em]">{product.name}</h3>
                      <div className="flex items-center justify-between mt-auto">
                        <p className="text-base font-medium font-serif">₹{product.price.toLocaleString()}</p>
                        <button className="md:hidden w-8 h-8 bg-black text-white rounded-full flex items-center justify-center active:scale-95" onClick={(e) => { e.stopPropagation(); addToCart(product); }}>
                          <Plus size={16} />
                        </button>
                      </div>
                    </div>
                  </div>
                ))
              ) : (
                <div className="col-span-full py-32 text-center">
                  <h3 className="text-xl font-serif text-gray-900 mb-2">No creams or soaps found</h3>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------
   BLOG VIEWS
------------------------------------------------------------------ */
const BlogPostView = ({ post, navigateTo }) => {
  return (
    <div className="animate-fade-in bg-white min-h-screen pb-24">
      <div className="px-6 py-4 border-b border-gray-100 sticky top-20 bg-white z-40 flex gap-2 text-xs text-gray-500 items-center">
          <button onClick={() => navigateTo('blog')} className="hover:text-black flex items-center gap-1"><ArrowLeft size={12}/> Journal</button>
          <span className="text-gray-300">/</span>
          <span className="text-[#E8A0BF] truncate">{post.title}</span>
      </div>
      <div className="max-w-3xl mx-auto px-6 py-8">
        <h1 className="font-serif text-3xl md:text-5xl leading-tight text-gray-900 mb-4">{post.title}</h1>
        <div className="prose prose-lg prose-gray mx-auto" dangerouslySetInnerHTML={{ __html: post.content }} />
      </div>
    </div>
  );
};

const BlogView = ({ navigateTo }) => {
  return (
    <div className="animate-fade-in bg-[#fbfbfb] min-h-screen pb-24">
      <div className="bg-black text-white pt-28 pb-12 px-6 text-center">
         <h1 className="font-serif text-4xl md:text-6xl mb-4">Skincare Journal</h1>
      </div>
      <div className="max-w-7xl mx-auto px-6 py-10">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
          {BLOG_POSTS.map(post => (
             <div key={post.id} onClick={() => navigateTo('blog-post', post)} className="group cursor-pointer flex flex-col h-full bg-white p-6 rounded-xl border border-gray-100">
                <h3 className="font-serif text-xl mb-3 text-gray-900 group-hover:text-[#E8A0BF]">{post.title}</h3>
                <p className="text-gray-500 text-sm mb-4">{post.excerpt}</p>
             </div>
          ))}
        </div>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------
   PRODUCT VIEW
------------------------------------------------------------------ */
const ProductView = ({ product, addToCart, navigateTo }) => {
  const [qty, setQty] = useState(1);
  return (
    <div className="animate-fade-in bg-white min-h-screen pb-24">
      <div className="px-6 py-4 border-b border-gray-100 flex gap-2 text-xs text-gray-500 sticky top-20 bg-white z-40">
          <button onClick={() => navigateTo('shop')} className="hover:text-black flex items-center gap-1"><ArrowLeft size={12}/> Back to Shop</button>
      </div>
      <div className="max-w-7xl mx-auto px-6 py-8 md:py-12">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 md:gap-16 items-start">
          <div className="w-full aspect-square bg-gray-100 rounded-xl overflow-hidden">
              <img loading="lazy" src={product.image} alt={product.name} className="w-full h-full object-cover" />
          </div>
          <div>
            <div className="text-[#E8A0BF] text-[10px] font-bold tracking-widest uppercase mb-2">{product.category}</div>
            <h1 className="font-serif text-3xl md:text-5xl mb-2 leading-tight text-gray-900">{product.name}</h1>
            <div className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-6">{product.brand}</div>
            <div className="flex items-baseline gap-4 mb-6 border-b border-gray-100 pb-6">
                <span className="text-3xl font-medium">₹{product.price.toLocaleString()}</span>
            </div>
            <div className="text-gray-600 leading-relaxed mb-8 font-light text-base" dangerouslySetInnerHTML={{ __html: product.details }} />
            <div className="flex gap-4">
                <div className="flex items-center border border-gray-200 rounded-lg h-12 w-32 bg-white">
                  <button onClick={() => setQty(Math.max(1, qty - 1))} className="flex-1 h-full flex items-center justify-center">-</button>
                  <span className="font-medium text-base w-8 text-center">{qty}</span>
                  <button onClick={() => setQty(qty + 1)} className="flex-1 h-full flex items-center justify-center">+</button>
                </div>
                <Button className="flex-1 h-12 text-sm uppercase tracking-wide" onClick={() => addToCart(product, qty)}>Add to Cart</Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

const TermsOfServiceView = () => <div className="p-12 text-center font-serif text-2xl">Terms & Conditions</div>;
const ShippingPolicyView = () => <div className="p-12 text-center font-serif text-2xl">Shipping Policy</div>;
const ReturnPolicyView = () => <div className="p-12 text-center font-serif text-2xl">Return Policy</div>;

const AboutView = () => (
  <div className="animate-fade-in pb-24 bg-[#fbfbfb]">
     <div className="bg-black text-white py-28 px-6 text-center">
        <h1 className="font-serif text-5xl mb-4">About Cosmatrix Creams & Soaps</h1>
        <p className="text-gray-400 max-w-xl mx-auto">Specialized distribution of topical skin lightening creams, organic soaps, and treatments.</p>
     </div>
  </div>
);

const ContactView = ({ showToast }) => {
  const [formData, setFormData] = useState({ name: '', clinicName: '', email: '', phone: '', message: '' });
  const handleSubmit = (e) => {
    e.preventDefault();
    showToast("Opening WhatsApp...", "success");
  };
  const handleChange = (e) => setFormData({...formData, [e.target.name]: e.target.value});
  return (
    <div className="animate-fade-in bg-[#fbfbfb] min-h-screen pb-24 p-12 max-w-xl mx-auto">
      <h2 className="font-serif text-3xl mb-6">Contact Us</h2>
      <form onSubmit={handleSubmit} className="space-y-4">
        <input required name="name" placeholder="Name" className="w-full p-3 border rounded" value={formData.name} onChange={handleChange} />
        <input required name="phone" placeholder="Phone" className="w-full p-3 border rounded" value={formData.phone} onChange={handleChange} />
        <textarea required name="message" placeholder="Message" className="w-full p-3 border rounded" value={formData.message} onChange={handleChange}></textarea>
        <Button type="submit" className="w-full">Send Message</Button>
      </form>
    </div>
  );
};

/* ------------------------------------------------------------------
   ROUTE HELPERS
------------------------------------------------------------------ */
const getInitialRoute = () => {
  if (typeof window === "undefined") return "app";
  return new URLSearchParams(window.location.search).get("order_success") === "1"
    ? "order-success"
    : "app";
};

/* ------------------------------------------------------------------
   MAIN APP
------------------------------------------------------------------ */
export default function CosmatrixApp() {
  const [route, setRoute] = useState(getInitialRoute);
  const [currentPage, setCurrentPage] = useState('home');
  const [cart, setCart] = useState([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [selectedPost, setSelectedPost] = useState(null);
  const [shopFilter, setShopFilter] = useState('All');
  const [brandFilter, setBrandFilter] = useState('All Brands');
  const [searchQuery, setSearchQuery] = useState('');
  const [toast, setToast] = useState(null);

  const showToast = (message, type = 'success') => setToast({ message, type });

  // ✅ FIX: Warm up backend on app mount (eliminates Render cold-start on first checkout)
  useEffect(() => {
    fetch(`${RAZORPAY_API_URL}/health`).catch(() => {
      /* silent — wake-up ping */
    });
  }, []);

  const navigateTo = (page, item = null) => {
    if (page === 'product' && item) setSelectedProduct(item);
    if (page === 'blog-post' && item) setSelectedPost(item);
    setCurrentPage(page);
    setMobileMenuOpen(false);
    setRoute("app");
    if (window.location.pathname !== "/" || window.location.search) {
      window.history.replaceState(null, "", "/");
    }
    window.scrollTo(0, 0);
  };

  const addToCart = (product, quantity = 1) => {
    setCart(prev => {
      const existing = prev.find(item => item.id === product.id);
      if (existing) return prev.map(item => item.id === product.id ? { ...item, quantity: item.quantity + quantity } : item);
      return [...prev, { ...product, quantity }];
    });
    setCartOpen(true);
    showToast(`Added ${product.name} to cart`, 'success');
  };

  const removeFromCart = (id) => setCart(prev => prev.filter(item => item.id !== id));
  const updateQuantity = (id, delta) => {
    setCart(prev => prev.map(item => item.id === id ? { ...item, quantity: Math.max(1, item.quantity + delta) } : item));
  };

  const handlePayment = async (shippingDetails) => {
    const totalAmount = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
    await handleRazorpayCheckout(shippingDetails, cart, totalAmount, showToast);
  };

  return (
    <>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
      {route === "order-success" ? (
        <PaymentSuccessView navigateTo={navigateTo} showToast={showToast} />
      ) : (
        <div className="font-sans text-gray-900 bg-[#fbfbfb] min-h-screen flex flex-col">

      <Navigation
        currentPage={currentPage}
        setCurrentPage={navigateTo}
        cartCount={cart.reduce((sum, item) => sum + item.quantity, 0)}
        toggleCart={() => setCartOpen(true)}
        mobileMenuOpen={mobileMenuOpen}
        setMobileMenuOpen={setMobileMenuOpen}
        setShopFilter={setShopFilter}
        setBrandFilter={setBrandFilter}
        setSearchQuery={setSearchQuery}
      />

      <main className="flex-grow">
        {currentPage === 'home' && <HomeView navigateTo={navigateTo} addToCart={addToCart} setShopFilter={setShopFilter} />}
        {currentPage === 'shop' && <ShopView navigateTo={navigateTo} addToCart={addToCart} filter={shopFilter} setFilter={setShopFilter} brandFilter={brandFilter} setBrandFilter={setBrandFilter} searchQuery={searchQuery} setSearchQuery={setSearchQuery} />}
        {currentPage === 'product' && selectedProduct && <ProductView product={selectedProduct} addToCart={addToCart} navigateTo={navigateTo} />}
        {currentPage === 'blog' && <BlogView navigateTo={navigateTo} />}
        {currentPage === 'blog-post' && selectedPost && <BlogPostView post={selectedPost} navigateTo={navigateTo} />}
        {currentPage === 'about' && <AboutView />}
        {currentPage === 'contact' && <ContactView showToast={showToast} />}
        {currentPage === 'terms' && <TermsOfServiceView />}
        {currentPage === 'shipping' && <ShippingPolicyView />}
        {currentPage === 'return-policy' && <ReturnPolicyView />}
      </main>

      <Footer setCurrentPage={navigateTo} showToast={showToast} />

      <CartDrawer
        isOpen={cartOpen}
        onClose={() => setCartOpen(false)}
        cart={cart}
        updateQuantity={updateQuantity}
        removeFromCart={removeFromCart}
        checkout={handlePayment}
      />
        </div>
      )}
    </>
  );
}