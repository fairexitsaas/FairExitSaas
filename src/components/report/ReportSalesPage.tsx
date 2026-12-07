"use client";

import React, { useState, useEffect, useRef } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ReportInputs,
  getReportInputs,
  saveReportInputs,
  defaultMockReportInputs,
  defaultMockUSReportInputs,
  isUSState,
  detectIsUS,
} from "@/lib/report-storage";
import { resolveDocumentOfferFromFacts } from "@/lib/payments";
import { formatDurationForMeta } from "@/lib/duration";
import { formatCourtDollarRangeK, formatCourtMonthsRange, normalizeDuplicateRangeText } from "@/lib/court-range";
import { fairexit } from "@/lib/api/fairexit";
import {
  ApplePayBadge,
  GooglePayBadge,
  VisaBadge,
  MastercardBadge,
  AmexBadge,
  InteracBadge,
} from "./PaymentBadges";
import ReportVideoModal from "./ReportVideoModal";
import ReportVideoPlayer from "./ReportVideoPlayer";
import AskLawyerModal from "@/components/dialogs/AskLawyerModal";
import TermsConditionsModal from "@/components/dialogs/TermsConditionsModal";
import CheckoutDialog from "@/components/dialogs/CheckoutDialog";

interface ReportSalesPageProps {
  caseId?: string | null;
  cs?: any;
  cfg?: any;
  country?: string;
  onPaySuccess?: (newCaseId?: string) => void;
}

const US_STATE_SET = new Set([
  "Alabama", "Alaska", "Arizona", "Arkansas", "California", "Colorado", "Connecticut",
  "Delaware", "Florida", "Georgia", "Hawaii", "Idaho", "Illinois", "Indiana", "Iowa",
  "Kansas", "Kentucky", "Louisiana", "Maine", "Maryland", "Massachusetts", "Michigan",
  "Minnesota", "Mississippi", "Missouri", "Montana", "Nebraska", "Nevada", "New Hampshire",
  "New Jersey", "New Mexico", "New York", "North Carolina", "North Dakota", "Ohio",
  "Oklahoma", "Oregon", "Pennsylvania", "Rhode Island", "South Carolina", "South Dakota",
  "Tennessee", "Texas", "Utah", "Vermont", "Virginia", "Washington", "West Virginia",
  "Wisconsin", "Wyoming"
]);

export default function ReportSalesPage({
  caseId,
  cs,
  cfg,
  country,
  onPaySuccess,
}: ReportSalesPageProps) {
  const router = useRouter();
  const [data, setData] = useState<ReportInputs>(() => {
    if (typeof window !== "undefined") {
      const stored = getReportInputs();
      if (stored && (stored.country || stored.state || stored.province)) {
        return stored;
      }
    }
    return country === "US" ? defaultMockUSReportInputs : defaultMockReportInputs;
  });
  const explainEach = true;
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [videoModalOpen, setVideoModalOpen] = useState(false);
  const [lawyerModalOpen, setLawyerModalOpen] = useState(false);
  const [termsModalOpen, setTermsModalOpen] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [checkoutDialogOpen, setCheckoutDialogOpen] = useState(false);

  // Payment mode resolution: unresolved ('loading' | null) until authoritative runtime config is available
  const [configData, setConfigData] = useState<any>(() => {
    if (cfg?.payments?.mode === "mock" || cfg?.payments?.mode === "live") {
      return cfg;
    }
    return null;
  });
  const [isConfigLoading, setIsConfigLoading] = useState<boolean>(() => {
    return !(cfg?.payments?.mode === "mock" || cfg?.payments?.mode === "live");
  });
  const [configError, setConfigError] = useState<string>("");

  useEffect(() => {
    // If valid mode is already provided via prop, use it as authoritative
    if (cfg?.payments?.mode === "mock" || cfg?.payments?.mode === "live") {
      setConfigData(cfg);
      setIsConfigLoading(false);
      setConfigError("");
      return;
    }

    // Otherwise, fetch authoritative runtime config from backend /config
    let isCancelled = false;
    setIsConfigLoading(true);

    fairexit
      .config()
      .then((res) => {
        if (isCancelled) return;
        const mode = res?.payments?.mode;
        if (mode === "mock" || mode === "live") {
          setConfigData(res);
          setIsConfigLoading(false);
          setConfigError("");
        } else {
          // Fallback to existing PAYMENTS_MODE env variable only if valid
          const envFallback = process.env.PAYMENTS_MODE;
          if (envFallback === "mock" || envFallback === "live") {
            setConfigData({ payments: { mode: envFallback } });
            setIsConfigLoading(false);
            setConfigError("");
          } else {
            // Unresolved mode: do NOT silently default to mock!
            setConfigData(null);
            setIsConfigLoading(false);
            setConfigError("Payment configuration is unavailable. Please refresh the page to continue.");
          }
        }
      })
      .catch(() => {
        if (isCancelled) return;
        // On network/API failure, attempt fallback to existing PAYMENTS_MODE env variable if valid
        const envFallback = process.env.PAYMENTS_MODE;
        if (envFallback === "mock" || envFallback === "live") {
          setConfigData({ payments: { mode: envFallback } });
          setIsConfigLoading(false);
          setConfigError("");
        } else {
          // Unresolved mode: do NOT silently default to mock!
          setConfigData(null);
          setIsConfigLoading(false);
          setConfigError("Unable to load payment configuration. Please refresh the page to try again.");
        }
      });

    return () => {
      isCancelled = true;
    };
  }, [cfg]);

  // Authoritative payment mode: null when unresolved
  const rawMode = configData?.payments?.mode;
  const paymentMode: "mock" | "live" | null =
    rawMode === "mock" || rawMode === "live"
      ? rawMode
      : (process.env.PAYMENTS_MODE === "mock" || process.env.PAYMENTS_MODE === "live"
        ? process.env.PAYMENTS_MODE
        : null);

  const isPaymentModeResolved = paymentMode !== null;
  const isMockPayment = paymentMode === "mock";

  // Country detection: check explicit prop, cs object, jurisdiction, stored inputs, or URL params
  const isUS = detectIsUS({
    country,
    cs,
    data,
  });
  const isCanada = !isUS;

  // Checkout form state
  const [email, setEmail] = useState(() => data.email || cs?.email || "");
  const [subscribeNews, setSubscribeNews] = useState(true);
  const [isPaying, setIsPaying] = useState(false);
  const [payError, setPayError] = useState("");
  const [isCanceled, setIsCanceled] = useState(false);
  const [offerSplit, setOfferSplit] = useState<{ paidEitherWay: number; conditionalAdded: number; ifSigned: number } | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get("canceled") === "true") {
        setIsCanceled(true);
      }
    }
  }, []);

  // FAQ Accordion states
  const [openFaq, setOpenFaq] = useState<Record<number, boolean>>({});

  const emailInputRef = useRef<HTMLInputElement>(null);
  const checkoutRef = useRef<HTMLDivElement>(null);

  // Sync inputs from cs or storage
  useEffect(() => {
    const stored = getReportInputs();
    if (cs) {
      const freeRes = cs.freeResult || {};
      const jurisdiction = cs.jurisdiction || {};
      const isCaseUS = detectIsUS({
        country,
        cs,
        data: stored,
      });

      const facts = cs.extractedFacts || cs.call_a?.facts || [];
      const hasExtractedDocs = Boolean(
        cs.hasExtractedDocs ||
        facts.length > 0 ||
        stored.documentsExtracted
      );

      const fOffer = facts.find((f: any) => f.key === "offer_amount");
      const docOfferResolved = resolveDocumentOfferFromFacts(facts);
      if (docOfferResolved.hasConditionalSplit && docOfferResolved.paidEitherWay !== null && docOfferResolved.ifSigned !== null) {
        setOfferSplit({
          paidEitherWay: docOfferResolved.paidEitherWay,
          conditionalAdded: docOfferResolved.conditionalAdded,
          ifSigned: docOfferResolved.ifSigned,
        });
      }
      const fSignBy = facts.find((f: any) => f.key === "sign_by");
      const fDays = facts.find((f: any) => f.key === "days_to_decide");
      const fRelease = facts.find((f: any) => f.key === "release_required");

      let extractedOffer: number | undefined = undefined;
      if (docOfferResolved.amount !== null && docOfferResolved.amount > 0) {
        extractedOffer = docOfferResolved.amount;
      } else if (fOffer?.value) {
        const parsed = typeof fOffer.value === "number" ? fOffer.value : parseFloat(String(fOffer.value).replace(/[^0-9.]/g, ""));
        if (parsed > 0) extractedOffer = parsed;
      }

      let extractedSignBy: string | undefined = undefined;
      if (fSignBy?.value) {
        extractedSignBy = String(fSignBy.value);
      } else if (fDays?.value) {
        extractedSignBy = `${fDays.value} days to decide`;
      }

      const resolvedOffer =
        extractedOffer !== undefined
          ? extractedOffer
          : (cs.offerAmount !== undefined
              ? cs.offerAmount
              : (stored.offer !== undefined ? stored.offer : undefined));

      const resolvedSignBy =
        extractedSignBy !== undefined
          ? extractedSignBy
          : (stored.signByDays || undefined);

      const resolvedRelease =
        fRelease?.value !== undefined
          ? String(fRelease.value)
          : (stored.releaseRequired || undefined);

      const updated: ReportInputs = {
        ...stored,
        country: isCaseUS ? "US" : "CA",
        email: cs.email || stored.email || "",
        province: isCaseUS ? (cs.region || stored.state || stored.province || "US-CA") : (cs.region || stored.province || "ON"),
        provinceName: jurisdiction.name || (isCaseUS ? (stored.state || "California") : (stored.provinceName || "Ontario")),
        state: isCaseUS ? (jurisdiction.name || cs.region || stored.state || "California") : undefined,
        offer: resolvedOffer,
        signByDays: resolvedSignBy,
        releaseRequired: resolvedRelease,
        daysToDecide: fDays?.value ? (fDays.value as number | string) : stored.daysToDecide,
        documentsExtracted: hasExtractedDocs,
        salary: cs.annualSalary !== undefined ? cs.annualSalary : stored.salary,
        years: cs.tenureYears !== undefined ? cs.tenureYears : (cs.answers?.years !== undefined ? cs.answers.years : stored.years),
        yearsWhole: (cs.tenureYears !== undefined || cs.answers?.years !== undefined)
          ? cs.answers?.yearsWhole
          : stored.yearsWhole,
        months: (cs.tenureYears !== undefined || cs.answers?.years !== undefined)
          ? cs.answers?.months
          : stored.months,
        yearsText: (cs.tenureYears !== undefined || cs.answers?.years !== undefined)
          ? cs.answers?.yearsText
          : stored.yearsText,
        age: cs.age !== undefined ? cs.age : stored.age,
        // In the US, there are no statutory min or court awarded common-law dollar ranges
        statutoryMin: isCaseUS ? 0 : (freeRes.statutoryMin ?? freeRes.minimum?.amount ?? stored.statutoryMin),
        courtAwardLow: isCaseUS ? 0 : (freeRes.courtLow ?? freeRes.common_law?.lowAmount ?? stored.courtAwardLow),
        courtAwardHigh: isCaseUS ? 0 : (freeRes.courtHigh ?? freeRes.common_law?.highAmount ?? stored.courtAwardHigh),
        ...( !isCaseUS && freeRes.common_law?.lowMonths != null && freeRes.common_law?.highMonths != null
          ? { courtMonths: formatCourtMonthsRange(freeRes.common_law.lowMonths, freeRes.common_law.highMonths, "short") }
          : {}),
      };
      setData(updated);
      if (cs.email && !email) setEmail(cs.email);
    } else {
      setData(stored);
      if (stored.email && !email) setEmail(stored.email);
    }

    const activeCaseId = caseId || cs?.id;
    if (activeCaseId) {
      fairexit.getExtractedFacts(activeCaseId).then((res: any) => {
        if (res?.facts && res.facts.length > 0) {
          const fOffer = res.facts.find((f: any) => f.key === "offer_amount");
          const docOfferResolved = resolveDocumentOfferFromFacts(res.facts);
          if (docOfferResolved.hasConditionalSplit && docOfferResolved.paidEitherWay !== null && docOfferResolved.ifSigned !== null) {
            setOfferSplit({
              paidEitherWay: docOfferResolved.paidEitherWay,
              conditionalAdded: docOfferResolved.conditionalAdded,
              ifSigned: docOfferResolved.ifSigned,
            });
          }
          const fSignBy = res.facts.find((f: any) => f.key === "sign_by");
          const fDays = res.facts.find((f: any) => f.key === "days_to_decide");
          const fRelease = res.facts.find((f: any) => f.key === "release_required");

          setData((prev) => {
            const updates: Partial<ReportInputs> = { documentsExtracted: true };
            if (docOfferResolved.amount !== null && docOfferResolved.amount > 0) {
              updates.offer = docOfferResolved.amount;
            } else if (fOffer?.value) {
              const num = typeof fOffer.value === "number" ? fOffer.value : parseFloat(String(fOffer.value).replace(/[^0-9.]/g, ""));
              if (num > 0) updates.offer = num;
            }
            if (fSignBy?.value) {
              updates.signByDays = String(fSignBy.value);
            } else if (fDays?.value) {
              updates.signByDays = `${fDays.value} days to decide`;
            }
            if (fRelease?.value) updates.releaseRequired = String(fRelease.value);
            if (fDays?.value) updates.daysToDecide = fDays.value as number | string;
            return { ...prev, ...updates };
          });
        }
      }).catch(() => {});
    }
  }, [cs, country, caseId]);

  const toggleFaq = (idx: number) => {
    setOpenFaq((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const scrollToCheckout = () => {
    if (checkoutRef.current) {
      checkoutRef.current.scrollIntoView({ behavior: "smooth" });
      setTimeout(() => {
        emailInputRef.current?.focus();
      }, 500);
    }
  };

  const formatK = (val: number | string | undefined, defaultVal = 0) => {
    const num = Number(val) || defaultVal;
    if (num >= 1000) {
      const k = Math.round(num / 1000);
      return `$${k}k`;
    }
    return `$${num.toLocaleString()}`;
  };

  const hasExtractedDocs = Boolean(data.documentsExtracted);
  const hasOffer = typeof data.offer === "number" ? data.offer > 0 : Boolean(data.offer && data.offer !== "—");
  const isUserOverriddenSalesOffer = Boolean(
    hasOffer &&
      offerSplit &&
      data.offerSource !== "document" &&
      cs?.answers?.offer != null &&
      Math.abs(Number(cs.answers.offer) - offerSplit.ifSigned) >= 1 &&
      !(offerSplit.paidEitherWay > 0 && Math.abs(Number(cs.answers.offer) - offerSplit.paidEitherWay) < 1)
  );
  const showConditionalOfferSplit = Boolean(hasOffer && offerSplit && offerSplit.conditionalAdded > 0 && !isUserOverriddenSalesOffer);
  const offerFormatted = hasOffer
    ? (showConditionalOfferSplit && offerSplit ? formatK(offerSplit.paidEitherWay) : formatK(data.offer))
    : "—";
  const ifSignedFormatted = showConditionalOfferSplit && offerSplit ? formatK(offerSplit.ifSigned) : offerFormatted;
  const offerDisplayCombined = showConditionalOfferSplit
    ? `${offerFormatted} either way · ${ifSignedFormatted} if signed`
    : offerFormatted;
  const minFormatted = isUS ? "None" : formatK(data.statutoryMin, 17000);
  const courtLowVal = data.courtAwardLow !== undefined && data.courtAwardLow !== null ? Number(data.courtAwardLow) : 138000;
  const courtHighVal = data.courtAwardHigh !== undefined && data.courtAwardHigh !== null ? Number(data.courtAwardHigh) : 193000;
  const courtRangeFormatted = formatCourtDollarRangeK(courtLowVal, courtHighVal, { prefixAboutSingle: true });
  const courtRangeCardFormatted = formatCourtDollarRangeK(courtLowVal, courtHighVal, { prefixAboutSingle: false });
  const minNum = data.statutoryMin !== undefined && data.statutoryMin !== null ? Number(data.statutoryMin) : 17000;
  const sidebarRangeFormatted = formatCourtDollarRangeK(minNum, courtHighVal, { prefixAboutSingle: false });
  const courtMonthsDisplay = normalizeDuplicateRangeText(data.courtMonths || "15–21 mo");
  const yearsLongDisplay = formatDurationForMeta(data.years, data, "long") || data.yearsText || `${data.years || (isUS ? 9 : 14)} years`;
  const yearsShortDisplay = formatDurationForMeta(data.years, data, "short") || `${data.years || (isUS ? 9 : 14)} yrs`;
  const payFormatted = data.salary ? `$${Math.round(Number(data.salary) / 1000)}k/yr` : "$110k/yr";
  const stateOrProvinceName = isUS
    ? (data.state || data.provinceName || "New York")
    : (data.provinceName || "Ontario");

  const proceedToPayment = async () => {
    setPayError("");
    const activeCaseId = caseId || cs?.id;
    if (!activeCaseId) {
      setPayError("Case identifier missing. Please refresh and try again.");
      return;
    }

    if (isMockPayment) {
      setCheckoutDialogOpen(true);
      return;
    }

    // Live mode: redirect customers directly to Stripe-hosted Checkout
    setIsPaying(true);
    try {
      await fairexit.prepareCheckout(activeCaseId, { termsAccepted: true, consentVersion: "2026-09-21" });
      const successUrl = `${window.location.origin}/report?case=${activeCaseId}&session_id={CHECKOUT_SESSION_ID}${isUS ? "&country=US" : ""}`;
      const cancelUrl = `${window.location.origin}/report?case=${activeCaseId}&step=pay&canceled=true${isUS ? "&country=US" : ""}`;
      const res = await fairexit.stripeCheckout(activeCaseId, {
        successUrl,
        cancelUrl,
      });

      if (res?.url) {
        window.location.assign(res.url);
      } else {
        throw new Error("Could not redirect to payment provider.");
      }
    } catch (err: unknown) {
      setIsPaying(false);
      const msg = err instanceof Error ? err.message : "Payment could not be completed. Please try again.";
      setPayError(msg);
    }
  };

  const handleCheckoutSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPayError("");

    if (email && email.trim() && !email.includes("@")) {
      setPayError("Please enter a valid email address.");
      return;
    }

    // Do not allow proceeding while payment mode is unresolved
    if (!isPaymentModeResolved) {
      setPayError(configError || "Payment configuration is still loading. Please wait a moment.");
      return;
    }

    // Always require accepting all three documents in TermsConditionsModal first
    if (!termsAccepted) {
      setTermsModalOpen(true);
      return;
    }

    proceedToPayment();
  };

  const handleDialogPay = async () => {
    // Prevent checkout submission while payment mode is unresolved
    if (!isPaymentModeResolved || !paymentMode) {
      setPayError(configError || "Payment configuration is unavailable. Please refresh and try again.");
      return;
    }

    setIsPaying(true);
    setPayError("");
    const activeCaseId = caseId || cs?.id;
    if (!activeCaseId) {
      setPayError("Case identifier missing. Please refresh and try again.");
      setIsPaying(false);
      return;
    }

    try {
      // 1. Prepare checkout on backend
      await fairexit.prepareCheckout(activeCaseId, { termsAccepted: true, consentVersion: "2026-09-21" });

      if (isMockPayment) {
        // 2a. Execute server-side mock payment (when PAYMENTS_MODE=mock)
        await fairexit.mockPay(activeCaseId);

        // 3a. Payment confirmed! Delegate post-payment collection to parent coordinator
        setIsPaying(false);
        setCheckoutDialogOpen(false);
        if (onPaySuccess) {
          onPaySuccess(activeCaseId || undefined);
        } else {
          router.push(`/report?case=${activeCaseId || ""}${isUS ? "&country=US" : ""}`);
        }
      } else {
        // 2b. Execute live Stripe checkout (when PAYMENTS_MODE=live)
        const successUrl = `${window.location.origin}/report?case=${activeCaseId}&session_id={CHECKOUT_SESSION_ID}${isUS ? "&country=US" : ""}`;
        const cancelUrl = `${window.location.origin}/report?case=${activeCaseId}&step=pay&canceled=true${isUS ? "&country=US" : ""}`;
        const res = await fairexit.stripeCheckout(activeCaseId, {
          successUrl,
          cancelUrl,
        });

        if (res?.url) {
          window.location.assign(res.url);
        } else {
          throw new Error("Could not redirect to payment provider.");
        }
      }
    } catch (err: unknown) {
      setIsPaying(false);
      const msg = err instanceof Error ? err.message : "Payment could not be completed. Please try again.";
      setPayError(msg);
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F4EF] text-[#17242F] font-sans antialiased selection:bg-[#0EB28D]/20">
      {/* ── TOP NAV BAR ── */}
      <nav className="sticky top-0 z-40 w-full h-[51px] bg-[#F6F4EF]/92 backdrop-blur-[12px] border-b border-[#E7E4DD]">
        <div className="max-w-[1200px] h-full mx-auto px-4 sm:px-8 flex items-center justify-between">
          {/* Logo */}
          <Link href="/" className="flex items-center gap-2">
            <Image
              src="/fairexitlogo.png"
              alt="FairExit Logo"
              width={103}
              height={26}
              className="h-[25px] w-auto object-contain"
              priority
            />
          </Link>

          {/* Desktop Nav Items */}
          <div className="hidden md:flex items-center space-x-6 text-[13.5px] font-[600] text-[#5A6B78]">
            <Link href="/#how" className="hover:text-[#062C55] transition-colors">
              How it works
            </Link>
            <Link href="/#paths" className="hover:text-[#062C55] transition-colors">
              Pricing
            </Link>
            <Link href="/faq" className="hover:text-[#062C55] transition-colors">
              FAQ
            </Link>
            <Link href="/about" className="hover:text-[#062C55] transition-colors">
              About
            </Link>
            <Link
              href="/"
              className="underline text-[#5A6B78] hover:text-[#062C55] transition-colors"
            >
              Exit ✕
            </Link>
          </div>

          {/* Mobile Menu Toggle Button */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="md:hidden w-9 h-9 rounded-[10px] bg-white border border-[#E7E4DD] flex items-center justify-center text-[#062C55]"
            aria-label="Toggle menu"
          >
            <svg
              className="w-5 h-5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              strokeWidth={2}
            >
              {mobileMenuOpen ? (
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              ) : (
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
              )}
            </svg>
          </button>
        </div>

        {/* Mobile dropdown */}
        {mobileMenuOpen && (
          <div className="md:hidden bg-[#F6F4EF] border-b border-[#E7E4DD] px-6 py-4 space-y-3 font-sans text-sm font-semibold text-[#5A6B78] shadow-lg animate-fade">
            <Link href="/#how" className="block hover:text-[#062C55]" onClick={() => setMobileMenuOpen(false)}>
              How it works
            </Link>
            <Link href="/#paths" className="block hover:text-[#062C55]" onClick={() => setMobileMenuOpen(false)}>
              Pricing
            </Link>
            <Link href="/faq" className="block hover:text-[#062C55]" onClick={() => setMobileMenuOpen(false)}>
              FAQ
            </Link>
            <Link href="/about" className="block hover:text-[#062C55]" onClick={() => setMobileMenuOpen(false)}>
              About
            </Link>
            <Link href="/" className="block underline text-[#5A6B78]" onClick={() => setMobileMenuOpen(false)}>
              Exit ✕
            </Link>
          </div>
        )}
      </nav>

      {/* ── STEPPER HEADER ── */}
      <div className="max-w-[1200px] mx-auto px-4 sm:px-8 pt-4 sm:pt-6">
        {/* Desktop Stepper */}
        <div className="hidden sm:block max-w-[760px] relative pb-2">
          {/* Stepper circles */}
          <div className="flex items-center justify-between relative z-10 px-4">
            {/* Step 1: Eligible */}
            <div className="flex flex-col items-center">
              <div className="w-[18px] h-[18px] rounded-full bg-[#0EB28D] border border-[#0EB28D] flex items-center justify-center text-white text-[10px] font-extrabold leading-none">
                ✓
              </div>
              <span className="font-sans font-[600] text-[11px] text-[#0C8F72] mt-1.5">
                Eligible
              </span>
            </div>

            {/* Step 2: Basics */}
            <div className="flex flex-col items-center">
              <div className="w-[18px] h-[18px] rounded-full bg-[#0EB28D] border border-[#0EB28D] flex items-center justify-center text-white text-[10px] font-extrabold leading-none">
                ✓
              </div>
              <span className="font-sans font-[600] text-[11px] text-[#0C8F72] mt-1.5">
                Basics
              </span>
            </div>

            {/* Step 3: Money */}
            <div className="flex flex-col items-center">
              <div className="w-[18px] h-[18px] rounded-full bg-[#0EB28D] border border-[#0EB28D] flex items-center justify-center text-white text-[10px] font-extrabold leading-none">
                ✓
              </div>
              <span className="font-sans font-[600] text-[11px] text-[#0C8F72] mt-1.5">
                Money
              </span>
            </div>

            {/* Step 4: Key questions */}
            <div className="flex flex-col items-center">
              <div className="w-[18px] h-[18px] rounded-full bg-[#0EB28D] border border-[#0EB28D] flex items-center justify-center text-white text-[10px] font-extrabold leading-none">
                ✓
              </div>
              <span className="font-sans font-[600] text-[11px] text-[#0C8F72] mt-1.5">
                Key questions
              </span>
            </div>

            {/* Step 5: Details */}
            <div className="flex flex-col items-center">
              <div className="w-[18px] h-[18px] rounded-full bg-[#0EB28D] border border-[#0EB28D] flex items-center justify-center text-white text-[10px] font-extrabold leading-none">
                ✓
              </div>
              <span className="font-sans font-[600] text-[11px] text-[#0C8F72] mt-1.5">
                Details
              </span>
            </div>

            {/* Step 6: Your results (Active) */}
            <div className="flex flex-col items-center">
              <div className="relative flex items-center justify-center">
                {/* Outer halo */}
                <div className="absolute w-[29.5px] h-[29.5px] rounded-full border-[4px] border-[#062C55]/10" />
                <div className="w-[21.5px] h-[21.5px] rounded-full bg-[#062C55] border border-[#062C55] flex items-center justify-center text-white text-[10px] font-extrabold z-10 leading-none">
                  ★
                </div>
              </div>
              <span className="font-sans font-[800] text-[11px] text-[#062C55] mt-1.5">
                Your results
              </span>
            </div>
          </div>

          {/* Stepper Progress Line */}
          <div className="relative mt-2 px-4">
            <div className="w-full h-[6px] rounded-[3px] bg-[#E9E5DC] relative overflow-visible">
              <div className="h-full rounded-[3px] bg-gradient-to-r from-[#0C8F72] to-[#0EB28D] w-full" />
              {/* Endpoint with pulsing ring */}
              <div className="absolute right-0 top-1/2 -translate-y-1/2 flex items-center justify-center">
                <div className="absolute w-[30px] h-[30px] rounded-full border-[8px] border-[#0EB28D]/[0.08]" />
                <div className="absolute w-[22px] h-[22px] rounded-full border-[4px] border-[#0EB28D]/[0.18]" />
                <div className="w-[14px] h-[14px] rounded-full bg-[#0EB28D] z-10" />
              </div>
            </div>
          </div>
        </div>

        {/* Mobile Stepper (under 640px) */}
        <div className="sm:hidden px-2 pb-2">
          <div className="flex items-center justify-between px-2 mb-2">
            {[1, 2, 3, 4, 5].map((i) => (
              <div
                key={i}
                className="w-4 h-4 rounded-full bg-[#0EB28D] border border-[#0EB28D] flex items-center justify-center text-white text-[9px] font-extrabold"
              >
                ✓
              </div>
            ))}
            {/* Step 6 Active */}
            <div className="relative flex items-center justify-center">
              <div className="absolute w-[27px] h-[27px] rounded-full border-[4px] border-[#062C55]/10" />
              <div className="w-[19px] h-[19px] rounded-full bg-[#062C55] border border-[#062C55] flex items-center justify-center text-white text-[9px] font-extrabold z-10">
                ★
              </div>
            </div>
          </div>
          <div className="w-full h-[6px] rounded-[3px] bg-gradient-to-r from-[#0C8F72] to-[#0EB28D] relative">
            <div className="absolute right-0 top-1/2 -translate-y-1/2 flex items-center justify-center">
              <div className="w-[14px] h-[14px] rounded-full bg-[#0EB28D]" />
            </div>
          </div>
          <div className="text-right mt-1 pr-1">
            <span className="font-sans font-[800] text-[10.5px] text-[#062C55]">
              Your results
            </span>
          </div>
        </div>

        {/* ── SUBHEADER (Report title) ── */}
        <div className="flex items-center justify-between max-w-[760px] pt-3 pb-4">
          <span className="font-sans font-[700] text-[12px] text-[#5A6B78] uppercase tracking-wide">
            Your Severance Report
          </span>
        </div>
      </div>

      {/* ── MAIN CONTENT: TWO COLUMNS (Desktop) / STACKED (Mobile) ── */}
      <main className="max-w-[1200px] mx-auto px-4 sm:px-8 pb-20">
        <div className="flex flex-col lg:flex-row gap-6 items-start">
          {/* ════════════════════════════════════════════════════════
              LEFT COLUMN: MAIN SALES REPORT CARD (714px in specs)
          ════════════════════════════════════════════════════════ */}
          <div className="w-full lg:max-w-[714px] bg-white border border-[#E7E4DD] rounded-[12px] p-5 sm:p-7 shadow-[0px_18px_40px_-18px_rgba(5,43,84,0.12)]">
            {/* Top pill badge */}
            <div className="inline-flex items-center px-3 py-1 bg-white border border-[#E7E4DD] rounded-[6px] mb-4">
              <span className="font-sans font-[700] text-[12px] text-[#062C55]">
                Your Severance Report
              </span>
            </div>

            {/* Headline */}
            <h1 suppressHydrationWarning className="font-serif font-[500] text-[22px] sm:text-[24px] leading-[27px] text-[#062C55] tracking-[-0.5px] mb-2.5">
              {isUS
                ? "Your offer, organized — before you sign."
                : hasOffer
                  ? showConditionalOfferSplit
                    ? `Your offer is ${offerFormatted} either way (${ifSignedFormatted} if signed). Courts often award people with a profile like yours ${courtRangeFormatted}.`
                    : `Your offer is ${offerFormatted}. Courts often award people with a profile like yours ${courtRangeFormatted}.`
                  : `Courts often award people with a profile like yours ${courtRangeFormatted}.`}
            </h1>

            {/* Subtitle */}
            <p className="font-sans font-normal text-[14.5px] sm:text-[15px] leading-[24px] text-[#5A6B78] mb-6">
              {isUS
                ? "Your report turns your separation agreement into plain English: your terms, your deadlines, and the questions to ask before you sign."
                : hasOffer
                  ? "That gap is what your report helps you talk about: what's in your offer, what it leaves out, and exactly what to ask before you sign."
                  : "Your report shows what applies to you: what to look for in your severance package, and exactly what to ask before you sign."}
            </p>

            {/* ── VISUAL RANGE BAR CARD (CA only - US hides dollar range) ── */}
            {isCanada && (
              <div className="border border-[#E7E4DD] rounded-[14px] p-4 sm:p-5 mb-5 bg-white">
                {/* Range indicator track */}
                <div className="relative pt-6 pb-2">
                  {/* Floating offer pin/badge - only shown when offer is known */}
                  {hasOffer && (
                    <div
                      className="absolute top-0 transform -translate-x-1/2 flex flex-col items-center z-20 pointer-events-none"
                      style={{ left: "28%" }}
                    >
                      <div className="px-2.5 py-0.5 bg-[#062C55] rounded-[6px] text-white font-sans font-[800] text-[11.5px] leading-[18px] whitespace-nowrap shadow-xs">
                        Your offer · <span suppressHydrationWarning>{offerFormatted}</span>
                      </div>
                      <div className="w-[3px] h-[14px] bg-[#062C55] rounded-[2px]" />
                    </div>
                  )}

                  {/* Base Progress Bar */}
                  <div className="w-full h-[12px] rounded-[6px] bg-[#EEF1F4] relative overflow-hidden flex items-center">
                    {/* Legal minimum segment */}
                    <div
                      className="h-full bg-[#B9C5CF] rounded-l-[6px]"
                      style={{ width: "16%" }}
                      title={`Legal minimum: ${minFormatted}`}
                    />
                    {/* Empty gap */}
                    <div className="h-full" style={{ width: "50%" }} />
                    {/* Court Awarded Range */}
                    <div
                      className="h-full bg-gradient-to-r from-[#B7E3D1] to-[#5FC9A6] rounded-[6px] border border-[#0EB28D]/20 shadow-xs"
                      style={{ width: "34%" }}
                      title={`What courts award: ${courtRangeFormatted}`}
                    />
                  </div>
                </div>

                {/* Legend Row */}
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 mt-3 pt-1 text-[12px] text-[#5A6B78]">
                  <div className="flex items-center gap-2">
                    <span className="w-[10px] h-[10px] rounded-[3px] bg-[#B9C5CF] shrink-0" />
                    <span>Legal minimum · {minFormatted}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-[10px] h-[10px] rounded-[3px] bg-[#0EB28D] shrink-0" />
                    <span>What courts often award · {courtRangeFormatted}</span>
                  </div>
                </div>

                {!hasOffer && (
                  <p className="font-sans text-[12px] text-[#0C8F72] mt-2 font-medium">
                    Add your severance letter after payment to see where your offer sits on this range.
                  </p>
                )}

                {/* Disclaimer */}
                <p className="font-sans italic text-[11.5px] text-[#5A6B78] mt-2 leading-[18px]">
                  An estimate from a general model, not what you&apos;re owed. Only a lawyer can tell you that.
                </p>
              </div>
            )}

            {/* ── TAGS ROW ── */}
            <div className="flex flex-wrap gap-2.5 mb-6">
              <div className="px-3.5 py-1.5 rounded-[8px] bg-[#FFF8E8] border border-[#ECDCA6] font-sans font-[700] text-[12.5px] text-[#6B4F00]">
                {data.signByDays
                  ? `Sign-by: ${data.signByDays}`
                  : (hasExtractedDocs
                      ? "Sign-by: Not specified in document"
                      : "Sign-by: Added from your documents")}
              </div>
              <div className="px-3.5 py-1.5 rounded-[8px] bg-white border border-[#E7E4DD] font-sans font-[700] text-[12.5px] text-[#062C55]">
                {hasExtractedDocs
                  ? (isUS
                      ? "Separation agreement read with your offer"
                      : "Contract read with your letter")
                  : (isUS
                      ? "Add your separation agreement & offer letter"
                      : "Add your severance letter & employment contract")}
              </div>
            </div>

            {/* ── VIDEO / 45 SEC REPORT PREVIEW TEASER CARD ── */}
            <ReportVideoPlayer />

            {/* ── SECTION: YOUR OFFER, AT A GLANCE [FREE] ── */}
            <div className="border border-[#E7E4DD] rounded-[14px] p-4 sm:p-5 mb-6 bg-white">
              <div className="flex items-center gap-2 mb-3">
                <span className="font-sans font-[800] text-[10.5px] uppercase tracking-[0.5px] text-[#0C8F72]">
                  YOUR OFFER, AT A GLANCE
                </span>
                <span className="px-2 py-0.5 rounded-[6px] bg-[#E6F8F1] border border-[#B9E6D4] font-sans font-[800] text-[10px] text-[#0C5C48]">
                  FREE
                </span>
              </div>

              {/* 3 cards: on phone stacked, on desktop 3 cols */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {/* Col 1: Your offer */}
                <div className="p-3.5 rounded-[10px] bg-[#F6F8FA] border border-[#E3E8ED]">
                  <div className="font-sans font-normal text-[11px] text-[#5A6B78] uppercase tracking-[0.5px] mb-1">
                    YOUR OFFER
                  </div>
                  <div className="font-sans font-[700] text-[18px] leading-[28px] text-[#062C55]">
                    {hasOffer ? offerFormatted : "—"}
                  </div>
                  {!hasOffer && (
                    <span className="font-sans text-[11px] text-[#5A6B78] block mt-0.5">
                      {hasExtractedDocs ? "Not in documents" : "Added with documents"}
                    </span>
                  )}
                </div>

                {/* Col 2: Statutory Legal Min (CA) / US Legal Status */}
                <div className="p-3.5 rounded-[10px] bg-[#F6F8FA] border border-[#E3E8ED]">
                  <div className="font-sans font-normal text-[11px] text-[#5A6B78] uppercase tracking-[0.5px] mb-1">
                    {isUS ? "LEGAL MINIMUM" : `${data.provinceName?.toUpperCase() || "ONTARIO"} LEGAL MINIMUM`}
                  </div>
                  <div className="font-sans font-[700] text-[18px] leading-[28px] text-[#062C55]">
                    {isUS ? "None required by law" : minFormatted}
                  </div>
                </div>

                {/* Col 3: What Courts Award (CA) / What to Check (US) */}
                <div className="p-3.5 rounded-[10px] bg-[#FFF8E8] border border-[#ECDCA6]">
                  <div className="font-sans font-normal text-[11px] text-[#5A6B78] uppercase tracking-[0.5px] mb-1">
                    {isUS ? "WHAT TO CHECK" : "WHAT COURTS AWARD"}
                  </div>
                  <div className="font-sans font-[700] text-[18px] leading-[28px] text-[#7A5A00]">
                    {isUS ? "Release terms & deadlines" : courtRangeCardFormatted}
                  </div>
                </div>
              </div>
            </div>

            {/* ── SECTION: WHAT'S IN YOUR SEVERANCE REPORT ── */}
            <div className="border border-[#E7E4DD] rounded-[14px] p-4 sm:p-5 mb-6 bg-white">
              <h2 className="font-serif font-[600] text-[18px] leading-[28px] text-[#062C55] mb-2">
                What&apos;s in your Severance Report
              </h2>

              {/* 4 Locked Rows */}
              <div className="divide-y divide-[#E7E4DD]">
                {/* Row 1 */}
                <div className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <h3 className="font-sans font-[700] text-[14.5px] leading-[22px] text-[#062C55]">
                      {isUS ? "Key factors for your situation" : "What lifts your range"}
                    </h3>
                    <p className="font-sans font-normal text-[13.5px] leading-[21px] text-[#5A6B78]">
                      {isUS
                        ? `Your ${yearsLongDisplay} of service, your age and your role are key factors in evaluating your agreement.`
                        : `Your ${yearsLongDisplay}, your age and your role are the three biggest drivers.`}
                    </p>
                    {explainEach && (
                      <p className="font-sans text-[12px] text-[#0C8F72] mt-1">
                        {isUS
                          ? "• Analyzes consideration timelines, OWBPA age rules, and federal layoff protections."
                          : `• Breaks down the Bardal factors applied by judges in ${data.provinceName || "Ontario"}.`}
                      </p>
                    )}
                  </div>
                  <div className="w-[28px] h-[28px] rounded-full bg-[#F1F4F7] flex items-center justify-center shrink-0" title="Locked section">
                    <svg className="w-[13px] h-[13px] text-[#062C55]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                    </svg>
                  </div>
                </div>

                {/* Row 2 */}
                <div className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <h3 className="font-sans font-[700] text-[14.5px] leading-[22px] text-[#062C55]">
                      {isUS ? "Your agreement, in plain English" : "Your letter, in plain English"}
                    </h3>
                    <p className="font-sans font-normal text-[13.5px] leading-[21px] text-[#5A6B78]">
                      {hasExtractedDocs
                        ? (data.releaseRequired
                            ? (data.releaseRequired.toLowerCase().includes("no")
                                ? "Release required: No release required."
                                : data.releaseRequired.toLowerCase().includes("not_mentioned")
                                  ? "Release terms: Not mentioned in uploaded documents."
                                  : (isUS && data.daysToDecide
                                      ? `Release required: Yes — ${data.daysToDecide} days to review, full release of claims.`
                                      : "Release required: Yes — full release of claims."))
                            : "Release terms: Not found in uploaded documents.")
                        : (isUS
                            ? "Analyzed from your documents: release requirements, 21/45-day review periods, and revocation rights."
                            : "Analyzed from your documents: release requirements, restrictive covenants, and claim waivers.")}
                    </p>
                    {explainEach && (
                      <p className="font-sans text-[12px] text-[#0C8F72] mt-1">
                        {isUS
                          ? "• Translates release covenants, 21/45-day review periods, revocation rights, and non-competes."
                          : "• Translates release covenants, confidentiality restrictions, and clawback clauses."}
                      </p>
                    )}
                  </div>
                  <div className="w-[28px] h-[28px] rounded-full bg-[#F1F4F7] flex items-center justify-center shrink-0" title="Locked section">
                    <svg className="w-[13px] h-[13px] text-[#062C55]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                    </svg>
                  </div>
                </div>

                {/* Row 3 */}
                <div className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <h3 className="font-sans font-[700] text-[14.5px] leading-[22px] text-[#062C55]">
                      {isUS ? "For HR, or an attorney" : "For HR, or a lawyer"}
                    </h3>
                    <p className="font-sans font-normal text-[13.5px] leading-[21px] text-[#5A6B78]">
                      1. How did you calculate the offer, and which pay did you include?
                    </p>
                    {explainEach && (
                      <p className="font-sans text-[12px] text-[#0C8F72] mt-1">
                        {isUS
                          ? "• 5 ready-to-ask questions to ensure earned bonuses, PTO payout, COBRA, and release timelines are addressed."
                          : "• 5 ready-to-ask questions to ensure variable pay, bonuses, and benefits are accounted for."}
                      </p>
                    )}
                  </div>
                  <div className="w-[28px] h-[28px] rounded-full bg-[#F1F4F7] flex items-center justify-center shrink-0" title="Locked section">
                    <svg className="w-[13px] h-[13px] text-[#062C55]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                    </svg>
                  </div>
                </div>

                {/* Row 4 */}
                <div className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <h3 className="font-sans font-[700] text-[14.5px] leading-[22px] text-[#062C55]">
                      What to do this week
                    </h3>
                    <p className="font-sans font-normal text-[13.5px] leading-[21px] text-[#5A6B78]">
                      {hasExtractedDocs
                        ? (data.signByDays
                            ? `You usually don't have to decide on the spot — your ${isUS ? "agreement" : "letter"} says ${data.signByDays}.`
                            : `You usually don't have to decide on the spot — no signing deadline was specified in your ${isUS ? "agreement" : "letter"}.`)
                        : `You usually don't have to decide on the spot — deadlines and review windows will be extracted from your ${isUS ? "agreement" : "letter"}.`}
                    </p>
                    {explainEach && (
                      <p className="font-sans text-[12px] text-[#0C8F72] mt-1">
                        • Clear timeline showing how to ask for an extension respectfully without jeopardizing the offer.
                      </p>
                    )}
                  </div>
                  <div className="w-[28px] h-[28px] rounded-full bg-[#F1F4F7] flex items-center justify-center shrink-0" title="Locked section">
                    <svg className="w-[13px] h-[13px] text-[#062C55]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                    </svg>
                  </div>
                </div>
              </div>

              {/* Unlock All Four Button */}
              <div className="mt-5 text-center">
                <button
                  type="button"
                  onClick={scrollToCheckout}
                  className="w-full py-3 px-4 rounded-[9px] bg-white border border-[#CFD8DF] hover:border-[#0EB28D] text-[#062C55] font-sans font-[700] text-[15px] leading-[21px] transition shadow-xs cursor-pointer flex items-center justify-center"
                >
                  Unlock all four ↓
                </button>
                <div className="font-sans font-normal text-[12.5px] leading-[20px] text-[#5A6B78] mt-2">
                  One-time $59 · no subscription
                </div>
              </div>
            </div>

            {/* ── GREEN CALLOUT: WORKS WITH A LAWYER / ATTORNEY ── */}
            <div className="w-full rounded-[8px] bg-[#F3FAF6] border-y border-r border-[#CFE8DD] border-l-[4px] border-l-[#0EB28D] p-4 mb-6">
              <h4 className="font-sans font-[700] text-[13.5px] leading-[20px] text-[#062C55] mb-1">
                {isUS ? "Works with an attorney, not instead of one." : "Works with a lawyer, not instead of one."}
              </h4>
              <p className="font-sans font-normal text-[13.5px] leading-[20px] text-[#1F3B32]">
                {isUS
                  ? "Take your report to a free first call and the attorney starts from your facts, not from scratch. Connecting is free, and you choose if you go further."
                  : "Take your report to a free first call and the lawyer starts from your facts, not from scratch. Connecting is free, and you choose if you go further."}
              </p>
            </div>

            {/* ── FAQ ACCORDIONS ── */}
            <div className="space-y-2 mb-6">
              {/* FAQ 1 */}
              <div className="border border-[#E7E4DD] rounded-[10px] bg-white overflow-hidden">
                <button
                  type="button"
                  onClick={() => toggleFaq(1)}
                  className="w-full px-4 py-3 text-left flex items-center justify-between font-sans font-[700] text-[14px] leading-[22px] text-[#062C55]"
                >
                  <span className="flex items-center gap-2">
                    <span className="text-[12px]">{openFaq[1] ? "▾" : "▸"}</span>
                    Is this legal advice?
                  </span>
                </button>
                {openFaq[1] && (
                  <div className="px-4 pb-3 pt-1 text-[13px] text-[#5A6B78] leading-relaxed border-t border-[#E7E4DD]/60">
                    {isUS
                      ? "No. FairExit provides legal information based on federal and state labor laws and public rules, not legal advice. Every employment situation has unique nuances, and only a qualified attorney can give legal advice on your specific agreement."
                      : "No. FairExit provides legal information and mathematical analysis based on provincial employment standards and court precedent, not legal advice. Every employment situation has unique nuances, and only a qualified lawyer can give legal advice on your specific agreement."}
                  </div>
                )}
              </div>

              {/* FAQ 2 */}
              <div className="border border-[#E7E4DD] rounded-[10px] bg-white overflow-hidden">
                <button
                  type="button"
                  onClick={() => toggleFaq(2)}
                  className="w-full px-4 py-3 text-left flex items-center justify-between font-sans font-[700] text-[14px] leading-[22px] text-[#062C55]"
                >
                  <span className="flex items-center gap-2">
                    <span className="text-[12px]">{openFaq[2] ? "▾" : "▸"}</span>
                    What if the AI gets something wrong?
                  </span>
                </button>
                {openFaq[2] && (
                  <div className="px-4 pb-3 pt-1 text-[13px] text-[#5A6B78] leading-relaxed border-t border-[#E7E4DD]/60">
                    {isUS
                      ? "Before your final report is generated, you get to check and verify every single fact we extracted from your separation agreement and offer letter. If anything is unclear, you can edit it or upload a clearer copy."
                      : "Before your final report is generated, you get to check and verify every single fact we extracted from your severance letter and employment contract. If anything is unclear, you can edit it or upload a clearer copy."}
                  </div>
                )}
              </div>

              {/* FAQ 3 */}
              <div className="border border-[#E7E4DD] rounded-[10px] bg-white overflow-hidden">
                <button
                  type="button"
                  onClick={() => toggleFaq(3)}
                  className="w-full px-4 py-3 text-left flex items-center justify-between font-sans font-[700] text-[14px] leading-[22px] text-[#062C55]"
                >
                  <span className="flex items-center gap-2">
                    <span className="text-[12px]">{openFaq[3] ? "▾" : "▸"}</span>
                    What do I get, and how?
                  </span>
                </button>
                {openFaq[3] && (
                  <div className="px-4 pb-3 pt-1 text-[13px] text-[#5A6B78] leading-relaxed border-t border-[#E7E4DD]/60">
                    {isUS
                      ? "You receive an immediate, downloadable PDF severance report on screen and sent to your email. It includes federal and state rule checks, clause-by-clause interpretations, tailored negotiation questions, and tactical next steps to keep or share with counsel."
                      : "You receive an immediate, downloadable 13+ page PDF severance report on screen and sent to your email. It includes full common law calculations, clause interpretations, tailored negotiation questions, and tactical next steps to keep or share with counsel."}
                  </div>
                )}
              </div>
            </div>

            {/* ── CHECKOUT CARD: UNLOCK YOUR FULL SEVERANCE REPORT ── */}
            <div
              id="checkout-box"
              ref={checkoutRef}
              className="bg-[#FBFEFD] border border-[#0EB28D] rounded-[16px] p-5 sm:p-7 shadow-[0px_18px_40px_-18px_rgba(5,43,84,0.12)] scroll-mt-20"
            >
              {/* Header row with Title and Price */}
              <div className="flex items-start justify-between gap-4 mb-2">
                <h3 className="font-serif font-[700] text-[20px] leading-[31px] text-[#062C55]">
                  Unlock your full Severance Report
                </h3>
                <div className="text-right shrink-0">
                  <div className="font-serif font-normal text-[30px] leading-[30px] text-[#062C55]">
                    $59
                  </div>
                  <div className="font-serif font-normal text-[11px] leading-[11px] text-[#5A6B78] mt-1">
                    {isUS ? "USD · one-time" : "CAD · one-time"}
                  </div>
                </div>
              </div>

              <p className="font-sans font-normal text-[13px] leading-[20px] text-[#5A6B78] mb-5">
                The four locked sections above, built from your answers plus your{" "}
                {isUS
                  ? "separation agreement and offer letter"
                  : "letter and contract"}{" "}
                (you add them right after paying). Yours to keep, print or share with{" "}
                {isUS ? "an attorney" : "a lawyer"}.
              </p>

              {isCanceled && (
                <div className="p-3 mb-4 bg-[#FEF6EE] border border-[#F9DBAF] text-[#874A00] text-[13px] rounded-lg">
                  Checkout was cancelled. You have not been charged.
                </div>
              )}

              {/* Checkout Form */}
              <form onSubmit={handleCheckoutSubmit} className="space-y-4">
                {/* Terms and conditions acceptance */}
                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={termsAccepted}
                    onChange={() => {
                      if (!termsAccepted) {
                        setTermsModalOpen(true);
                      } else {
                        setTermsAccepted(false);
                      }
                    }}
                    className="w-4 h-4 rounded-[3px] border-[1.5px] border-[#8A96A0] text-[#0EB28D] focus:ring-[#0EB28D] mt-0.5"
                  />
                  <span className="font-sans font-normal text-[13px] leading-[19px] text-[#2B3A45]">
                    I accept the{" "}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setTermsModalOpen(true);
                      }}
                      className="underline text-[#0EB28D] hover:text-[#0C8F72] font-semibold"
                    >
                      Terms &amp; Conditions
                    </button>
                    {" "}and acknowledge that FairExit provides legal information, not legal advice or representation.
                  </span>
                </label>

                {/* Configuration error if mode is unavailable */}
                {configError && (
                  <div className="p-3 bg-[#FBECEB] text-[#A3231F] text-[13px] rounded-lg">
                    {configError}
                  </div>
                )}

                {payError && (
                  <div className="p-3 bg-[#FBECEB] text-[#A3231F] text-[13px] rounded-lg">
                    {payError}
                  </div>
                )}

                {/* Main Submit Button */}
                <button
                  type="submit"
                  disabled={isPaying || !isPaymentModeResolved}
                  className="w-full h-[55px] rounded-[12px] bg-[#12C79A] hover:bg-[#0EB28D] text-white font-sans font-[800] text-[17.5px] leading-[27px] transition-all shadow-[0px_18px_40px_-18px_rgba(5,43,84,0.12)] cursor-pointer flex items-center justify-center disabled:opacity-60"
                >
                  {!isPaymentModeResolved ? (
                    isConfigLoading ? (
                      <span className="flex items-center gap-2">
                        <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        Connecting to checkout…
                      </span>
                    ) : (
                      "Checkout unavailable"
                    )
                  ) : isPaying ? (
                    <div className="flex items-center gap-2.5">
                      <div className="relative w-5 h-5 flex items-center justify-center shrink-0">
                        <span className="absolute inset-0 rounded-full border-2 border-white/30" />
                        <span className="absolute inset-0 rounded-full border-2 border-transparent border-t-white border-r-[#FAF8F5] animate-spin" />
                      </div>
                      <span className="text-[16px] font-[700] tracking-wide">
                        Securely preparing your checkout…
                      </span>
                    </div>
                  ) : (
                    `Get my report · $59 ${isUS ? "USD" : "CAD"}`
                  )}
                </button>

                {isPaying && (
                  <div className="p-3.5 bg-[#FAF8F5] border border-[#E7E4DD] rounded-[12px] text-center text-[#062C55] text-[13px] font-sans flex items-center justify-center gap-2.5 shadow-xs animate-fadein">
                    <div className="w-4 h-4 rounded-full border-2 border-[#062C55]/25 border-t-[#0EB28D] animate-spin" />
                    <span className="font-semibold">Redirecting you to Stripe…</span>
                  </div>
                )}

                {/* Subtitle / Guarantees */}
                <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-center font-sans font-normal text-[12px] leading-[18px] text-[#5A6B78] pt-1">
                  <span>No account needed</span>
                  <span>·</span>
                  <span>{isUS ? "$59 USD plus applicable sales tax" : "$59 CAD plus applicable tax"}</span>
                  <span>·</span>
                  <button
                    type="button"
                    onClick={() => setTermsModalOpen(true)}
                    className="underline hover:text-[#062C55] cursor-pointer"
                  >
                    Privacy &amp; terms
                  </button>
                </div>

                {/* Payment method logos */}
                <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                  <ApplePayBadge />
                  <GooglePayBadge />
                  <VisaBadge />
                  <MastercardBadge />
                  <AmexBadge />
                  {isCanada && <InteracBadge />}
                </div>
              </form>
            </div>

            {/* Rather have a pro handle it? Link */}
            <div className="mt-5 text-center font-sans text-[13px] leading-[20px] text-[#5A6B78]">
              Rather have a pro handle it?{" "}
              <button
                type="button"
                onClick={() => setLawyerModalOpen(true)}
                className="font-[700] text-[#0C8F72] hover:underline cursor-pointer ml-1 inline-block"
              >
                {isUS
                  ? "Talking to an attorney is still free →"
                  : "Talking to a lawyer is still free →"}
              </button>
            </div>
          </div>

          {/* ════════════════════════════════════════════════════════
              RIGHT COLUMN: "YOUR DETAILS SO FAR" SIDEBAR (300px)
          ════════════════════════════════════════════════════════ */}
          <aside className="w-full lg:w-[300px] shrink-0 bg-[#EEF1F4] border border-[#DDE3E9] rounded-[12px] p-5">
            <div className="font-sans font-[800] text-[11px] leading-[17px] tracking-[0.5px] text-[#5A6B78] uppercase mb-1">
              YOUR DETAILS SO FAR
            </div>
            <h2 className="font-serif font-normal text-[16px] leading-[25px] text-[#062C55] mb-3">
              FairExit summary
            </h2>

            {/* Key-Value Summary List */}
            <div className="space-y-2 text-[13px] divide-y divide-[#D3DAE1]">
              <div className="flex items-center justify-between pt-2">
                <span className="text-[#5A6B78]">Union member</span>
                <span className="font-bold text-[#062C55]">{data.union || "No"}</span>
              </div>

              <div className="flex items-center justify-between pt-2">
                <span className="text-[#5A6B78]">Employment</span>
                <span className="font-bold text-[#062C55]">{data.employment || "Regular employee"}</span>
              </div>

              {Boolean(data.signed) && (
                <div className="flex items-center justify-between pt-2">
                  <span className="text-[#5A6B78]">Signed yet?</span>
                  <span className="font-bold text-[#062C55]">{data.signed}</span>
                </div>
              )}

              {Boolean(data.federal) && isCanada && (
                <div className="flex items-center justify-between pt-2">
                  <span className="text-[#5A6B78]">Federally regulated</span>
                  <span className="font-bold text-[#062C55]">{data.federal}</span>
                </div>
              )}

              <div className="flex items-center justify-between pt-2">
                <span className="text-[#5A6B78]">{isUS ? "State" : "Province"}</span>
                <span className="font-bold text-[#062C55]">
                  {data.provinceName || (isUS ? "New York" : "Ontario")}
                </span>
              </div>

              <div className="flex items-center justify-between pt-2">
                <span className="text-[#5A6B78]">Age</span>
                <span className="font-bold text-[#062C55]">{data.age || "52"}</span>
              </div>

              <div className="flex items-center justify-between pt-2">
                <span className="text-[#5A6B78]">Years of service</span>
                <span className="font-bold text-[#062C55]">{yearsShortDisplay}</span>
              </div>

              <div className="flex items-center justify-between pt-2">
                <span className="text-[#5A6B78]">Pay</span>
                <span className="font-bold text-[#062C55]">{payFormatted}</span>
              </div>

              <div className="flex items-start justify-between pt-2">
                <span className="text-[#5A6B78]">Occupation</span>
                <span className="font-bold text-[#062C55] text-right max-w-[150px]">
                  {data.role || "Middle management / Senior / Director"}
                </span>
              </div>

              {(isUS || ((!data.province || data.province === "ON" || data.provinceName === "Ontario") && data.federal !== "Yes")) && (
              <div className="flex items-center justify-between pt-2">
                <span className="text-[#5A6B78]">
                  {isUS ? "Employer size (100+ employees)" : "Employer payroll ≥ $2.5M"}
                </span>
                <span className="font-bold text-[#062C55]">
                  {data.payroll || (isUS ? "100+" : "Not sure")}
                </span>
              </div>
              )}

              <div className="flex items-center justify-between pt-2">
                <span className="text-[#5A6B78]">Other pay</span>
                <span className="font-bold text-[#062C55]">{data.otherPay || "None"}</span>
              </div>

              <div className="flex items-center justify-between pt-2">
                <span className="text-[#5A6B78]">New job yet?</span>
                <span className="font-bold text-[#062C55]">{data.newJob || "Not yet"}</span>
              </div>

              <div className="flex items-center justify-between pt-2">
                <span className="text-[#5A6B78]">Min-only clause</span>
                <span className="font-bold text-[#062C55]">{data.minClause || "No"}</span>
              </div>

              <div className="flex items-center justify-between pt-2">
                <span className="text-[#5A6B78]">Contract</span>
                <span className="font-bold text-[#062C55]">{data.contract || "Signed · role changed"}</span>
              </div>

              <div className="flex items-center justify-between pt-2">
                <span className="text-[#5A6B78]">How it ended</span>
                <span className="font-bold text-[#062C55]">{data.howEnded || "Laid off"}</span>
              </div>

              <div className="flex items-center justify-between pt-2">
                <span className="text-[#5A6B78]">Similar jobs nearby</span>
                <span className="font-bold text-[#062C55]">{data.market || "Some"}</span>
              </div>

              <div className="flex items-center justify-between pt-2">
                <span className="text-[#5A6B78]">Anything flagged</span>
                <span className="font-bold text-[#062C55]">{data.flagged || "Nothing unusual"}</span>
              </div>

              <div className="flex items-center justify-between pt-2">
                <span className="text-[#5A6B78]">Offer</span>
                <span className="font-bold text-[#062C55]">
                  {hasOffer ? offerDisplayCombined : (hasExtractedDocs ? "Not in documents" : "From your documents")}
                </span>
              </div>
            </div>

            {/* Bottom LIVE ESTIMATE Box (Canada) or SEVERANCE REVIEW READY Box (US) */}
            {isCanada ? (
              <div className="mt-5 pt-4 border-t border-[#D3DAE1]">
                <div className="font-sans font-[800] text-[10.5px] leading-[16px] tracking-[0.5px] text-[#5A6B78] uppercase mb-1">
                  LIVE ESTIMATE · NOT WHAT YOU&apos;RE OWED
                </div>
                <div className="font-serif font-[600] text-[20px] leading-[23px] text-[#0C8F72] mb-1">
                  {sidebarRangeFormatted}
                </div>
                <div className="font-sans text-[11.5px] leading-[16px] text-[#5A6B78] mb-1">
                  {data.noticeWeeks ? Number(Number(data.noticeWeeks).toFixed(2)) : 8} wks notice · court-awarded {courtMonthsDisplay}
                </div>
                <div className="font-sans text-[11.5px] leading-[16px] text-[#5A6B78] mb-3">
                  {hasOffer ? (
                    <>
                      <span className="font-bold">Your offer {offerFormatted}{showConditionalOfferSplit ? " either way" : ""}</span>{showConditionalOfferSplit ? ` (${ifSignedFormatted} if signed)` : ""} — near the floor
                    </>
                  ) : (
                    <>
                      <span className="font-bold">Your offer</span> — {hasExtractedDocs ? "not found in documents" : "added from your documents"}
                    </>
                  )}
                </div>

                {/* Status pill */}
                <div className="w-full py-2 px-3 rounded-[9px] bg-[#E5F5EE] border border-[#C7E6D6] flex items-center justify-center text-[#0C8F72] font-sans font-[700] text-[12px] leading-[18px]">
                  ✓ Enough to show your results
                </div>
              </div>
            ) : (
              <div className="mt-5 pt-4 border-t border-[#D3DAE1]">
                <div className="font-sans font-[800] text-[10.5px] leading-[16px] tracking-[0.5px] text-[#5A6B78] uppercase mb-1">
                  SEVERANCE REVIEW READY
                </div>
                <div className="font-serif font-[600] text-[20px] leading-[23px] text-[#0C8F72] mb-1">
                  {hasOffer ? offerDisplayCombined : (hasExtractedDocs ? "Not in documents" : "From your documents")}
                </div>
                <div className="font-sans text-[11.5px] leading-[16px] text-[#5A6B78] mb-3">
                  Federal &amp; state rules · Release terms &amp; deadlines
                </div>

                {/* Status pill */}
                <div className="w-full py-2 px-3 rounded-[9px] bg-[#E5F5EE] border border-[#C7E6D6] flex items-center justify-center text-[#0C8F72] font-sans font-[700] text-[12px] leading-[18px]">
                  ✓ Enough to show your results
                </div>
              </div>
            )}
          </aside>
        </div>
      </main>

      {/* ── MODALS ── */}
      <ReportVideoModal
        isOpen={videoModalOpen}
        onClose={() => setVideoModalOpen(false)}
        onUnlock={scrollToCheckout}
        country={isUS ? "US" : "CA"}
      />

      <TermsConditionsModal
        isOpen={termsModalOpen}
        onClose={() => setTermsModalOpen(false)}
        country={isUS ? "US" : "CA"}
        initialAccepted={termsAccepted}
        onAllAccepted={() => {
          setTermsAccepted(true);
          setTermsModalOpen(false);
          proceedToPayment();
        }}
      />

      {/* ── STEP 3: SECURE CHECKOUT DIALOG ── */}
      <CheckoutDialog
        isOpen={checkoutDialogOpen}
        onClose={() => setCheckoutDialogOpen(false)}
        email=""
        amount={isUS ? "$59.00 USD" : "$59.00 CAD"}
        taxNote={isUS ? "applicable sales tax" : "applicable tax"}
        isProcessing={isPaying || !isPaymentModeResolved}
        errorMessage={payError || configError}
        onPay={async () => {
          await handleDialogPay();
        }}
      />

      {/* ── MOBILE STICKY BOTTOM BAR (as shown in phone screenshot) ── */}
      <div className="sm:hidden fixed bottom-0 left-0 right-0 z-30 bg-[#062C55] text-white px-4 py-3 flex items-center justify-between shadow-2xl border-t border-white/10">
        <div>
          <div className="font-sans font-[700] text-[13px] text-white">Your full report</div>
          <div className="font-sans text-[11px] text-[#A2B4C5]">$59 {isUS ? "USD" : "CAD"} · one-time</div>
        </div>
        <button
          type="button"
          onClick={scrollToCheckout}
          className="px-4 py-2 rounded-[9px] bg-[#12C79A] hover:bg-[#0EB28D] text-white font-sans font-[800] text-[13.5px] transition flex items-center gap-1 shadow-sm"
        >
          Unlock →
        </button>
      </div>

      <AskLawyerModal
        isOpen={lawyerModalOpen}
        onClose={() => setLawyerModalOpen(false)}
        country={data.country === "US" ? "US" : "CA"}
        regionName={data.provinceName}
        caseId={caseId || undefined}
        sourcePage="/report/pricing"
        enquiryType="ask_lawyer"
      />
    </div>
  );
}
