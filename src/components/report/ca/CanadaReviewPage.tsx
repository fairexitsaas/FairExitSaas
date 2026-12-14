"use client";
"use no memo";

import React, { useState, useEffect, useRef, useMemo } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { getReportInputs, saveReportInputs, ReportInputs, isBonusInOtherPay, pickExtractedFact, buildReportStepUrl, readConfirmedAnswers, writeConfirmedAnswers } from "@/lib/report-storage";
import { ROLE_OPTIONS, resolveRoleOption } from "@/lib/roles";
import { resolveDocumentOfferFromFacts, summarizePayments } from "@/lib/payments";
import {
  formatDurationForMeta,
  formatDurationValue,
  formatLegacyDecimalDuration,
  hasExplicitYearsMonthsMeta,
  isLegacyDecimalDurationMeta,
  parseDurationInput,
  validateYearsMonthsStrings,
} from "@/lib/duration";
import { YearsMonthsField } from "@/components/report/YearsMonthsField";
export { isBonusInOtherPay };
import { fairexit, FairExitApiError } from "@/lib/api/fairexit";
import { useErrorModal } from "@/context/ErrorModalContext";
import PaidReportReadyPage from "@/components/report/PaidReportReadyPage";
import ChangeJurisdictionModal from "@/components/report/ChangeJurisdictionModal";
import { InlineMismatchPrompt, findMismatches, type Mismatch, type Rows } from "@/components/report/mismatch-row";
import { InlineOfferConflictBanner } from "@/components/report/InlineOfferConflictBanner";
import "@/components/report/mismatch-row.css";
import {
  buildMismatchRows,
  extractDocAge,
  extractDocAnnualPay,
  extractDocYearsOfService,
  findUnresolvedMismatches,
  applySingleMismatchChoice,
  parseOfferNumber,
  toPlainReportErrorMessage,
} from "@/lib/confirmation-mismatch";

interface CanadaReviewPageProps {
  caseId?: string | null;
  cs?: { id?: string; [key: string]: unknown } | null;
  onContinue?: (targetStep?: string) => void;
}

// Round 7 follow-up: a row the server holds as "waiting" (the second look found a different value in the
// document) shows the "We looked again" card, also after a reload.
function secondLookFrom(mr: any): Partial<ReviewItem> {
  const p = mr?.pendingSecondLook;
  if (!p || mr.status) return { secondLookPending: false };
  return {
    value: String(p.yourDisplay ?? p.yourValue ?? ""),
    originalDocumentValue: String(p.documentDisplay || mr.docDisplay || (mr.docValue != null ? mr.docValue : "")),
    userChanged: true,
    userChangeAck: false,
    showSecondLook: true,
    confirmed: false,
    secondLookPending: true,
  };
}

interface ReviewItem {
  id: string;
  label: string;
  value: string;
  originalDocumentValue?: string;
  offerBreakdown?: {
    paidEitherWay: number;
    conditionalAdded: number;
    ifSigned: number;
    isUserOverride?: boolean;
  } | null;
  source: string;
  isOptional?: boolean;
  citation?: string;
  hasOnlyChange?: boolean;
  warningNote?: string;
  confirmed?: boolean;
  userChanged?: boolean;
  userChangeAck?: boolean;
  isEditingInline?: boolean;
  inlineInputValue?: string;
  isLegacyDecimal?: boolean;
  showPlausibilityAlert?: boolean;
  isReReading?: boolean;
  showSecondLook?: boolean;
  /** Round 7 follow-up: the server holds this answer as "waiting" until the person picks a value. */
  secondLookPending?: boolean;
  /** Round 7 #3: ticked again from this device's saved confirmations; still to be sent to the server. */
  localRestored?: boolean;
  section: "you" | "offer" | "contract";
}

const MONTHS_MAP: Record<string, string> = {
  jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
  jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
};
// Round 6 #6: dates read in full, e.g. "December 21, 2026".
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function parseDateToISO(str?: string): string {
  if (!str) return "";
  const m = str.match(/([a-zA-Z]{3,})\s+([0-9]{1,2}),?\s+([0-9]{4})/);
  if (m) {
    const mon = MONTHS_MAP[m[1].toLowerCase().slice(0, 3)];
    const day = m[2].padStart(2, "0");
    const yr = m[3];
    if (mon) return `${yr}-${mon}-${day}`;
  }
  return "";
}

function formatDateFromISO(iso: string): string {
  if (!iso) return "";
  const parts = iso.split("-").map(Number);
  if (parts.length === 3) {
    const [y, m, d] = parts;
    if (m >= 1 && m <= 12 && !isNaN(d) && !isNaN(y)) {
      return `${MONTH_NAMES[m - 1]} ${d}, ${y}`;
    }
  }
  return iso;
}

export interface CAFieldConfig {
  type: "select" | "date" | "dollar" | "number" | "text";
  label: string;
  options?: string[];
  placeholder?: string;
  formatSave?: (val: string) => string;
}

export const CA_KEY_MAP: Record<string, string> = {
  province: "province",
  employee_name: "employee_name",
  employer_name: "employer_name",
  age: "age",
  years: "years",
  salary: "pay",
  role: "role",
  howEnded: "ended",
  offerMoney: "offer_amount",
  pay_rate: "pay_rate",
  document_place: "document_place",
  offerNotice: "notice_weeks",
  offerVacation: "vacation_on_notice",
  offerLastDay: "last_day",
  offerNoticeWorked: "working_notice_weeks",
  offerDecideBy: "sign_by",
  offerRelease: "release_required",
  offerBenefitsEnd: "benefits_end",
  contractLimit: "min_only_clause",
  contractStartDate: "contract_start",
  contractJobTitle: "job_title_contract",
};

export const CA_FIELD_CONFIGS: Record<string, CAFieldConfig> = {
  employee_name: {
    type: "text",
    label: "Your name",
    placeholder: "e.g. Jordan Taylor",
  },
  employer_name: {
    type: "text",
    label: "Employer",
    placeholder: "e.g. Empire Harbor Analytics",
  },
  pay_rate: {
    type: "text",
    label: "Pay rate",
    placeholder: "e.g. $32.00 per hour or $75,000 / year",
  },
  document_place: {
    type: "text",
    label: "Place in documents",
    placeholder: "e.g. Ontario, Canada",
  },
  province: {
    type: "select",
    label: "Choose province",
    options: [
      "Ontario",
      "British Columbia",
      "Alberta",
      "Nova Scotia",
      "Saskatchewan",
      "Manitoba",
      "New Brunswick",
      "Newfoundland and Labrador",
      "Prince Edward Island",
    ],
  },
  age: {
    type: "number",
    label: "Age in years",
    placeholder: "e.g. 52",
    formatSave: (v) => v.replace(/[^0-9]/g, "") || v,
  },
  years: {
    type: "number",
    label: "How long did you work there?",
    placeholder: "e.g. 14",
    formatSave: (v) => {
      const parsed = parseDurationInput(v, { preserveLegacyDecimal: true });
      if (!parsed) return v;
      return parsed.hasExplicitMonths ? parsed.text : formatLegacyDecimalDuration(parsed.decimalYears, "long");
    },
  },
  salary: {
    type: "dollar",
    label: "Amount in dollars",
    placeholder: "110000",
    formatSave: (v) => {
      const num = Number(v.replace(/[^0-9]/g, ""));
      return num ? `${num.toLocaleString()}` : v;
    },
  },
  role: {
    type: "select",
    label: "Choose one",
    options: ROLE_OPTIONS.map((r) => r.label),
  },
  howEnded: {
    type: "select",
    label: "Choose one",
    options: [
      "Laid off, no cause",
      "Terminated for cause",
      "Constructive dismissal",
      "Quit",
      "Contract ended",
    ],
  },
  offerMoney: {
    type: "dollar",
    label: "Amount in dollars",
    placeholder: "24000",
    formatSave: (v) => {
      const num = Number(v.replace(/[^0-9]/g, ""));
      return num ? `${num.toLocaleString()}` : v;
    },
  },
  offerNotice: {
    type: "text",
    label: "Notice or pay in place of notice",
    placeholder: "e.g. 8 weeks of pay",
  },
  offerVacation: {
    type: "select",
    label: "Choose one",
    options: ["Not mentioned", "Included in notice", "Paid separately", "None"],
  },
  offerLastDay: {
    type: "date",
    label: "Select date",
    placeholder: "Oct 31, 2026",
  },
  offerNoticeWorked: {
    type: "text",
    label: "Notice you already worked",
    placeholder: "e.g. None or 2 weeks",
  },
  offerDecideBy: {
    type: "date",
    label: "Select date",
    placeholder: "Nov 14, 2026",
  },
  offerRelease: {
    type: "select",
    label: "Choose one",
    options: ["Yes, a full release", "No release required", "Not mentioned"],
  },
  offerBenefitsEnd: {
    type: "date",
    label: "Select date",
    placeholder: "Oct 31, 2026",
  },
  contractLimit: {
    type: "select",
    label: "Choose one",
    options: ["Yes", "No", "Unclear"],
  },
  contractStartDate: {
    type: "date",
    label: "Select start date",
    placeholder: "Mar 4, 2013",
  },
  contractJobTitle: {
    type: "text",
    label: "Job title when hired",
    placeholder: "e.g. Senior Analyst",
  },
};

export default function CanadaReviewPage({
  caseId,
  cs,
  onContinue,
}: CanadaReviewPageProps) {
  const { showErrorModal } = useErrorModal();
  const router = useRouter();
  const [isDone, setIsDone] = useState(false);
  const [data] = useState<ReportInputs>(() => getReportInputs());
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [buildError, setBuildError] = useState("");
  const [isBuilding, setIsBuilding] = useState(false);
  const buildSubmitLock = useRef(false);
  const navigateToClearerCopyUpload = () => {
    router.push(buildReportStepUrl({ step: "upload", caseId: caseId || cs?.id, country: "CA" }));
  };
  // Change 21: Location mismatch state & modal
  const [locationMismatch, setLocationMismatch] = useState<{
    detected: boolean;
    documentPlace?: string | null;
    selectedPlace?: string;
    message?: string | null;
    documentCountry?: "CA" | "US" | null;
    documentRegion?: string | null;
    docPlace?: string;
    chosen?: string;
  } | null>(null);
  const [locationMismatchDismissed, setLocationMismatchDismissed] = useState(false);
  const [showChangeRegionModal, setShowChangeRegionModal] = useState(false);

  // Round 2 Fix 3: Age & annual pay mismatch resolution state
  const [reviewLoaded, setReviewLoaded] = useState<boolean>(() => !(caseId || cs?.id));
  const [mismatchRows, setMismatchRows] = useState<Rows>({});
  const [mismatchSavingKey, setMismatchSavingKey] = useState<string | null>(null);
  const [mismatchErrorByKey, setMismatchErrorByKey] = useState<Record<string, string>>({});
  const resolvedMismatchKeysRef = useRef<Set<string>>(new Set());
  const reviewContextRef = useRef<{
    answers?: any;
    data?: ReportInputs;
    facts?: any[];
    checkRows?: Record<string, any>;
    conflicts?: any[];
  } | null>(null);
  const offerResolvedLocallyRef = useRef<boolean>(false);
  const contractResolvedLocallyRef = useRef<boolean>(false);
  const yearsResolvedLocallyRef = useRef<boolean>(false);
  const reviewRootRef = useRef<HTMLDivElement>(null);
  const [conflictBlockNotice, setConflictBlockNotice] = useState<string>("");


  // Resolved intake answers (from server case answers or client storage)
  const answers = (cs?.answers as Record<string, any>) || {};
  const intakeOfferNum = parseOfferNumber(answers.offer) ?? parseOfferNumber(data.offer);

  // ══════════════════════════════════════════════════════════
  // Section 1: Conflict resolution ("Check these first")
  // ══════════════════════════════════════════════════════════
  const [hasOfferConflict, setHasOfferConflict] = useState<boolean>(false);
  const [docOfferDisplay, setDocOfferDisplay] = useState<string>("");
  const [docOfferNumeric, setDocOfferNumeric] = useState<number | null>(null);
  const [docOfferBreakdown, setDocOfferBreakdown] = useState<{
    paidEitherWay: number;
    conditionalAdded: number;
    ifSigned: number;
  } | null>(null);
  const [docOfferQuote, setDocOfferQuote] = useState<string>("");
  const [docOfferWhere, setDocOfferWhere] = useState<string>("");
  const [intakeOfferDisplay, setIntakeOfferDisplay] = useState<string>(intakeOfferNum ? `$${intakeOfferNum.toLocaleString()}` : "");
  const [offerConflictChoice, setOfferConflictChoice] = useState<"letter" | "intake" | "custom" | null>(null);
  const [offerConflictBusy, setOfferConflictBusy] = useState(false);
  const [offerConflictError, setOfferConflictError] = useState("");
  const [showOfferConflictCustom, setShowOfferConflictCustom] = useState(false);
  const [offerConflictCustomVal, setOfferConflictCustomVal] = useState("");

  // Contract limit conflict: Contract says yes, intake says no
  const [hasContractConflict, setHasContractConflict] = useState<boolean>(false);
  const [docContractLimitDisplay, setDocContractLimitDisplay] = useState<string>("");
  const [docContractLimitQuote, setDocContractLimitQuote] = useState<string>("");
  const [docContractLimitWhere, setDocContractLimitWhere] = useState<string>("");
  const [intakeContractLimitDisplay, setIntakeContractLimitDisplay] = useState<string>("");
  const [contractConflictChoice, setContractConflictChoice] = useState<"contract" | "told" | "custom" | null>(null);
  const [contractConflictBusy, setContractConflictBusy] = useState(false);
  const [contractConflictError, setContractConflictError] = useState("");
  const [showContractConflictCustom, setShowContractConflictCustom] = useState(false);
  const [contractConflictCustomVal, setContractConflictCustomVal] = useState("");

  // Years of service conflict (contract start date vs typed years)
  const [hasYearsConflict, setHasYearsConflict] = useState<boolean>(false);
  const [docYearsValue, setDocYearsValue] = useState<number | null>(null);
  const [docYearsDisplay, setDocYearsDisplay] = useState<string>("");
  const [docYearsQuote, setDocYearsQuote] = useState<string>("");
  const [docYearsWhere, setDocYearsWhere] = useState<string>("");
  const [intakeYearsDisplay, setIntakeYearsDisplay] = useState<string>("");
  const [yearsConflictChoice, setYearsConflictChoice] = useState<"contract" | "told" | null>(null);
  const [yearsConflictBusy, setYearsConflictBusy] = useState(false);
  const [yearsConflictError, setYearsConflictError] = useState("");
  const pendingSavesRef = useRef<Promise<unknown>[]>([]);
  // Round 7 #3: true once the server's review data loaded, so the saved confirmations can be merged and kept.
  const reviewLoadOkRef = useRef(false);
  const inFlightChangeByKeyRef = useRef<Record<string, Promise<unknown>>>({});
  const trackPendingSave = (p: Promise<unknown>, factKey?: string) => {
    const safe = p.catch(() => null);
    pendingSavesRef.current.push(safe);
    if (factKey) inFlightChangeByKeyRef.current[factKey] = safe;
    return safe;
  };
  // Round 7 #3: a confirmation the server did not save is un-ticked and the person is told to tap it again.
  const markNotSaved = (itemId: string | null, label: string) => {
    if (itemId) {
      setItems((prev) => prev.map((i) => (i.id === itemId ? { ...i, confirmed: false, userChangeAck: i.userChanged ? false : i.userChangeAck } : i)));
    }
    setBuildError(`"${label}" was not saved. Please tap it again.`);
  };
  // Round 7 follow-up: a "Yes" only stays ticked when the server's reply counts the row.
  const serverRowFrom = (res: any, factKey: string): any => {
    const groups = res?.review?.reviewModel?.groups;
    if (!Array.isArray(groups)) return null;
    let srv: any = null;
    for (const g of groups) for (const r of g?.rows || []) if (r?.key === factKey) srv = r;
    return srv;
  };
  const checkServerSave = (res: any, itemId: string, factKey: string, label: string, opts: { syncValue?: boolean } = {}) => {
    const srv = serverRowFrom(res, factKey);
    if (!srv) return;
    if (!srv.counted) {
      markNotSaved(itemId, label);
      return;
    }
    if ((srv.status === "not_in_docs" || opts.syncValue) && srv.display) {
      setItems((prev) => prev.map((i) => (i.id === itemId ? { ...i, value: srv.display, ...(opts.syncValue ? { originalDocumentValue: srv.docDisplay || i.originalDocumentValue } : {}) } : i)));
    }
  };
  // Round 7 follow-up: after a change, the server either saved it (the document says the same) or holds it
  // as "waiting" (the document says something else): show the "We looked again" card only then.
  const applyChangeReply = (res: any, itemId: string, factKey: string) => {
    const srv = serverRowFrom(res, factKey);
    if (!srv) return;
    if (srv.counted) {
      setItems((prev) => prev.map((i) => (i.id === itemId ? { ...i, confirmed: true, userChanged: srv.status === "corrected", userChangeAck: srv.status === "corrected" ? !srv.needsChangeAck : i.userChangeAck, showSecondLook: false, secondLookPending: false } : i)));
      return;
    }
    if (srv.pendingSecondLook) {
      setItems((prev) => prev.map((i) => (i.id === itemId ? { ...i, ...secondLookFrom(srv), value: i.value } : i)));
    }
  };
  const isBlankReviewValue = (val: string | undefined | null) => {
    const s = String(val ?? "").trim().toLowerCase();
    return (
      !s ||
      s === "—" ||
      s === "-" ||
      s === "not in your documents yet" ||
      s === "not in your documents" ||
      s === "not in your letter" ||
      s === "not in your contract" ||
      s === "not mentioned" ||
      s === "not specified" ||
      s === "not added" ||
      s === "not answered"
    );
  };
  const applyPaymentItemsToOffer = <
    T extends {
      id: string;
      value: string;
      offerBreakdown?: any;
      userChanged?: boolean;
      userChangeAck?: boolean;
    },
  >(
    nextItems: T[],
    forceUpdate = false,
  ): T[] => {
    const payFacts = nextItems
      .filter((it) => /^payment_items_\d+$/.test(it.id) && it.value && !isBlankReviewValue(it.value))
      .map((it) => ({ key: it.id, value: it.value }));
    if (!payFacts.length) return nextItems;
    const summary = summarizePayments(null, payFacts);
    if (!summary.hasOfferPayments) return nextItems;
    saveReportInputs({ offer: summary.ifSigned, offerSource: "document" });
    return nextItems.map((it) => {
      if (it.id !== "offerMoney") return it;
      const hasOverride = !forceUpdate && (offerConflictChoice === "custom" || it.offerBreakdown?.isUserOverride || it.userChangeAck);
      if (hasOverride) return it;
      return {
        ...it,
        value: `$${summary.ifSigned.toLocaleString()}`,
        offerBreakdown: {
          paidEitherWay: summary.paidEitherWay,
          conditionalAdded: summary.conditionalAdded,
          ifSigned: summary.ifSigned,
          owedAnywayTotal: summary.owedAnywayTotal,
          hasOfferPayments: true,
          hasConditionalSplit: summary.conditionalAdded > 0,
          isUserOverride: false,
        },
      };
    });
  };

  // ══════════════════════════════════════════════════════════
  // Section 2: Missing numbers ("We need one more number")
  // ══════════════════════════════════════════════════════════
  const [workingWeeks, setWorkingWeeks] = useState<string>("");
  const [workingWeeksSaved, setWorkingWeeksSaved] = useState<boolean>(false);

  // Bonus question (Canada only, when person had bonus in other pay)
  const isBonusSelected = useMemo(() => isBonusInOtherPay(answers, data), [answers, data]);
  const [hasBonusQuestion, setHasBonusQuestion] = useState<boolean>(isBonusSelected);

  useEffect(() => {
    setHasBonusQuestion(isBonusSelected);
  }, [isBonusSelected]);
  const [bonusAmount, setBonusAmount] = useState<string>("");
  const [bonusSaved, setBonusSaved] = useState<boolean>(false);
  // Round 7 follow-up: the "one more number" boxes ask only what the documents don't say.
  const [workedHasDocValue, setWorkedHasDocValue] = useState<boolean>(false);
  const [bonusDoc, setBonusDoc] = useState<{ value: number; display: string } | null>(null);

  // Modal for "See the words" citation preview
  const [activeCitation, setActiveCitation] = useState<{ title: string; text: string } | null>(null);

  // ══════════════════════════════════════════════════════════
  // Review Items for Sections 3, 4, 5
  // ══════════════════════════════════════════════════════════
  const [items, setItems] = useState<ReviewItem[]>([
    // Section 3: About you (8 items)
    {
      id: "province",
      section: "you",
      label: "Province",
      value: (() => {
        // Round 7 #8: the case's region comes first; this browser's stored answers only when there is no case; no Ontario guess.
        const v = (cs?.jurisdiction as any)?.name || answers.provinceName || (cs ? "" : data.provinceName || data.province) || "";
        return /^(fed|ca-fed|federally regulated \(canada labour code\))$/i.test(String(v).trim()) ? "Federal (Canada Labour Code)" : v;
      })(),
      source: "From your answers",
      confirmed: false,
    },
    {
      id: "employee_name",
      section: "you",
      label: "Your name",
      value: answers.employee_name || answers.name || answers.full_name || data.employee_name || "",
      originalDocumentValue: "",
      source: "Your letter",
      citation: "",
      confirmed: false,
    },
    {
      id: "employer_name",
      section: "you",
      label: "Employer",
      value: answers.employer_name || answers.employer || answers.company || data.employer_name || "",
      originalDocumentValue: "",
      source: "Your letter",
      citation: "",
      confirmed: false,
    },
    {
      id: "age",
      section: "you",
      label: "Age",
      value: answers.age !== undefined && answers.age !== null ? String(answers.age) : (data.age ? String(data.age) : ""),
      source: "From your answers",
      confirmed: false,
    },
    {
      id: "years",
      section: "you",
      label: "Years on the job",
      value: answers.years !== undefined && answers.years !== null
        ? formatDurationForMeta(answers.years, answers, "long")
        : (data.years ? formatDurationForMeta(data.years, data, "long") : ""),
      isLegacyDecimal: answers.years !== undefined && answers.years !== null
        ? isLegacyDecimalDurationMeta(answers)
        : isLegacyDecimalDurationMeta(data),
      source: "From your answers",
      confirmed: false,
    },
    {
      id: "salary",
      section: "you",
      label: "Pay per year",
      value: answers.salary ? `$${Number(answers.salary).toLocaleString()}` : (data.salary ? `$${Number(data.salary).toLocaleString()}` : ""),
      source: "From your answers",
      confirmed: false,
    },
    {
      id: "role",
      section: "you",
      label: "Your role",
      value: answers.roleLabel || answers.role || (answers.roleKey ? resolveRoleOption(answers).label : data.role) || "",
      source: "From your answers",
      confirmed: false,
    },
    {
      id: "howEnded",
      section: "you",
      label: "How your job ended",
      value: answers.howEnded || data.howEnded || "",
      source: "From your answers",
      confirmed: false,
    },

    // Section 4: Your offer (10 items)
    {
      id: "offerMoney",
      section: "offer",
      label: "Money offered",
      value: intakeOfferNum ? `$${intakeOfferNum.toLocaleString()}` : "",
      originalDocumentValue: "",
      source: "Your letter",
      citation: "",
      confirmed: false,
    },
    {
      id: "pay_rate",
      section: "offer",
      label: "Pay rate",
      value: "",
      originalDocumentValue: "",
      source: "Your letter",
      citation: "",
      confirmed: false,
    },
    {
      id: "document_place",
      section: "offer",
      label: "Place in documents",
      value: "",
      originalDocumentValue: "",
      source: "Your letter",
      citation: "",
      confirmed: false,
    },
    {
      id: "offerNotice",
      section: "offer",
      label: "Notice or pay in place of notice",
      value: "",
      originalDocumentValue: "",
      source: "Your letter",
      citation: "",
      confirmed: false,
    },
    {
      id: "offerVacation",
      section: "offer",
      label: "Vacation pay on that notice",
      value: "",
      originalDocumentValue: "",
      source: "Your letter",
      citation: "",
      confirmed: false,
    },
    {
      id: "offerLastDay",
      section: "offer",
      label: "Last day of work",
      value: "",
      originalDocumentValue: "",
      source: "Your letter",
      citation: "",
      confirmed: false,
    },
    {
      id: "offerNoticeWorked",
      section: "offer",
      label: "Notice you already worked",
      value: "Not in your documents yet",
      originalDocumentValue: "Not in your documents yet",
      source: "Your letter",
      hasOnlyChange: true,
      confirmed: false,
    },
    {
      id: "offerDecideBy",
      section: "offer",
      label: "Decide by",
      value: "",
      originalDocumentValue: "",
      source: "Your letter",
      citation: "",
      confirmed: false,
    },
    {
      id: "offerRelease",
      section: "offer",
      label: "You must sign a release to get it",
      value: "",
      originalDocumentValue: "",
      source: "Your letter",
      citation: "",
      confirmed: false,
    },
    {
      id: "offerBenefitsEnd",
      section: "offer",
      label: "Benefits end",
      value: "",
      originalDocumentValue: "",
      source: "Your letter",
      citation: "",
      confirmed: false,
    },

    // Section 5: Your contract (3 items)
    {
      id: "contractLimit",
      section: "contract",
      label: "Limits you to the legal minimum",
      value: "",
      originalDocumentValue: "",
      source: "Your contract",
      citation: "",
      confirmed: false,
    },
    {
      id: "contractStartDate",
      section: "contract",
      label: "Start date",
      value: "",
      originalDocumentValue: "",
      source: "Your contract",
      citation: "",
      confirmed: false,
    },
    {
      id: "contractJobTitle",
      section: "contract",
      label: "Job title when hired",
      value: "",
      originalDocumentValue: "",
      source: "Your contract",
      isOptional: true,
      citation: "",
      confirmed: false,
    },
  ]);

    // Overall declaration checkbox
  const [declaredCorrect, setDeclaredCorrect] = useState(false);

  // Load real extracted facts and saved review data from backend
  useEffect(() => {
    const activeCaseId = caseId || cs?.id;
    if (!activeCaseId) return;

    fairexit.getReviewData(activeCaseId).then((res) => {
      if (!res) return;
      const facts: any[] = res.originalExtractedFacts || [];
      const corrections: Record<string, any> = res.correctedFacts || {};
      const checkRows: Record<string, any> = res.checkState?.rows || {};
      const conflicts: any[] = res.reviewModel?.conflicts || [];
      const missingList: any[] = res.reviewModel?.missing || [];
      if (res.reviewModel?.locationMismatch?.detected) {
        setLocationMismatch(res.reviewModel.locationMismatch);
      }

      // 1. Process Offer Conflict (C1: sum payment_items totals via resolveDocumentOfferFromFacts)
      const confOffer = conflicts.find((c: any) => c.key === 'offer_amount');
      const fOffer = pickExtractedFact(facts, 'offer_amount');
      const docOfferResolved = resolveDocumentOfferFromFacts(facts);
      const modelOfferRowInit = (res.reviewModel?.groups || [])
        .flatMap((g: any) => g.rows || [])
        .find((r: any) => r.key === 'offer_amount');
      const rawOfferBreakdown =
        confOffer?.document?.offerBreakdown ??
        modelOfferRowInit?.offerBreakdown ??
        (docOfferResolved.hasConditionalSplit
          ? {
              paidEitherWay: docOfferResolved.paidEitherWay!,
              conditionalAdded: docOfferResolved.conditionalAdded,
              ifSigned: docOfferResolved.ifSigned!,
            }
          : null);
      const validOfferBreakdown =
        rawOfferBreakdown && Number(rawOfferBreakdown.conditionalAdded) > 0
          ? {
              paidEitherWay: Number(rawOfferBreakdown.paidEitherWay) || 0,
              conditionalAdded: Number(rawOfferBreakdown.conditionalAdded) || 0,
              ifSigned: Number(rawOfferBreakdown.ifSigned) || 0,
            }
          : null;
      const dOfferNum =
        typeof confOffer?.document?.value === 'number'
          ? confOffer.document.value
          : docOfferResolved.amount ?? (fOffer?.value ? Number(String(fOffer.value).replace(/[^0-9.]/g, '')) : null);
      setDocOfferNumeric(typeof dOfferNum === 'number' && Number.isFinite(dOfferNum) ? dOfferNum : null);
      setDocOfferBreakdown(validOfferBreakdown);
      const iOfferNum = parseOfferNumber(res?.answers?.offer) ?? intakeOfferNum;
      const offerRowStatus = checkRows.offer_amount?.status;
      const offerAlreadyResolved =
        offerResolvedLocallyRef.current ||
        offerRowStatus === 'confirmed' ||
        offerRowStatus === 'corrected' ||
        offerRowStatus === 'not_sure' ||
        Boolean(corrections.offer_amount);

      // Sync extracted document facts into storage
      const fSignBy = pickExtractedFact(facts, 'sign_by');
      const fDays = pickExtractedFact(facts, 'days_to_decide');
      const fRelease = pickExtractedFact(facts, 'release_required');
      const fName = pickExtractedFact(facts, 'employee_name');
      const fEmployer = pickExtractedFact(facts, 'employer_name');
      const syncUpdates: Partial<ReportInputs> = {
        documentsExtracted: true,
        extractionStatus: "success",
        documentOfferFound: Boolean(dOfferNum && dOfferNum > 0),
        documentReleaseFound: Boolean(fRelease?.value),
        documentSignByFound: Boolean(fSignBy?.value || fDays?.value),
      };
      if (dOfferNum !== null && dOfferNum > 0) {
        syncUpdates.offer = dOfferNum;
        syncUpdates.offerSource = "document";
      }
      if (fSignBy?.value) {
        syncUpdates.signByDays = String(fSignBy.value);
        syncUpdates.signBySource = "document";
      } else if (fDays?.value) {
        syncUpdates.signByDays = `${fDays.value} days to decide`;
        syncUpdates.signBySource = "document";
      }
      if (fDays?.value) syncUpdates.daysToDecide = fDays.value;
      if (fRelease?.value) {
        syncUpdates.releaseRequired = String(fRelease.value);
        syncUpdates.releaseRequiredSource = "document";
      }
      if (fName?.value) syncUpdates.employee_name = String(fName.value);
      if (fEmployer?.value) syncUpdates.employer_name = String(fEmployer.value);
      saveReportInputs(syncUpdates);

      let docOffVal = "";
      let intakeOffVal = "";
      const matchesDocGuaranteed = Boolean(
        validOfferBreakdown &&
          validOfferBreakdown.paidEitherWay > 0 &&
          iOfferNum !== null &&
          Math.abs(validOfferBreakdown.paidEitherWay - iOfferNum) < 1
      );
      const offerConflictDetected =
        !offerAlreadyResolved &&
        (Boolean(confOffer) ||
          (dOfferNum !== null &&
            iOfferNum !== null &&
            Math.abs(dOfferNum - iOfferNum) >= 1 &&
            !matchesDocGuaranteed));

      if (!offerAlreadyResolved && confOffer) {
        setHasOfferConflict(true);
        docOffVal = dOfferNum !== null ? `$${dOfferNum.toLocaleString()}` : (confOffer.document.display || String(fOffer?.value || ""));
        intakeOffVal = confOffer.answers.display || (iOfferNum ? `$${iOfferNum.toLocaleString()}` : "");
        setDocOfferDisplay(docOffVal);
        setDocOfferQuote(confOffer.document.quote || docOfferResolved.quote || fOffer?.quote || "");
        setDocOfferWhere(confOffer.document.where || docOfferResolved.where || fOffer?.where || "");
        setIntakeOfferDisplay(intakeOffVal);
      } else if (!offerAlreadyResolved && dOfferNum !== null && iOfferNum !== null && Math.abs(dOfferNum - iOfferNum) >= 1) {
        setHasOfferConflict(true);
        docOffVal = `$${dOfferNum.toLocaleString()}`;
        intakeOffVal = `$${iOfferNum.toLocaleString()}`;
        setDocOfferDisplay(docOffVal);
        setDocOfferQuote(docOfferResolved.quote || fOffer?.quote || "");
        setDocOfferWhere(docOfferResolved.where || fOffer?.where || "");
        setIntakeOfferDisplay(intakeOffVal);
      } else {
        setHasOfferConflict(false);
        if (dOfferNum !== null) {
          docOffVal = `$${dOfferNum.toLocaleString()}`;
          setDocOfferDisplay(docOffVal);
        }
        if (iOfferNum !== null) {
          intakeOffVal = `$${iOfferNum.toLocaleString()}`;
          setIntakeOfferDisplay(intakeOffVal);
        }
      }

      // 2. Process Contract Conflict
      const confMin = conflicts.find((c: any) => c.key === 'min_only_clause');
      const fMin = facts.find((f: any) => f.key === 'min_only_clause');
      const iMin = answers.minClause || data.minClause;
      const contractAlreadyResolved =
        contractResolvedLocallyRef.current ||
        checkRows.min_only_clause?.status === 'confirmed' ||
        checkRows.min_only_clause?.status === 'corrected' ||
        checkRows.min_only_clause?.status === 'not_sure' ||
        Boolean(corrections.min_only_clause);

      if (!contractAlreadyResolved && confMin) {
        setHasContractConflict(true);
        setDocContractLimitDisplay(confMin.document.display || "Yes, it limits me");
        setDocContractLimitQuote(confMin.document.quote || fMin?.quote || "");
        setDocContractLimitWhere(confMin.document.where || fMin?.where || "");
        setIntakeContractLimitDisplay(confMin.answers.display || (iMin === 'no' ? "No, it doesn't limit me" : "No"));
      } else if (!contractAlreadyResolved && fMin?.value && /yes|limit|minimum/i.test(fMin.value) && (iMin === 'no' || iMin === 'unsure' || !iMin)) {
        setHasContractConflict(true);
        setDocContractLimitDisplay("Yes, it limits me");
        setDocContractLimitQuote(fMin.quote || "");
        setDocContractLimitWhere(fMin.where || "");
        setIntakeContractLimitDisplay("No, it doesn't limit me");
      } else {
        setHasContractConflict(false);
      }

      // 2b. Process Years of Service Conflict (hire / contract start date vs typed years)
      const activeAnsYears = res?.answers || answers;
      const confYears = conflicts.find((c: any) => c.key === 'years');
      const localYearsConflict = !confYears
        ? extractDocYearsOfService({ facts, checkRows, answers: activeAnsYears, isUS: false })
        : null;
      const yearsAlreadyResolved =
        yearsResolvedLocallyRef.current ||
        Boolean(checkRows.years?.status) ||
        Boolean(corrections.years);
      const yearsConflictDetected = Boolean((confYears || localYearsConflict) && !yearsAlreadyResolved);
      if (yearsConflictDetected) {
        if (confYears) {
          setHasYearsConflict(true);
          const dv = typeof confYears.document?.value === 'number' ? confYears.document.value : Number(confYears.document?.value);
          setDocYearsValue(Number.isFinite(dv) ? dv : null);
          setDocYearsDisplay(confYears.document?.display || (Number.isFinite(dv) ? formatDurationValue(dv, undefined, undefined, "long") : ""));
          setDocYearsQuote(confYears.document?.quote || "");
          setDocYearsWhere(confYears.document?.where || "");
          setIntakeYearsDisplay(confYears.answers?.display || (activeAnsYears?.years != null ? formatDurationForMeta(activeAnsYears.years, activeAnsYears, "long") : ""));
        } else if (localYearsConflict) {
          setHasYearsConflict(true);
          setDocYearsValue(localYearsConflict.docYears);
          setDocYearsDisplay(localYearsConflict.docDisplay);
          setDocYearsQuote(localYearsConflict.quote || "");
          setDocYearsWhere(localYearsConflict.where || "");
          setIntakeYearsDisplay(localYearsConflict.userDisplay);
        }
      } else {
        setHasYearsConflict(false);
      }

      // 3. Process Bonus Question (strictly only if bonus option was selected in other pay)
      const activeAnswers = res?.answers || answers;
      const hadBonus = isBonusInOtherPay(activeAnswers, data);
      setHasBonusQuestion(hadBonus);

      // 3b. Detect age & annual pay mismatches (Round 2 Fix 3 & H3 DOB vs last working day)
      const fLastDay = facts.find((f: any) => f.key === 'last_day');
      const lastDayForDob =
        checkRows?.last_day?.value ||
        corrections?.last_day?.value ||
        corrections?.last_day ||
        fLastDay?.value ||
        activeAnswers?.lastDay ||
        activeAnswers?.last_day;
      reviewContextRef.current = {
        answers: activeAnswers,
        data,
        facts,
        checkRows,
        conflicts,
      };
      const docAge = extractDocAge(facts, false, lastDayForDob);
      const docPay = extractDocAnnualPay(facts, false);
      const mmRows = buildMismatchRows({
        answers: activeAnswers,
        data,
        facts,
        checkRows,
        conflicts,
        isUS: false,
      });
      setMismatchRows((prev) => {
        const next: Rows = { ...mmRows };
        for (const resolvedKey of resolvedMismatchKeysRef.current) {
          if (prev[resolvedKey]) {
            next[resolvedKey] = prev[resolvedKey];
          } else {
            delete next[resolvedKey];
          }
        }
        return next;
      });

      // 4. Update items from extracted facts and review rows
      const allModelRows: any[] = [];
      if (res.reviewModel?.groups) {
        for (const grp of res.reviewModel.groups) {
          if (Array.isArray(grp.rows)) {
            allModelRows.push(...grp.rows);
          }
        }
      }

      setItems((prev) => {
        const mapped = prev.map((item) => {
          const keyMap = CA_KEY_MAP;
          const factKey = keyMap[item.id] || item.id;
          const modelRow = allModelRows.find((r: any) => r.key === factKey);

          const fact = pickExtractedFact(facts, factKey);
          const correction = corrections[factKey];
          const checkRow = checkRows[factKey];

          let origVal = item.originalDocumentValue || "";
          let cit = item.citation || "";
          let src = item.source;
          let val = item.value;
          let confirmed = item.confirmed;
          let userChanged = item.userChanged;
          let userChangeAck = item.userChangeAck;

          if (modelRow) {
            if (factKey === 'offer_amount' && validOfferBreakdown) {
              if (modelRow.value != null) {
                const mv = Number(modelRow.value);
                val = Number.isFinite(mv) ? `$${mv.toLocaleString()}` : String(modelRow.value);
              }
              if (modelRow.docValue != null) {
                const mdv = Number(modelRow.docValue);
                origVal = Number.isFinite(mdv) ? `$${mdv.toLocaleString()}` : String(modelRow.docValue);
              }
            } else {
              if (modelRow.display || modelRow.value != null) {
                val = modelRow.display || String(modelRow.value);
              }
              if (modelRow.docDisplay || modelRow.docValue != null) {
                origVal = modelRow.docDisplay || String(modelRow.docValue);
              }
            }
            if (modelRow.quote) {
              cit = modelRow.where ? `"${modelRow.quote}" · ${modelRow.where}` : `"${modelRow.quote}"`;
            }
            if (modelRow.sourceLine) {
              src = modelRow.sourceLine;
            }
            // Round 7 #3: every answered row the server counts (confirmed, not sure, not in documents) shows ticked.
            if (modelRow.counted && modelRow.status !== 'corrected') confirmed = true;
            if (modelRow.status === 'corrected') {
              userChanged = true;
              userChangeAck = Boolean(modelRow.needsChangeAck === false);
            }
          } else if (fact && fact.value !== null && fact.value !== undefined && fact.value !== "") {
            let formatted = String(fact.value);
            if (factKey === 'offer_amount') {
              if (docOfferResolved.amount !== null && docOfferResolved.summary.hasOfferPayments) {
                formatted = `$${docOfferResolved.amount.toLocaleString()}`;
              } else {
                const n = Number(formatted.replace(/[^0-9.]/g, ''));
                formatted = n > 0 ? `${n.toLocaleString()}` : formatted;
              }
            } else if (factKey === 'notice_weeks') {
              formatted = formatted.includes('week') ? formatted : `${formatted} weeks of pay`;
            } else if (factKey === 'vacation_on_notice') {
              formatted = formatted === 'paid' ? "Yes, it's paid" : formatted === 'not_paid' ? "No, not paid" : formatted === 'not_mentioned' ? "Not mentioned" : formatted;
            } else if (factKey === 'release_required') {
              formatted = /full/i.test(formatted) ? "Yes, a full release" : /yes/i.test(formatted) ? "Yes" : /no/i.test(formatted) ? "No release required" : formatted;
            } else if (factKey === 'min_only_clause') {
              formatted = /yes/i.test(formatted) ? "Yes" : /no/i.test(formatted) ? "No" : formatted;
            } else if (factKey === 'benefits_end') {
              if (formatted.toLowerCase().includes('no date')) {
                cit = cit || `"${fact.value}"`;
                formatted = "No date given";
              } else if (formatted.toLowerCase().includes('not mentioned')) {
                cit = cit || `"${fact.value}"`;
                formatted = "Not mentioned";
              }
            }
            // Round 6 #6: ISO dates from the documents read in full ("December 21, 2026").
            if (/^\d{4}-\d{2}-\d{2}$/.test(formatted.trim())) formatted = formatDateFromISO(formatted.trim());
            origVal = formatted;
            val = formatted;
            if (fact.quote) {
              cit = fact.where ? `"${fact.quote}" · ${fact.where}` : `"${fact.quote}"`;
            }
            if (fact.where) {
              src = fact.document === 'contract' ? `Your contract, ${fact.where}` : `Your letter, ${fact.where}`;
            }
          }

          let yearsLegacy = item.isLegacyDecimal;
          if (checkRow) {
            if (checkRow.status === 'confirmed') {
              confirmed = true;
              if (checkRow.value !== null && checkRow.value !== undefined && checkRow.value !== '') {
                if (item.id === 'age') val = String(checkRow.value);
                else if (item.id === 'years') {
                  const isAns = activeAnswers?.years !== undefined && Math.abs(Number(checkRow.value) - Number(activeAnswers.years)) < 0.0005;
                  val = isAns
                    ? (formatDurationForMeta(checkRow.value, activeAnswers, "long") || String(checkRow.value))
                    : (formatDurationValue(checkRow.value, undefined, undefined, "long") || String(checkRow.value));
                  yearsLegacy = isAns ? isLegacyDecimalDurationMeta(activeAnswers) : false;
                } else if (item.id === 'salary') {
                  const n = Number(String(checkRow.value).replace(/[^0-9.]/g, ''));
                  val = Number.isFinite(n) && n > 0 ? `$${Math.round(n).toLocaleString()}` : String(checkRow.value);
                } else if (item.id === 'offerMoney') {
                  const n = Number(String(checkRow.value).replace(/[^0-9.]/g, ''));
                  val = Number.isFinite(n) && n >= 0 ? `$${n.toLocaleString()}` : String(checkRow.value);
                }
              }
            }
            if (checkRow.status === 'corrected') {
              userChanged = true;
              const rawCorrected = checkRow.user_value ?? checkRow.value;
              if (item.id === 'years') {
                const parsedCorr = parseDurationInput(rawCorrected, { preserveLegacyDecimal: true });
                const isAnsCorr = activeAnswers?.years !== undefined && Math.abs(Number(parsedCorr?.decimalYears ?? rawCorrected) - Number(activeAnswers.years)) < 0.0005;
                val = isAnsCorr
                  ? (formatDurationForMeta(parsedCorr?.decimalYears ?? rawCorrected, activeAnswers, "long") || String(rawCorrected))
                  : (parsedCorr?.text || formatDurationValue(rawCorrected) || String(rawCorrected));
                yearsLegacy = isAnsCorr
                  ? isLegacyDecimalDurationMeta(activeAnswers)
                  : Boolean(parsedCorr?.isLegacyDecimal && !parsedCorr?.hasExplicitMonths);
              } else if (item.id === 'salary' || item.id === 'offerMoney') {
                const n = Number(String(rawCorrected).replace(/[^0-9.]/g, ''));
                val = Number.isFinite(n) && n > 0 ? `$${Math.round(n).toLocaleString()}` : String(rawCorrected);
              } else {
                val = String(rawCorrected);
              }
              userChangeAck = !!checkRow.change_ack;
            }
          } else if (correction) {
            userChanged = true;
            if (item.id === 'years') {
              const parsedCorrMeta = parseDurationInput(correction.user_value, { preserveLegacyDecimal: true });
              val = formatDurationForMeta(correction.user_value, activeAnswers, "long") || parsedCorrMeta?.text || String(correction.user_value);
              yearsLegacy = !hasExplicitYearsMonthsMeta(activeAnswers) && Boolean(parsedCorrMeta?.isLegacyDecimal && !parsedCorrMeta?.hasExplicitMonths);
            } else {
              val = String(correction.user_value);
            }
            userChangeAck = !!correction.change_ack;
            if (correction.status === 'confirmed') confirmed = true;
          }

          if (!checkRow && !correction) {
            if (item.id === 'age' && docAge) {
              origVal = String(docAge.value);
            } else if (item.id === 'years' && activeAnswers?.years !== undefined && activeAnswers?.years !== null) {
              val = formatDurationForMeta(activeAnswers.years, activeAnswers, "long") || val;
              yearsLegacy = isLegacyDecimalDurationMeta(activeAnswers);
            } else if (item.id === 'salary' && docPay) {
              origVal = `$${Math.round(docPay.value).toLocaleString()}`;
            }
          }

          if (item.id === 'offerMoney' && offerConflictDetected) {
            if (intakeOffVal) val = intakeOffVal;
            else if (docOffVal) val = docOffVal;
            if (docOffVal) origVal = docOffVal;
            confirmed = false;
            userChanged = false;
          }
          if (item.id === 'years' && yearsConflictDetected) {
            confirmed = false;
          }
          if (item.id === 'age' && mmRows.age && !resolvedMismatchKeysRef.current.has('age') && findMismatches({ age: mmRows.age }).length > 0) {
            confirmed = false;
          }
          if (item.id === 'salary' && mmRows.annual_pay && !resolvedMismatchKeysRef.current.has('annual_pay') && findMismatches({ annual_pay: mmRows.annual_pay }).length > 0) {
            confirmed = false;
          }

          if (val && val.toLowerCase().includes('no date') && val.length > 25) {
            if (!cit) cit = `"${val}"`;
            val = "No date given";
          }
          if (origVal && origVal.toLowerCase().includes('no date') && origVal.length > 25) {
            origVal = "No date given";
          }

          return {
            ...item,
            section: item.section,
            value: val,
            originalDocumentValue: origVal,
            ...(item.id === 'offerMoney' && validOfferBreakdown
              ? {
                  offerBreakdown: {
                    ...validOfferBreakdown,
                    isUserOverride: Boolean(userChanged || checkRow?.status === 'corrected'),
                  },
                }
              : {}),
            ...(item.id === 'years' ? { isLegacyDecimal: yearsLegacy } : {}),
            // Round 7 #3: only rows the server shows and requires count toward "confirmed".
            ...(allModelRows.length ? { isOptional: !(modelRow && modelRow.required) } : {}),
            source: src,
            citation: cit,
            confirmed,
            userChanged,
            userChangeAck,
            ...(modelRow ? secondLookFrom(modelRow) : {}),
          };
        });

        // Round 7 #3: tick again the answers this device saved as confirmed, when the value is unchanged.
        // Open red boxes stay as they are.
        const blockedIds = new Set<string>([
          ...(offerConflictDetected ? ['offerMoney'] : []),
          ...(yearsConflictDetected ? ['years'] : []),
          ...(mmRows.age && !resolvedMismatchKeysRef.current.has('age') && findMismatches({ age: mmRows.age }).length > 0 ? ['age'] : []),
          ...(mmRows.annual_pay && !resolvedMismatchKeysRef.current.has('annual_pay') && findMismatches({ annual_pay: mmRows.annual_pay }).length > 0 ? ['salary'] : []),
          ...(conflicts.some((c: any) => c.key === 'min_only_clause') ? ['contractLimit'] : []),
        ]);
        const savedConfirmed = readConfirmedAnswers(activeCaseId);
        const withSaved = (list: ReviewItem[]) =>
          list.map((it) => {
            const saved = savedConfirmed[it.id];
            if (!saved || it.confirmed || it.userChanged || blockedIds.has(it.id)) return it;
            if (String(saved.value ?? '') !== String(it.value ?? '')) return it;
            return { ...it, confirmed: true, localRestored: true };
          });

        const baseWithoutPayItems = mapped.filter((i) => !/^payment_items_\d+$/.test(i.id));
        const paymentModelRows = allModelRows.filter((r: any) => /^payment_items_\d+$/.test(r.key));
        if (!paymentModelRows.length) return withSaved(baseWithoutPayItems);
        const dynamicPayItems: ReviewItem[] = paymentModelRows.map((mr: any) => ({
          id: mr.key,
          section: "offer",
          label: mr.label || mr.key,
          value: mr.display || (mr.value != null ? String(mr.value) : ""),
          originalDocumentValue: mr.docDisplay || (mr.docValue != null ? String(mr.docValue) : ""),
          source: mr.sourceLine || "Your letter",
          citation: mr.quote ? (mr.where ? `"${mr.quote}" · ${mr.where}` : `"${mr.quote}"`) : "",
          isOptional: true,
          confirmed: Boolean(mr.counted && mr.status !== 'corrected'),
          userChanged: mr.status === 'corrected',
          userChangeAck: mr.status === 'corrected' ? Boolean(mr.needsChangeAck === false) : false,
          ...secondLookFrom(mr),
        }));
        const offerIdx = baseWithoutPayItems.findIndex((i) => i.id === "offerMoney");
        if (offerIdx === -1) return withSaved([...baseWithoutPayItems, ...dynamicPayItems]);
        return withSaved([
          ...baseWithoutPayItems.slice(0, offerIdx + 1),
          ...dynamicPayItems,
          ...baseWithoutPayItems.slice(offerIdx + 1),
        ]);
      });
      reviewLoadOkRef.current = true;

      // Round 7 #3: bonus and notice-worked answers saved on the server show as saved after a reload.
      const bonusRow = checkRows.bonus_amount;
      if (bonusRow?.status && bonusRow.status !== 'corrected' || (bonusRow?.status === 'corrected' && bonusRow.change_ack)) {
        setBonusSaved(true);
        const bv = bonusRow.user_value ?? bonusRow.value;
        if (bv !== null && bv !== undefined && bv !== '') setBonusAmount(String(bv));
      }
      const workedRow = checkRows.working_notice_weeks;
      if (workedRow?.status && workedRow.status !== 'corrected' || (workedRow?.status === 'corrected' && workedRow.change_ack)) {
        setWorkingWeeksSaved(true);
        const wv = workedRow.user_value ?? workedRow.value;
        if (wv !== null && wv !== undefined && wv !== '') setWorkingWeeks(String(wv));
      }
      // Round 7 follow-up: when the letter gives the weeks worked, it is answered on its row, not in the box.
      const workedModelRow = allModelRows.find((r: any) => r.key === 'working_notice_weeks');
      setWorkedHasDocValue(Boolean(workedModelRow && workedModelRow.docValue !== null && workedModelRow.docValue !== undefined));
      // Round 7 follow-up: when the documents give a bonus figure, the bonus box shows it and starts from it.
      const bonusModelRow = allModelRows.find((r: any) => r.key === 'bonus_amount');
      // A bonus box the server has no row for could never be saved.
      if (allModelRows.length && !bonusModelRow) setHasBonusQuestion(false);
      const bonusDocNum = bonusModelRow && bonusModelRow.docValue !== null && bonusModelRow.docValue !== undefined ? Number(bonusModelRow.docValue) : NaN;
      if (Number.isFinite(bonusDocNum)) {
        setBonusDoc({ value: bonusDocNum, display: bonusModelRow.docDisplay || `$${bonusDocNum.toLocaleString()}` });
        if (!bonusRow?.status) setBonusAmount(String(bonusDocNum));
      } else {
        setBonusDoc(null);
      }
    }).catch((e) => console.warn('Could not load review data:', e)).finally(() => setReviewLoaded(true));
  }, [caseId, cs, intakeOfferNum]);

  // Track changes made by user
  const changedItemsCount = items.filter((i) => i.userChanged).length;

  // Confirmation counting: 1-to-1 mapping with actual confirmation tasks
  const requiredItems = items.filter((i) => !i.isOptional);

  const allDetectedMismatches = findMismatches(mismatchRows);
  const unresolvedMismatches = findUnresolvedMismatches(mismatchRows, allDetectedMismatches);
  const ageMismatch = unresolvedMismatches.find((m) => m.key === "age");
  const payMismatch = unresolvedMismatches.find(
    (m) => m.key === "annual_pay" || m.key === "pay" || m.key === "base_salary" || m.key === "salary"
  );
  const unresolvedOfferConflict = hasOfferConflict && offerConflictChoice === null;
  const unresolvedContractConflict = hasContractConflict && contractConflictChoice === null;
  const unresolvedYearsConflict = hasYearsConflict && yearsConflictChoice === null;
  // Round 7 follow-up: an open "We looked again" card must be picked before the report can be built.
  const pendingSecondLookCount = items.filter((i) => i.secondLookPending).length;
  const unresolvedMismatchesCount =
    pendingSecondLookCount +
    unresolvedMismatches.length +
    (unresolvedOfferConflict ? 1 : 0) +
    (unresolvedContractConflict ? 1 : 0) +
    (unresolvedYearsConflict ? 1 : 0);
  const hasBlockingMismatches = unresolvedMismatchesCount > 0;
  const mismatchHelperText =
    pendingSecondLookCount > 0 && unresolvedMismatchesCount === pendingSecondLookCount
      ? "Pick which value to use (above) to continue."
      : payMismatch || unresolvedOfferConflict
      ? "Pick which pay is right (in red above) to continue."
      : ageMismatch
        ? "Pick which age is right (in red above) to continue."
        : "Pick which value is right (in red above) to continue.";

  const scrollToFirstUnresolvedMismatch = () => {
    const firstEl = reviewRootRef.current?.querySelector<HTMLElement>(
      '[data-unresolved-mismatch="true"], .needs-pick, .fx-mm-inline'
    );
    if (firstEl && typeof firstEl.scrollIntoView === "function") {
      firstEl.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  };

  const isItemConfirmed = (item: ReviewItem) => {
    if (item.id === "age" && ageMismatch) {
      return false;
    }
    if (item.id === "salary" && payMismatch) {
      return false;
    }
    if (item.id === "offerNoticeWorked") {
      return workingWeeksSaved || (item.userChanged ? item.userChangeAck === true : item.confirmed === true);
    }
    if (item.id === "offerMoney" && unresolvedOfferConflict) {
      return false;
    }
    if (item.id === "contractLimit" && unresolvedContractConflict) {
      return false;
    }
    if (item.id === "years" && unresolvedYearsConflict) {
      return false;
    }
    if (item.userChanged) {
      return item.userChangeAck === true;
    }
    return item.confirmed === true;
  };

  // Round 7 #3: keep this case's confirmed answers on this device so a reload ticks them again.
  useEffect(() => {
    const activeCaseId = caseId || cs?.id;
    if (!activeCaseId || !reviewLoaded || !reviewLoadOkRef.current) return;
    const entries: Record<string, { value: string }> = {};
    for (const it of items) {
      if (isItemConfirmed(it)) entries[it.id] = { value: String(it.value ?? "") };
    }
    writeConfirmedAnswers(activeCaseId, entries);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, reviewLoaded, caseId, cs?.id, mismatchRows, offerConflictChoice, contractConflictChoice, yearsConflictChoice]);

  // Round 7 #3: answers ticked again from this device but not yet confirmed on the server are sent once.
  useEffect(() => {
    const activeCaseId = caseId || cs?.id;
    if (!activeCaseId || !reviewLoaded) return;
    const toSend = items.filter((it) => it.localRestored);
    if (!toSend.length) return;
    setItems((prev) => prev.map((it) => (it.localRestored ? { ...it, localRestored: false } : it)));
    for (const it of toSend) {
      if (!isItemConfirmed(it)) continue;
      const factKey = CA_KEY_MAP[it.id] || it.id;
      trackPendingSave(
        fairexit.saveReviewData(activeCaseId, { key: factKey, action: 'confirm', value: it.value }).then((res) => checkServerSave(res, it.id, factKey, it.label)).catch((err) => {
          console.error("Failed to re-save confirmed item:", factKey, err);
          markNotSaved(it.id, it.label);
        }),
        factKey,
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewLoaded, items]);

  const isBonusRequired = Boolean(hasBonusQuestion);
  const isBonusConfirmed = isBonusRequired && Boolean(bonusSaved);

  const totalCount = requiredItems.length + (isBonusRequired ? 1 : 0);
  const confirmedCount = Math.min(
    totalCount,
    requiredItems.filter(isItemConfirmed).length + (isBonusConfirmed ? 1 : 0)
  );
  const remainingCount = Math.max(0, totalCount - confirmedCount);
  const isAllConfirmed = remainingCount === 0;
  const canBuild = isAllConfirmed && declaredCorrect && !hasBlockingMismatches;

  const handleResolveSingleMismatch = async (key: string, pick: "user" | "doc") => {
    const existingRow = mismatchRows[key];
    if (!existingRow) return;
    setMismatchSavingKey(key);
    setMismatchErrorByKey((prev) => ({ ...prev, [key]: "" }));
    const fixed = applySingleMismatchChoice(mismatchRows, key, pick);
    const fixedRow = fixed[key];
    const isAge = key === "age";
    const resolvedNum =
      fixedRow?.value != null
        ? Number(String(fixedRow.value).replace(/[^0-9.]/g, ""))
        : null;
    const activeCaseId = caseId || cs?.id;
    const apiKey = isAge ? "age" : "pay";
    const apiChoice = pick === "doc" ? "document" : "answers";

    try {
      if (activeCaseId) {
        try {
          await fairexit.resolveConflict(activeCaseId, apiKey, apiChoice);
        } catch (apiErr) {
          if (
            apiErr instanceof FairExitApiError &&
            apiErr.status === 404 &&
            resolvedNum !== null &&
            Number.isFinite(resolvedNum)
          ) {
            await fairexit.saveReviewData(activeCaseId, {
              key: apiKey,
              action: "change",
              value: isAge ? Math.round(resolvedNum) : resolvedNum,
            });
          } else {
            throw apiErr;
          }
        }
      }

      if (resolvedNum !== null && Number.isFinite(resolvedNum)) {
        saveReportInputs(isAge ? { age: Math.round(resolvedNum) } : { salary: resolvedNum });
      }

      const itemId = isAge ? "age" : "salary";
      const fromDoc = pick === "doc";
      setItems((prev) =>
        prev.map((item) => {
          if (item.id !== itemId || resolvedNum === null || !Number.isFinite(resolvedNum)) return item;
          return {
            ...item,
            value: isAge ? String(Math.round(resolvedNum)) : `$${Math.round(resolvedNum).toLocaleString()}`,
            source: fromDoc ? (fixedRow.source === "contract" ? "Your contract" : "Your letter") : "From your answers",
            confirmed: true,
            userChanged: false,
            userChangeAck: false,
            isEditingInline: false,
            showSecondLook: false,
          };
        })
      );

      resolvedMismatchKeysRef.current.add(key);
      setMismatchRows(fixed);
      setConflictBlockNotice("");
      setBuildError("");
    } catch (e) {
      console.error("Failed to save mismatch choice:", key, e);
      setMismatchErrorByKey((prev) => ({
        ...prev,
        [key]: toPlainReportErrorMessage(e),
      }));
    } finally {
      setMismatchSavingKey((prev) => (prev === key ? null : prev));
    }
  };

  // ── Handlers for Items ──
  const handleChooseOfferConflict = async (choice: "letter" | "intake" | "custom", customVal?: string) => {
    let chosenVal = docOfferNumeric !== null ? `$${docOfferNumeric.toLocaleString()}` : docOfferDisplay;
    if (choice === "intake") {
      chosenVal = intakeOfferDisplay || (intakeOfferNum ? `$${intakeOfferNum.toLocaleString()}` : "");
    } else if (choice === "custom" && customVal) {
      const clean = Number(customVal.replace(/[^0-9.]/g, ""));
      chosenVal = Number.isFinite(clean) && clean > 0 ? `$${clean.toLocaleString()}` : customVal;
    }
    const chosenNum =
      choice === "letter" && docOfferNumeric !== null
        ? docOfferNumeric
        : (parseOfferNumber(chosenVal) ?? Number(String(chosenVal || "").replace(/[^0-9.]/g, "")));
    const activeCaseId = caseId || cs?.id;
    const backendChoice = choice === "letter" ? "document" : choice === "intake" ? "answers" : "other";
    const payloadVal = Number.isFinite(chosenNum) && chosenNum > 0 ? chosenNum : chosenVal;

    if (activeCaseId) {
      setOfferConflictBusy(true);
      setOfferConflictError("");
      try {
        try {
          await fairexit.resolveConflict(activeCaseId, 'offer_amount', backendChoice, payloadVal);
        } catch (apiErr) {
          if (apiErr instanceof FairExitApiError && apiErr.status === 404) {
            await fairexit.saveReviewData(activeCaseId, {
              key: 'offer_amount',
              action: choice === 'custom' || choice === 'intake' ? 'change' : 'confirm',
              value: payloadVal,
            });
          } else {
            throw apiErr;
          }
        }
      } catch (err) {
        console.error("Failed to save offer conflict choice:", err);
        setOfferConflictError(toPlainReportErrorMessage(err));
        setOfferConflictBusy(false);
        return;
      }
      setOfferConflictBusy(false);
    }

    offerResolvedLocallyRef.current = true;
    setOfferConflictChoice(choice);
    setShowOfferConflictCustom(false);
    setOfferConflictError("");
    setConflictBlockNotice("");
    setBuildError("");
    if (Number.isFinite(chosenNum) && chosenNum > 0) {
      saveReportInputs({
        offer: chosenNum,
        offerSource: choice === "letter" ? "document" : choice === "intake" ? "questionnaire" : "user",
      });
    }
    setItems((prev) =>
      prev.map((i) =>
        i.id === "offerMoney"
          ? {
              ...i,
              value: chosenVal,
              offerBreakdown: i.offerBreakdown
                ? { ...i.offerBreakdown, isUserOverride: choice !== "letter" }
                : i.offerBreakdown,
              source: choice === "letter" ? "Your letter" : "From your answers",
              confirmed: true,
              userChanged: false,
              showSecondLook: false,
              isEditingInline: false,
            }
          : i
      )
    );
  };

  const toggleConfirm = (id: string) => {
    const item = items.find((i) => i.id === id);
    if (
      (id === "age" && ageMismatch) ||
      (id === "salary" && payMismatch) ||
      (id === "offerMoney" && unresolvedOfferConflict) ||
      (id === "contractLimit" && unresolvedContractConflict) ||
      (id === "years" && unresolvedYearsConflict)
    ) {
      setConflictBlockNotice(mismatchHelperText);
      scrollToFirstUnresolvedMismatch();
      return;
    }
    const newConfirmed = !item?.confirmed;
    setItems((prev) => {
      const updated = prev.map((i) =>
        i.id === id ? { ...i, confirmed: newConfirmed, userChanged: false, showSecondLook: false, secondLookPending: false } : i
      );
      return id.startsWith("payment_items_") ? applyPaymentItemsToOffer(updated) : updated;
    });
    const activeCaseId = caseId || cs?.id;
    if (activeCaseId && newConfirmed) {
      const keyMap = CA_KEY_MAP;
      const factKey = keyMap[id] || id;
      trackPendingSave(
        fairexit.saveReviewData(activeCaseId, { key: factKey, action: 'confirm', value: item?.value }).then((res) => checkServerSave(res, id, factKey, item?.label || factKey)).catch((err) => {
          console.error("Failed to confirm item:", factKey, err);
          markNotSaved(id, item?.label || factKey);
        }),
        factKey,
      );
    }
  };

  const handleConfirmAll = async () => {
    // Round 7 #3: confirm everything else even when red boxes are open; the red boxes stay for the person to pick.
    const activeCaseId = caseId || cs?.id;
    let confirmAllRes: any = null;
    if (activeCaseId) {
      try {
        if (pendingSavesRef.current.length > 0) {
          const pending = pendingSavesRef.current.splice(0, pendingSavesRef.current.length);
          await Promise.allSettled(pending);
        }
        confirmAllRes = await fairexit.saveReviewData(activeCaseId, { action: 'confirm_all' });
      } catch (err) {
        console.error("Failed to confirm all:", err);
        setBuildError(toPlainReportErrorMessage(err));
        scrollToFirstUnresolvedMismatch();
        return;
      }
    }

    const srvModel = confirmAllRes?.checkState || confirmAllRes?.reviewModel || confirmAllRes?.page;
    const srvRows = new Map<string, any>();
    if (Array.isArray(srvModel?.groups)) {
      for (const g of srvModel.groups) {
        for (const r of g?.rows || []) {
          if (r?.key) srvRows.set(r.key, r);
        }
      }
    }

    setItems((prev) =>
      prev.map((item) => {
        const factKey = CA_KEY_MAP[item.id] || item.id;
        const srv = srvRows.get(factKey);
        if (srv) {
          // Round 7 #3: any answer the server counts (confirmed, not sure, not in documents) stays ticked.
          const srvOk = srv.counted === true || srv.status === "confirmed" || (srv.status === "corrected" && !srv.needsChangeAck);
          // Round 7 follow-up: the tick follows the server; an empty document row the server saved as
          // "Not in documents" shows ticked with the server's text.
          return {
            ...item,
            ...(srvOk && srv.display && (srv.status === "not_in_docs" || isBlankReviewValue(item.value)) ? { value: srv.display } : {}),
            confirmed: srvOk,
            userChangeAck: srv.status === "corrected" ? !srv.needsChangeAck : item.userChangeAck,
          };
        }
        // Round 7 #3: no server row means the server does not ask for it; a plain note is not a flag.
        if (srvRows.size > 0) return item;
        const blank = isBlankReviewValue(item.value);
        const flagged = Boolean(
          item.showSecondLook ||
            item.userChanged ||
            (item.id === "age" && ageMismatch) ||
            (item.id === "salary" && payMismatch) ||
            (item.id === "offerMoney" && unresolvedOfferConflict) ||
            (item.id === "contractLimit" && unresolvedContractConflict) ||
            (item.id === "years" && unresolvedYearsConflict),
        );
        if (blank || flagged) return item;
        return {
          ...item,
          confirmed: true,
        };
      })
    );
    setBuildError("");
    if (hasBlockingMismatches) {
      setConflictBlockNotice(mismatchHelperText);
      scrollToFirstUnresolvedMismatch();
    } else {
      setConflictBlockNotice("");
    }
  };

  const handleChooseYearsConflict = async (choice: "contract" | "told") => {
    const rawChosen = choice === "contract" && docYearsValue !== null ? docYearsValue : (intakeYearsDisplay || docYearsDisplay);
    const parsedChosen = parseDurationInput(rawChosen, { preserveLegacyDecimal: true });
    const chosenVal = choice === "contract"
      ? (docYearsDisplay || parsedChosen?.text || (docYearsValue !== null ? formatDurationValue(docYearsValue) : ""))
      : (intakeYearsDisplay || parsedChosen?.text || docYearsDisplay);
    const explicitFromAnswers =
      choice === "told" &&
      (Boolean(parsedChosen?.hasExplicitMonths) ||
        ((hasExplicitYearsMonthsMeta(answers) || hasExplicitYearsMonthsMeta(getReportInputs())) &&
          !String(rawChosen).includes(".")));
    const activeCaseId = caseId || cs?.id;
    const numericYears = choice === "contract" && docYearsValue !== null
      ? docYearsValue
      : (parsedChosen?.decimalYears ?? NaN);
    const payloadVal = parsedChosen?.hasExplicitMonths
      ? String(rawChosen).trim()
      : (Number.isFinite(numericYears) && numericYears >= 0 ? numericYears : chosenVal);
    if (activeCaseId) {
      setYearsConflictBusy(true);
      setYearsConflictError("");
      try {
        try {
          await fairexit.resolveConflict(activeCaseId, 'years', choice === "contract" ? 'document' : 'answers', payloadVal);
        } catch (apiErr) {
          if (apiErr instanceof FairExitApiError && apiErr.status === 404) {
            await fairexit.saveReviewData(activeCaseId, {
              key: 'years',
              action: choice === 'contract' ? 'confirm' : 'change',
              value: payloadVal,
            });
          } else {
            throw apiErr;
          }
        }
      } catch (err) {
        console.error("Failed to save years conflict choice:", err);
        setYearsConflictError(toPlainReportErrorMessage(err));
        setYearsConflictBusy(false);
        return;
      }
      setYearsConflictBusy(false);
    }

    yearsResolvedLocallyRef.current = true;
    setYearsConflictChoice(choice);
    setYearsConflictError("");
    setConflictBlockNotice("");
    setBuildError("");
    if (choice === "contract" && docYearsValue !== null) {
      saveReportInputs({
        years: docYearsValue,
        yearsWhole: undefined,
        months: undefined,
        yearsText: chosenVal,
      });
    } else if (parsedChosen) {
      saveReportInputs({
        years: parsedChosen.decimalYears,
        yearsWhole: explicitFromAnswers ? parsedChosen.years : undefined,
        months: explicitFromAnswers ? parsedChosen.months : undefined,
        yearsText: parsedChosen.text,
      });
    }
    setItems((prev) =>
      prev.map((i) =>
        i.id === "years"
          ? {
              ...i,
              value: chosenVal,
              isLegacyDecimal: choice === "contract" ? true : !explicitFromAnswers,
              source: choice === "contract" ? "Your contract" : "From your answers",
              confirmed: true,
              userChanged: false,
            }
          : i
      )
    );
  };

  const handleChooseContractConflict = async (choice: "contract" | "told" | "custom", customVal?: string) => {
    let chosenVal = docContractLimitDisplay || "Yes";
    if (choice === "told") {
      chosenVal = intakeContractLimitDisplay || "No";
    } else if (choice === "custom" && customVal) {
      chosenVal = customVal;
    }
    const activeCaseId = caseId || cs?.id;
    if (activeCaseId) {
      setContractConflictBusy(true);
      setContractConflictError("");
      try {
        try {
          const backendChoice = choice === "contract" ? "document" : choice === "told" ? "answers" : "other";
          await fairexit.resolveConflict(activeCaseId, 'min_only_clause', backendChoice, chosenVal);
        } catch (apiErr) {
          if (apiErr instanceof FairExitApiError && apiErr.status === 404) {
            await fairexit.saveReviewData(activeCaseId, {
              key: 'min_only_clause',
              action: choice === 'custom' || choice === 'told' ? 'change' : 'confirm',
              value: chosenVal,
            });
          } else {
            throw apiErr;
          }
        }
      } catch (err) {
        console.error("Failed to save contract limit conflict choice:", err);
        setContractConflictError(toPlainReportErrorMessage(err));
        setContractConflictBusy(false);
        return;
      }
      setContractConflictBusy(false);
    }

    contractResolvedLocallyRef.current = true;
    setContractConflictChoice(choice);
    setShowContractConflictCustom(false);
    setContractConflictError("");
    setConflictBlockNotice("");
    setBuildError("");
    setItems((prev) =>
      prev.map((i) =>
        i.id === "contractLimit"
          ? {
              ...i,
              value: chosenVal,
              source: choice === "contract" ? "Your contract" : "From your answers",
              confirmed: true,
              userChanged: false,
            }
          : i
      )
    );
  };

  const handleSaveWorkingWeeks = (weeks: string) => {
    setWorkingWeeks(weeks);
    const numericVal = !weeks || weeks === "0" ? 0 : Number(weeks);
    const displayVal = numericVal === 0 ? "None" : `${weeks} weeks`;
    const activeCaseId = caseId || cs?.id;
    if (activeCaseId) {
      // Round 7 follow-up: "Saved" shows only once the server's reply counts the answer.
      const p = fairexit.saveReviewData(activeCaseId, {
        key: 'working_notice_weeks',
        action: 'change',
        value: Number.isFinite(numericVal) ? numericVal : 0,
      }).then((res) => {
        const srv = serverRowFrom(res, 'working_notice_weeks');
        if (srv && !srv.counted) {
          setWorkingWeeksSaved(false);
          markNotSaved("offerNoticeWorked", "Notice you already worked");
          return;
        }
        setWorkingWeeksSaved(true);
        setItems((prev) =>
          prev.map((i) =>
            i.id === "offerNoticeWorked" ? { ...i, value: srv?.display || displayVal, confirmed: true } : i
          )
        );
      }).catch((err) => {
        console.error("Failed to save working weeks:", err);
        setWorkingWeeksSaved(false);
        markNotSaved("offerNoticeWorked", "Notice you already worked");
      });
      pendingSavesRef.current.push(p);
    }
  };

  const handleSaveBonus = (amount: string) => {
    setBonusAmount(amount);
    const activeCaseId = caseId || cs?.id;
    if (activeCaseId) {
      const clean = Number(String(amount).replace(/[^0-9.]/g, "")) || 0;
      // Round 7 follow-up: the documents' figure is confirmed as is; a different figure is saved as the
      // person's own number (a rough number is fine), never replaced by the documents' figure.
      const payload = !bonusDoc
        ? { key: 'bonus_amount', action: 'change', value: clean }
        : Math.abs(clean - bonusDoc.value) < 1
          ? { key: 'bonus_amount', action: 'confirm', value: clean }
          : { key: 'bonus_amount', action: 'keep_mine', value: clean, agreed: true };
      trackPendingSave(
        fairexit.saveReviewData(activeCaseId, payload).then((res) => {
          const srv = serverRowFrom(res, 'bonus_amount');
          if (!srv || !srv.counted) {
            setBonusSaved(false);
            markNotSaved(null, "Bonus per year");
            return;
          }
          setBonusSaved(true);
        }).catch((err) => {
          console.error("Failed to save bonus:", err);
          setBonusSaved(false);
          markNotSaved(null, "Bonus per year");
        }),
        'bonus_amount',
      );
    }
  };

  const startInlineEdit = (id: string) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const cfg = CA_FIELD_CONFIGS[id];
        let initialVal = item.value;
        if (cfg?.type === "dollar") {
          initialVal = item.value.replace(/[^0-9]/g, "");
        } else if (id === "years") {
          initialVal = item.value;
        } else if (cfg?.type === "number") {
          initialVal = item.value.replace(/[^0-9.]/g, "");
        } else if (cfg?.type === "date") {
          initialVal = parseDateToISO(item.value) || item.value;
        }
        return {
          ...item,
          isEditingInline: true,
          inlineInputValue: initialVal,
          showPlausibilityAlert: false,
          isReReading: false,
          showSecondLook: false,
        };
      })
    );
  };

  const cancelInlineEdit = (id: string) => {
    setItems((prev) =>
      prev.map((item) =>
        item.id === id
          ? {
              ...item,
              isEditingInline: false,
              showPlausibilityAlert: false,
              isReReading: false,
              showSecondLook: false,
            }
          : item
      )
    );
  };

  const handleSaveInline = (id: string, inputVal: string, force = false) => {
    const item = items.find((i) => i.id === id);
    if (!item) return;

    const cfg = CA_FIELD_CONFIGS[id];
    let formattedVal = inputVal.trim();
    if (cfg?.type === "date" && formattedVal.includes("-")) {
      formattedVal = formatDateFromISO(formattedVal);
    } else if (cfg?.formatSave) {
      formattedVal = cfg.formatSave(formattedVal);
    }

    if (cfg?.type === "dollar") {
      const cleanNum = Number(inputVal.replace(/[^0-9]/g, ""));
      const origNum = Number(item.originalDocumentValue?.replace(/[^0-9]/g, "") || 0);
      if (!force && origNum > 0 && cleanNum > 0 && (cleanNum < origNum * 0.3 || cleanNum > origNum * 3)) {
        setItems((prev) =>
          prev.map((i) => (i.id === id ? { ...i, inlineInputValue: inputVal, showPlausibilityAlert: true } : i))
        );
        return;
      }
    }

    const isDocItem = !!item.originalDocumentValue;
    const isChangedFromDoc = isDocItem && formattedVal !== item.originalDocumentValue;
    const rawYearsInput = id === "years" ? inputVal.trim() : formattedVal;
    const parsedSavedYears = id === "years" ? parseDurationInput(rawYearsInput, { preserveLegacyDecimal: true }) : null;
    const savedYearsIsLegacy = Boolean(
      id === "years" &&
        parsedSavedYears &&
        !parsedSavedYears.hasExplicitMonths &&
        (item.isLegacyDecimal || parsedSavedYears.isLegacyDecimal),
    );

    const backendInlineVal =
      id === "years" && parsedSavedYears
        ? (parsedSavedYears.hasExplicitMonths ? rawYearsInput : parsedSavedYears.decimalYears)
        : formattedVal;
    const activeCaseId = caseId || cs?.id;

    if (isChangedFromDoc) {
      setItems((prev) =>
        prev.map((i) =>
          i.id === id
            ? {
                ...i,
                value: formattedVal,
                inlineInputValue: id === "years" ? rawYearsInput : formattedVal,
                isLegacyDecimal: id === "years" ? savedYearsIsLegacy : i.isLegacyDecimal,
                isEditingInline: false,
                userChanged: true,
                showSecondLook: true,
                showPlausibilityAlert: false,
                confirmed: false,
              }
            : i
        )
      );
      if (activeCaseId) {
        const factKey = CA_KEY_MAP[id] || id;
        trackPendingSave(
          fairexit.saveReviewData(activeCaseId, { key: factKey, action: 'change', value: backendInlineVal })
            .then((res) => applyChangeReply(res, id, factKey))
            .catch((err) => {
              console.error("Failed to save change:", factKey, err);
              markNotSaved(id, item.label || factKey);
            }),
          factKey,
        );
      }
    } else {
      setItems((prev) => {
        const updated = prev.map((i) =>
          i.id === id
            ? {
                ...i,
                value: formattedVal,
                isLegacyDecimal: id === "years" ? savedYearsIsLegacy : i.isLegacyDecimal,
                isEditingInline: false,
                confirmed: true,
                userChanged: false,
                showSecondLook: false,
                userChangeAck: false,
              }
            : i
        );
        return id.startsWith("payment_items_") ? applyPaymentItemsToOffer(updated) : updated;
      });
      if (activeCaseId) {
        if (id === 'province') {
          fairexit.changeJurisdiction(activeCaseId, 'CA', formattedVal).then((res) => {
            handleJurisdictionChanged(formattedVal, res);
          }).catch((err) => {
            console.error('Failed to update jurisdiction via province card inline edit:', err);
          });
        } else {
          const factKey = CA_KEY_MAP[id] || id;
          trackPendingSave(
            fairexit.saveReviewData(activeCaseId, { key: factKey, action: 'change', value: backendInlineVal }),
            factKey,
          );
          syncResolvedInlineItem(id, formattedVal === item.originalDocumentValue ? "doc" : "custom", rawYearsInput);
          if (id === 'offerLastDay') refreshAgeMismatchFromLastDay(formattedVal);
        }
      } else {
        syncResolvedInlineItem(id, formattedVal === item.originalDocumentValue ? "doc" : "custom", rawYearsInput);
        if (id === 'offerLastDay') refreshAgeMismatchFromLastDay(formattedVal);
      }
    }
  };

  const refreshAgeMismatchFromLastDay = (nextLastDay: string) => {
    if (!nextLastDay) return;
    const snap = reviewContextRef.current;
    if (!snap) return;
    const updatedFacts = Array.isArray(snap.facts) ? [...snap.facts] : [];
    const updatedRows: Record<string, { status?: string | null; value?: unknown; user_value?: unknown; doc_value?: unknown }> = {
      ...(snap.checkRows || {}),
      last_day: { ...(snap.checkRows?.last_day || {}), status: "confirmed", value: nextLastDay },
    };

    if (!resolvedMismatchKeysRef.current.has("age")) {
      const docAgeNext = extractDocAge(updatedFacts, false, nextLastDay);
      const updatedMm = buildMismatchRows({
        answers: snap.answers,
        data: snap.data,
        facts: updatedFacts,
        checkRows: updatedRows,
        conflicts: snap.conflicts,
        isUS: false,
      });
      setMismatchRows((prev) => {
        const next = { ...prev };
        if (updatedMm.age) next.age = updatedMm.age;
        else delete next.age;
        return next;
      });
      if (docAgeNext) {
        const hasAgeMm = Boolean(updatedMm.age && findMismatches({ age: updatedMm.age }).length > 0);
        setItems((prev) =>
          prev.map((it) =>
            it.id === "age"
              ? {
                  ...it,
                  originalDocumentValue: String(docAgeNext.value),
                  ...(hasAgeMm ? { confirmed: false } : {}),
                }
              : it
          )
        );
      }
    }

    if (!yearsResolvedLocallyRef.current && !updatedRows.years?.status) {
      const nextYrs = extractDocYearsOfService({
        facts: updatedFacts,
        checkRows: updatedRows,
        answers: snap.answers,
        isUS: false,
      });
      if (nextYrs) {
        setHasYearsConflict(true);
        setDocYearsValue(nextYrs.docYears);
        setDocYearsDisplay(nextYrs.docDisplay);
        setDocYearsQuote(nextYrs.quote || "");
        setDocYearsWhere(nextYrs.where || "");
        setIntakeYearsDisplay(nextYrs.userDisplay);
        setYearsConflictChoice(null);
        setItems((prev) =>
          prev.map((it) => (it.id === "years" ? { ...it, confirmed: false } : it))
        );
      } else {
        setHasYearsConflict(false);
      }
    }
  };

  const handleJurisdictionChanged = (newRegion?: string, apiResult?: { case?: any; page?: any }) => {
    setShowChangeRegionModal(false);
    if (!newRegion) return;

    // 1. In-place update of province review item (preserving all other review items)
    setItems((prev) =>
      prev.map((i) =>
        i.id === 'province'
          ? {
              ...i,
              value: newRegion,
              originalDocumentValue: newRegion,
              confirmed: true,
              userChanged: false,
              showSecondLook: false,
              userChangeAck: false,
            }
          : i
      )
    );

    // 2. Update location mismatch banner in-place
    if (apiResult?.case?.checkState?.locationMismatch || apiResult?.page?.locationMismatch) {
      setLocationMismatch(apiResult.case?.checkState?.locationMismatch || apiResult.page?.locationMismatch);
    } else {
      setLocationMismatch((prev: any) => {
        if (!prev) return null;
        const docPlace = prev.documentPlace || prev.docPlace || prev.documentRegion || '';
        const docLower = docPlace.toLowerCase();
        const newLower = newRegion.toLowerCase();
        if (docLower.includes(newLower) || newLower.includes(docLower)) {
          return { ...prev, detected: false };
        }
        return prev;
      });
    }

    // 3. User must re-attest after changing province (statutory rules/calculations updated)
    setDeclaredCorrect(false);

    // 4. Background refresh review data without restarting document reading
    const activeCaseId = caseId || cs?.id;
    if (activeCaseId) {
      fairexit.getReviewData(activeCaseId).then((rev) => {
        if (rev && (rev as any).locationMismatch) {
          setLocationMismatch((rev as any).locationMismatch);
        }
      }).catch(() => {});
    }
  };

  const syncResolvedInlineItem = (id: string, kind: "doc" | "custom", valStr?: string) => {
    const cleanNum = valStr ? parseOfferNumber(valStr) : null;
    if (id === "offerMoney") {
      offerResolvedLocallyRef.current = true;
      setOfferConflictChoice(kind === "doc" ? "letter" : "custom");
      setItems((prev) =>
        prev.map((it) =>
          it.id === "offerMoney" && it.offerBreakdown
            ? { ...it, offerBreakdown: { ...it.offerBreakdown, isUserOverride: kind !== "doc" } }
            : it
        )
      );
      if (cleanNum !== null) {
        saveReportInputs({
          offer: cleanNum,
          offerSource: kind === "doc" ? "document" : "user",
        });
      }
      return;
    }
    if (id === "age") {
      resolvedMismatchKeysRef.current.add("age");
      setMismatchRows((prev) => applySingleMismatchChoice(prev, "age", kind === "doc" ? "doc" : "user"));
      if (cleanNum !== null) saveReportInputs({ age: Math.round(cleanNum) });
      return;
    }
    if (id === "salary") {
      const targetKey = mismatchRows.annual_pay ? "annual_pay" : mismatchRows.pay ? "pay" : mismatchRows.base_salary ? "base_salary" : "salary";
      resolvedMismatchKeysRef.current.add(targetKey);
      setMismatchRows((prev) => applySingleMismatchChoice(prev, targetKey, kind === "doc" ? "doc" : "user"));
      if (cleanNum !== null) saveReportInputs({ salary: Math.round(cleanNum) });
      return;
    }
    if (id === "years") {
      yearsResolvedLocallyRef.current = true;
      setYearsConflictChoice(kind === "doc" ? "contract" : "told");
      const parsedYears = valStr ? parseDurationInput(valStr, { preserveLegacyDecimal: true }) : null;
      if (parsedYears) {
        const isExplicit =
          parsedYears.hasExplicitMonths ||
          ((hasExplicitYearsMonthsMeta(answers) || hasExplicitYearsMonthsMeta(getReportInputs())) &&
            !String(valStr ?? "").includes("."));
        saveReportInputs({
          years: parsedYears.decimalYears,
          yearsWhole: isExplicit ? parsedYears.years : undefined,
          months: isExplicit ? parsedYears.months : undefined,
          yearsText: parsedYears.text,
        });
      }
      return;
    }
    if (id === "role" && valStr) {
      const matched = resolveRoleOption({ roleLabel: valStr, role: valStr });
      saveReportInputs({
        role: matched.label,
        roleKey: matched.key,
        roleLabel: matched.label,
        roleFactor: matched.factor,
      });
      return;
    }
    if (id === "contractLimit") {
      contractResolvedLocallyRef.current = true;
      setContractConflictChoice(kind === "doc" ? "contract" : "custom");
    }
  };

  const handleFixPlausibility = (id: string) => {
    setItems((prev) =>
      prev.map((i) => (i.id === id ? { ...i, showPlausibilityAlert: false, inlineInputValue: "" } : i))
    );
  };

  const handleUseDocumentValue = (id: string) => {
    const currentItem = items.find((i) => i.id === id);
    const chosenVal = currentItem?.originalDocumentValue || currentItem?.value || "";
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        return {
          ...item,
          value: item.originalDocumentValue || item.value,
          ...(item.offerBreakdown ? { offerBreakdown: { ...item.offerBreakdown, isUserOverride: false } } : {}),
          userChanged: false,
          userChangeAck: false,
          confirmed: true,
          isEditingInline: false,
          showSecondLook: false,
          secondLookPending: false,
        };
      })
    );
    syncResolvedInlineItem(id, "doc", chosenVal);
    const activeCaseId = caseId || cs?.id;
    if (activeCaseId) {
      const keyMap = CA_KEY_MAP;
      const factKey = keyMap[id] || id;
      trackPendingSave(
        fairexit.saveReviewData(activeCaseId, { key: factKey, action: currentItem?.secondLookPending ? 'use_document' : 'confirm', value: currentItem?.originalDocumentValue }).then((res) => checkServerSave(res, id, factKey, currentItem?.label || factKey, { syncValue: Boolean(currentItem?.secondLookPending) })).catch((err) => {
          console.error("Failed to confirm item:", factKey, err);
          markNotSaved(id, currentItem?.label || factKey);
        }),
        factKey,
      );
    }
  };

  const handleKeepUserValue = (id: string) => {
    const currentItem = items.find((i) => i.id === id);
    const cfg = CA_FIELD_CONFIGS[id];
    const rawKeep = currentItem?.inlineInputValue || currentItem?.value || "";
    let keptFormatted = rawKeep;
    if (cfg?.type === "date" && keptFormatted.includes("-")) {
      keptFormatted = formatDateFromISO(keptFormatted);
    } else if (cfg?.formatSave) {
      keptFormatted = cfg.formatSave(keptFormatted);
    }
    const parsedKeepYears = id === "years" ? parseDurationInput(rawKeep, { preserveLegacyDecimal: true }) : null;
    const keepLegacy = Boolean(
      id === "years" &&
        parsedKeepYears &&
        !parsedKeepYears.hasExplicitMonths &&
        (currentItem?.isLegacyDecimal || parsedKeepYears.isLegacyDecimal),
    );
    setItems((prev) => {
      const updated = prev.map((item) => {
        if (item.id !== id) return item;
        return {
          ...item,
          value: keptFormatted,
          ...(item.offerBreakdown ? { offerBreakdown: { ...item.offerBreakdown, isUserOverride: true } } : {}),
          isLegacyDecimal: id === "years" ? keepLegacy : item.isLegacyDecimal,
          userChanged: false,
          userChangeAck: true,
          confirmed: true,
          isEditingInline: false,
          showSecondLook: false,
          secondLookPending: false,
        };
      });
      return id.startsWith("payment_items_") ? applyPaymentItemsToOffer(updated) : updated;
    });
    syncResolvedInlineItem(id, "custom", id === "years" ? rawKeep : keptFormatted);
    const activeCaseId = caseId || cs?.id;
    if (activeCaseId) {
      const keyMap = CA_KEY_MAP;
      const factKey = keyMap[id] || id;
      const backendKeepVal =
        id === "years" && parsedKeepYears
          ? (parsedKeepYears.hasExplicitMonths ? rawKeep.trim() : parsedKeepYears.decimalYears)
          : keptFormatted;
      const prior = inFlightChangeByKeyRef.current[factKey] || Promise.resolve(null);
      trackPendingSave(
        prior.then(() =>
          fairexit.saveReviewData(activeCaseId, {
            key: factKey,
            action: 'keep_mine',
            value: backendKeepVal,
            agreed: true,
          }),
        ).then((res) => checkServerSave(res, id, factKey, currentItem?.label || factKey)).catch((err) => {
          console.error("Failed to keep value:", factKey, err);
          markNotSaved(id, currentItem?.label || factKey);
        }),
        factKey,
      );
    }
  };

  const toggleUserChangeAck = (id: string) => {
    const cur = items.find((i) => i.id === id);
    const nextAck = !cur?.userChangeAck;
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        return {
          ...item,
          userChangeAck: nextAck,
          confirmed: nextAck,
        };
      })
    );
    const activeCaseId = caseId || cs?.id;
    if (activeCaseId) {
      const factKey = CA_KEY_MAP[id] || id;
      trackPendingSave(
        fairexit.saveReviewData(activeCaseId, { key: factKey, action: 'ack_change', agreed: nextAck }),
        factKey,
      );
    }
  };

  if (isDone) {
    return <PaidReportReadyPage caseId={caseId} cs={cs} />;
  }

  return (
    <div className="min-h-screen bg-[#F6F4EF] text-[#17242F] font-sans antialiased selection:bg-[#0EB28D]/20 pb-20">
      {/* ── Top Header Navigation ── */}
      <header className="w-full bg-[#F6F4EF]/92 backdrop-blur-md border-b border-[#E7E4DD] px-4 lg:px-[40px] h-[57px] flex items-center sticky top-0 z-40">
        <div className="w-full max-w-[1200px] mx-auto flex items-center justify-between">
          <Link href="/" className="flex items-center group">
            <Image
              src="/fairexitlogo.png"
              alt="FairExit"
              width={103}
              height={26}
              className="h-[25.97px] w-auto object-contain"
              priority
            />
          </Link>

          <nav className="hidden md:flex items-center gap-[22px] text-[13.5px] font-[600] text-[#5A6B78]">
            <Link href="/#how" className="hover:text-[#062C55] transition">How it works</Link>
            <Link href="/#paths" className="hover:text-[#062C55] transition">Pricing</Link>
            <Link href="/faq" className="hover:text-[#062C55] transition">FAQ</Link>
            <Link href="/about" className="hover:text-[#062C55] transition">About</Link>
            <Link href="/" className="text-[#5A6B78] hover:text-[#062C55] transition underline text-[13px] font-[600]">Exit ✕</Link>
          </nav>

          <button
            type="button"
            aria-label="Open menu"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="md:hidden w-[36px] h-[36px] flex items-center justify-center rounded-[10px] border border-[#E7E4DD] bg-white text-[#062C55]"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={mobileMenuOpen ? "M6 18L18 6M6 6l12 12" : "M4 6h16M4 12h16M4 18h16"} />
            </svg>
          </button>
        </div>
      </header>

      {/* ── Stepper Navigation (Original FairExit Design) ── */}
      <div className="w-full max-w-[720px] mx-auto px-4 pt-6 pb-2">
        <div className="mb-4">
          <ol
            className="grid grid-cols-6 gap-1.5 list-none m-0 p-0 mb-2 text-center"
            id="stepsBar"
          >
            {[
              { num: "1", label: "Eligible", done: true },
              { num: "2", label: "Basics", done: true },
              { num: "3", label: "Money", done: true },
              { num: "4", label: "Key questions", done: true },
              { num: "5", label: "Details", done: true },
              { num: "★", label: "Your results", active: true },
            ].map((s) => {
              const isDone = s.done;
              const isCur = s.active;
              return (
                <li
                  key={s.label}
                  className={`relative pt-6 text-[11px] font-semibold transition-colors ${
                    isDone
                      ? "text-[#0c8f72]"
                      : isCur
                        ? "text-[#062c55] font-extrabold"
                        : "text-[#a7b0b8]"
                  }`}
                >
                  <i
                    className={`absolute top-0 left-1/2 -translate-x-1/2 w-[18px] h-[18px] rounded-full border-[1.5px] flex items-center justify-center not-italic text-[10px] font-extrabold transition-all duration-300 ${
                      isDone
                        ? "bg-[#0eb28d] border-[#0eb28d] text-white"
                        : isCur
                          ? "bg-[#062c55] border-[#062c55] text-white shadow-[0_0_0_4px_rgba(6,44,85,0.1)] scale-110"
                          : "bg-white border-[#d3cfc5] text-[#b7b1a6]"
                    }`}
                  >
                    {isDone ? "✓" : s.num}
                  </i>
                  <span
                    className={`block text-[10.5px] sm:text-[11px] leading-[14px] sm:leading-[17px] truncate ${
                      isCur ? "font-extrabold" : ""
                    }`}
                  >
                    {s.label}
                  </span>
                </li>
              );
            })}
          </ol>

          {/* Progress bar track */}
          <div className="h-1.5 bg-[#e9e5dc] rounded-full relative mx-2">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#0c8f72] to-[#0eb28d] transition-all duration-500 relative"
              style={{ width: "100%" }}
            >
              <span
                className="absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2 w-3.5 h-3.5 rounded-full bg-[#0eb28d] border-2 border-white shadow-[0_1px_4px_rgba(6,44,85,0.25)] transition-all duration-500 pointer-events-none"
                aria-hidden="true"
              />
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between mt-3 text-[12px] text-[#5A6B78] border-b border-[#E7E4DD] pb-3">
          <div className="font-bold tracking-tight text-[#5A6B78]">
            Your report · Step 2 of 3 · Check everything
          </div>
        </div>
      </div>

      {/* ── Main Single-Column 720px Card ── */}
      <main ref={reviewRootRef} className="w-full max-w-[720px] mx-auto px-4 mt-4">
        <div className="bg-white border border-[#E7E4DD] rounded-[14px] shadow-[0px_18px_40px_-18px_rgba(5,43,84,0.12)] p-5 sm:p-7 md:p-8">
          <div className="inline-flex items-center px-3 py-1 bg-white border border-[#E7E4DD] rounded-[6px] text-[12px] font-[700] text-[#062C55] mb-4">
            We read your documents
          </div>

          {!reviewLoaded ? (
            <div className="py-10 flex items-center gap-3 text-[#062C55] font-semibold">
              <span className="inline-block w-5 h-5 rounded-full border-[3px] border-[#C7E6D6] border-t-[#0EB28D] animate-spin" />
              <span>Loading what we read…</span>
            </div>
          ) : (
            <>
              <h1 className="font-serif font-[500] text-[24px] sm:text-[27px] leading-[1.15] text-[#062C55] tracking-[-0.5px] mb-3">
                Check everything your report will use
              </h1>

          <p className="font-sans font-normal text-[15px] sm:text-[15.5px] leading-[24px] text-[#17242F] mb-6">
            We&apos;ve read your letter and contract. Before we build your report, check that everything we found is right. Your report is built only on what you confirm here. About 2 minutes.
          </p>

          {/* Progress Card */}
          {isAllConfirmed ? (
            <div className="w-full bg-[#EEF8F3] border border-[#C7E6D6] rounded-[12px] shadow-[0px_18px_40px_-18px_rgba(5,43,84,0.12)] p-4 sm:px-5 sm:py-3.5 mb-8">
              <div className="flex items-center justify-between">
                <span className="font-sans font-[700] text-[15px] text-[#0C8F72]">
                  All set
                </span>
                <span className="font-sans font-[400] text-[13px] text-[#5A6B78]">
                  {confirmedCount} of {totalCount} confirmed
                </span>
              </div>
              <div className="w-full h-[4px] bg-[#EEF1F3] rounded-[2px] mt-2.5 overflow-hidden">
                <div className="h-full w-full bg-[#0EB28D] rounded-[2px]" />
              </div>
            </div>
          ) : (
            <div className="w-full bg-white border border-[#E7E4DD] rounded-[12px] shadow-[0px_18px_40px_-18px_rgba(5,43,84,0.12)] p-4 sm:px-5 sm:py-3.5 mb-8">
              <div className="flex items-center justify-between">
                <span className="font-sans font-[700] text-[15px] text-[#062C55]">
                  {confirmedCount} of {totalCount} confirmed
                </span>
                <div className="flex items-center gap-3">
                  {(confirmedCount < totalCount || hasBlockingMismatches) && (
                    <span
                      onClick={() => {
                        if (hasBlockingMismatches) {
                          setConflictBlockNotice(mismatchHelperText);
                          scrollToFirstUnresolvedMismatch();
                        }
                      }}
                      className={hasBlockingMismatches ? "inline-block cursor-not-allowed" : "inline-block"}
                    >
                      <button
                        type="button"
                        disabled={hasBlockingMismatches}
                        onClick={handleConfirmAll}
                        data-testid="confirm-all-btn"
                        className={
                          hasBlockingMismatches
                            ? "text-[12px] font-[700] text-[#9AA6B2] cursor-not-allowed pointer-events-none"
                            : "text-[12px] font-[700] text-[#0C8F72] hover:underline cursor-pointer"
                        }
                      >
                        Confirm all
                      </button>
                    </span>
                  )}
                  <span className="font-sans text-[13px] text-[#5A6B78]">
                    {remainingCount} to go
                  </span>
                </div>
              </div>
              <div className="w-full h-[4px] bg-[#EEF1F3] rounded-[2px] mt-2.5 overflow-hidden">
                <div
                  className="h-full bg-[#0EB28D] rounded-[2px] transition-all duration-300"
                  style={{ width: `${(confirmedCount / totalCount) * 100}%` }}
                />
              </div>
              {hasBlockingMismatches && (
                <p data-testid="confirm-all-mismatch-help" className="mt-2.5 text-[12.5px] font-[600] text-[#A3231F]">
                  {mismatchHelperText}
                </p>
              )}
            </div>
          )}

                    {/* Change 21: Location Mismatch Warning Banner */}
          {locationMismatch?.detected && !locationMismatchDismissed && (
            <div className="mb-8 rounded-[14px] bg-[#FFF8E7] border border-[#E8D196] border-l-4 border-l-[#B07A00] p-4.5 sm:p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <span className="text-[22px] leading-none mt-0.5">📍</span>
                <div>
                  <h4 className="font-sans font-[700] text-[15.5px] text-[#062C55]">
                    {locationMismatch.message || `Your documents mention ${locationMismatch.documentPlace || locationMismatch.docPlace}. Is ${locationMismatch.selectedPlace || locationMismatch.chosen} right?`}
                  </h4>
                  <p className="font-sans text-[13px] text-[#5A6B78] mt-0.5">
                    Severance laws and calculations are specific to each province or state. If you worked in {locationMismatch.documentPlace || locationMismatch.docPlace}, please update your region before generating the report.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                <button
                  type="button"
                  onClick={() => setShowChangeRegionModal(true)}
                  className="px-4 py-2 bg-[#062C55] hover:bg-[#0C3B6E] text-white font-sans font-[700] text-[13px] rounded-[8px] transition cursor-pointer shadow-xs"
                >
                  Change region
                </button>
                <button
                  type="button"
                  onClick={() => setLocationMismatchDismissed(true)}
                  className="px-3 py-2 text-[#5A6B78] hover:text-[#062C55] font-sans font-[600] text-[13px] rounded-[8px] hover:bg-black/5 transition cursor-pointer"
                >
                  It&apos;s right
                </button>
              </div>
            </div>
          )}

          {!isAllConfirmed && (
            <>
              {/* SECTION 1: Check these first (Only if contract or years conflict exists; offer confirmation uses centered card) */}
              {(hasContractConflict || hasYearsConflict) && (
                <div className="mb-8">
                  <div className="flex items-baseline gap-2 mb-3">
                    <h2 className="font-sans font-[700] text-[17px] text-[#062C55]">
                      Check these first
                    </h2>
                    <span className="font-sans font-normal text-[12.5px] text-[#5A6B78]">
                      your answers and your documents differ
                    </span>
                  </div>

                  <div className="space-y-4">
                    {/* Conflict Card: Years on the job */}
                    {hasYearsConflict && (
                      <div
                        data-testid="years-conflict-card"
                        data-unresolved-mismatch={yearsConflictChoice === null ? "true" : undefined}
                        className={
                          yearsConflictChoice === null
                            ? "needs-pick bg-[#FFF8F8] border-2 border-[#D42E2B] border-l-4 border-l-[#D42E2B] rounded-[14px] p-5 sm:p-6 shadow-xs"
                            : "bg-white border border-[#E7E4DD] border-l-4 border-l-[#0C8F72] rounded-[14px] p-5 sm:p-6 shadow-xs"
                        }
                      >
                        <div className="mb-1.5 flex items-center gap-2">
                          <span
                            className={
                              yearsConflictChoice === null
                                ? "inline-flex items-center px-2 py-0.5 rounded bg-[#D42E2B] text-white text-[11px] font-[700] uppercase tracking-wider"
                                : "font-sans font-[800] text-[11.5px] tracking-[1px] text-[#0C8F72] uppercase"
                            }
                          >
                            {yearsConflictChoice === null ? "Mismatch" : "Resolved"}
                          </span>
                        </div>
                        <h3 className="font-serif font-[600] text-[20px] leading-[26px] text-[#062C55] mb-1.5">
                          Years on the job
                        </h3>
                        <p className="font-sans text-[14px] text-[#5A6B78] leading-[21px] mb-4">
                          Please choose which value is correct. Your contract&apos;s start date doesn&apos;t match the years you gave us.
                        </p>
                        {yearsConflictError && (
                          <div role="alert" className="mb-3 rounded-[8px] bg-[#FBECEB] border border-[#F5C6C5] px-3 py-2 text-[13px] font-[600] text-[#A3231F]">
                            {yearsConflictError}
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                          <div
                            className={`rounded-[10px] p-4 flex flex-col justify-between transition border ${
                              yearsConflictChoice === "contract"
                                ? "bg-[#EEF8F3] border-[#0C8F72] ring-1 ring-[#0C8F72]"
                                : "bg-white border-[#E7E4DD]"
                            }`}
                          >
                            <div>
                              <span className="font-sans text-[12.5px] text-[#5A6B78] block">
                                Document says (your contract)
                              </span>
                              <span className="font-sans font-bold text-[19px] text-[#062C55] block mt-0.5">
                                {docYearsDisplay || (docYearsValue != null ? `${docYearsValue} years` : "")}
                              </span>
                              {docYearsQuote && (
                                <p className="font-sans italic text-[12.5px] text-[#5A6B78] mt-2 mb-3 leading-[17px]">
                                  &ldquo;{docYearsQuote}&rdquo;{docYearsWhere ? ` · ${docYearsWhere}` : ""}
                                </p>
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={yearsConflictBusy}
                              onClick={() => handleChooseYearsConflict("contract")}
                              className={`w-full h-[38px] rounded-[8px] font-sans font-[700] text-[13px] transition cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50 ${
                                yearsConflictChoice === "contract"
                                  ? "bg-[#0C8F72] text-white"
                                  : "border border-[#0C8F72] text-[#0C8F72] bg-white hover:bg-[#0C8F72]/5"
                              }`}
                            >
                              {yearsConflictChoice === "contract"
                                ? "✓ Selected (document)"
                                : `Use document${docYearsDisplay ? ` — ${docYearsDisplay}` : docYearsValue != null ? ` — ${docYearsValue} years` : ""}`}
                            </button>
                          </div>

                          <div
                            className={`rounded-[10px] p-4 flex flex-col justify-between transition border ${
                              yearsConflictChoice === "told"
                                ? "bg-[#EEF8F3] border-[#0C8F72] ring-1 ring-[#0C8F72]"
                                : "bg-white border-[#E7E4DD]"
                            }`}
                          >
                            <div>
                              <span className="font-sans text-[12.5px] text-[#5A6B78] block">
                                Your answer
                              </span>
                              <span className="font-sans font-bold text-[19px] text-[#062C55] block mt-0.5">
                                {intakeYearsDisplay}
                              </span>
                              <p className="font-sans text-[12.5px] text-[#5A6B78] mt-2 mb-3 leading-[17px]">
                                Based on what you told us.
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={yearsConflictBusy}
                              onClick={() => handleChooseYearsConflict("told")}
                              className={`w-full h-[38px] rounded-[8px] font-sans font-[700] text-[13px] transition cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50 ${
                                yearsConflictChoice === "told"
                                  ? "bg-[#0C8F72] text-white"
                                  : "border border-[#0C8F72] text-[#0C8F72] bg-white hover:bg-[#0C8F72]/5"
                              }`}
                            >
                              {yearsConflictChoice === "told"
                                ? "✓ Selected (my answer)"
                                : `Use my answer${intakeYearsDisplay ? ` — ${intakeYearsDisplay}` : ""}`}
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Conflict Card: Limits you to the legal minimum */}
                    {hasContractConflict && (
                      <div
                        data-testid="contract-conflict-card"
                        data-unresolved-mismatch={contractConflictChoice === null ? "true" : undefined}
                        className={
                          contractConflictChoice === null
                            ? "needs-pick bg-[#FFF8F8] border-2 border-[#D42E2B] border-l-4 border-l-[#D42E2B] rounded-[14px] p-5 sm:p-6 shadow-xs"
                            : "bg-white border border-[#E7E4DD] border-l-4 border-l-[#0C8F72] rounded-[14px] p-5 sm:p-6 shadow-xs"
                        }
                      >
                        <div className="mb-1.5 flex items-center gap-2">
                          <span
                            className={
                              contractConflictChoice === null
                                ? "inline-flex items-center px-2 py-0.5 rounded bg-[#D42E2B] text-white text-[11px] font-[700] uppercase tracking-wider"
                                : "font-sans font-[800] text-[11.5px] tracking-[1px] text-[#0C8F72] uppercase"
                            }
                          >
                            {contractConflictChoice === null ? "Mismatch" : "Resolved"}
                          </span>
                        </div>
                        <h3 className="font-serif font-[600] text-[20px] leading-[26px] text-[#062C55] mb-1.5">
                          Limits you to the legal minimum
                        </h3>
                        <p className="font-sans text-[14px] text-[#5A6B78] leading-[21px] mb-4">
                          Please choose which value is correct. Your answer and your contract differ on whether your contract limits you.
                        </p>
                        {contractConflictError && (
                          <div role="alert" className="mb-3 rounded-[8px] bg-[#FBECEB] border border-[#F5C6C5] px-3 py-2 text-[13px] font-[600] text-[#A3231F]">
                            {contractConflictError}
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                          {/* Box 1: Your contract says */}
                          <div
                            className={`rounded-[10px] p-4 flex flex-col justify-between transition border ${
                              contractConflictChoice === "contract"
                                ? "bg-[#EEF8F3] border-[#0C8F72] ring-1 ring-[#0C8F72]"
                                : "bg-white border-[#E7E4DD]"
                            }`}
                          >
                            <div>
                              <span className="font-sans text-[12.5px] text-[#5A6B78] block">
                                Document says (your contract)
                              </span>
                              <span className="font-sans font-bold text-[19px] text-[#062C55] block mt-0.5">
                                {docContractLimitDisplay || "Yes, it limits me"}
                              </span>
                              {docContractLimitQuote && (
                                <p className="font-sans italic text-[12.5px] text-[#5A6B78] mt-2 mb-3 leading-[17px]">
                                  &ldquo;{docContractLimitQuote}&rdquo;{docContractLimitWhere ? ` · ${docContractLimitWhere}` : ""}
                                </p>
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={contractConflictBusy}
                              onClick={() => handleChooseContractConflict("contract")}
                              className={`w-full h-[38px] rounded-[8px] font-sans font-[700] text-[13px] transition cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50 ${
                                contractConflictChoice === "contract"
                                  ? "bg-[#0C8F72] text-white"
                                  : "border border-[#0C8F72] text-[#0C8F72] bg-white hover:bg-[#0C8F72]/5"
                              }`}
                            >
                              {contractConflictChoice === "contract" ? "✓ Selected (document)" : "Use document"}
                            </button>
                          </div>

                          {/* Box 2: You told us */}
                          <div
                            className={`rounded-[10px] p-4 flex flex-col justify-between transition border ${
                              contractConflictChoice === "told"
                                ? "bg-[#EEF8F3] border-[#0C8F72] ring-1 ring-[#0C8F72]"
                                : "bg-white border-[#E7E4DD]"
                            }`}
                          >
                            <div>
                              <span className="font-sans text-[12.5px] text-[#5A6B78] block">
                                Your answer
                              </span>
                              <span className="font-sans font-bold text-[19px] text-[#062C55] block mt-0.5">
                                {intakeContractLimitDisplay || "No, it doesn't"}
                              </span>
                              <p className="font-sans text-[12.5px] text-[#5A6B78] mt-2 mb-3 leading-[17px]">
                                Based on what you told us.
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={contractConflictBusy}
                              onClick={() => handleChooseContractConflict("told")}
                              className={`w-full h-[38px] rounded-[8px] font-sans font-[700] text-[13px] transition cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50 ${
                                contractConflictChoice === "told"
                                  ? "bg-[#0C8F72] text-white"
                                  : "border border-[#0C8F72] text-[#0C8F72] bg-white hover:bg-[#0C8F72]/5"
                              }`}
                            >
                              {contractConflictChoice === "told" ? "✓ Selected (my answer)" : "Use my answer"}
                            </button>
                          </div>
                        </div>

                        {/* "Something else" link */}
                        <div className="mt-3.5">
                          {!showContractConflictCustom ? (
                            <button
                              type="button"
                              onClick={() => setShowContractConflictCustom(true)}
                              className="font-sans text-[13.5px] font-[700] text-[#0C8F72] underline hover:opacity-80 cursor-pointer"
                            >
                              Something else
                            </button>
                          ) : (
                            <div className="p-3.5 bg-[#FAF9F5] border border-[#E7E4DD] rounded-[10px] mt-2 space-y-3">
                              <label className="block text-[13px] font-[700] text-[#062C55]">
                                Enter clarification or custom status:
                              </label>
                              <div className="flex gap-2">
                                <input
                                  type="text"
                                  placeholder="e.g. Clause is ambiguous / under review"
                                  value={contractConflictCustomVal}
                                  onChange={(e) => setContractConflictCustomVal(e.target.value)}
                                  className="h-[38px] px-3 rounded-[8px] border border-[#D8D3C8] bg-white text-[14px] text-[#062C55] flex-1"
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (contractConflictCustomVal) {
                                      handleChooseContractConflict("custom", contractConflictCustomVal);
                                    }
                                  }}
                                  className="h-[38px] px-4 rounded-[8px] bg-[#062C55] text-white text-[13px] font-bold"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setShowContractConflictCustom(false)}
                                  className="h-[38px] px-3 rounded-[8px] border border-[#D8D3C8] text-[#5A6B78] text-[13px]"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* SECTION 2: We need one more number (Missing numbers) */}
              {(!workedHasDocValue || hasBonusQuestion) && (
              <div className="mb-8">
                <div className="flex items-baseline gap-2 mb-3">
                  <h2 className="font-sans font-[700] text-[17px] text-[#062C55]">
                    We need one more number
                  </h2>
                  <span className="font-sans font-normal text-[12.5px] text-[#5A6B78]">
                    {workedHasDocValue && bonusDoc ? "check this number" : "your documents don’t say"}
                  </span>
                </div>

                <div className="space-y-3.5">
                  {/* Card 1: Working notice weeks (only when the letter does not say) */}
                  {!workedHasDocValue && (
                  <div className="bg-white border border-[#E7E4DD] border-l-4 border-l-[#2F6AA3] rounded-[14px] p-5 sm:p-6 shadow-xs">
                    <span className="font-sans font-[800] text-[11.5px] tracking-[1px] text-[#2F6AA3] uppercase block mb-1">
                      ONE MORE NUMBER
                    </span>
                    <p className="font-sans font-[700] text-[15px] sm:text-[16px] text-[#062C55] mb-3.5">
                      Did you keep working after they told you? How many weeks?
                    </p>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <div className="relative">
                        <input
                          type="number"
                          min="0"
                          placeholder="Weeks"
                          value={workingWeeks}
                          onChange={(e) => {
                            setWorkingWeeks(e.target.value);
                            setWorkingWeeksSaved(false);
                          }}
                          className="w-[170px] h-[45.5px] px-3.5 bg-[#FFFDF5] border border-[#E7C074] border-l-4 border-l-[#E7B74D] rounded-[10px] text-[15px] font-[600] text-[#062C55] placeholder:text-[#8A96A0] focus:outline-none focus:ring-1 focus:ring-[#E7B74D]"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => handleSaveWorkingWeeks(workingWeeks)}
                        className={`h-[45.5px] px-5 rounded-[10px] font-sans font-[700] text-[14px] transition cursor-pointer flex items-center justify-center gap-1.5 ${
                          workingWeeksSaved
                            ? "bg-[#0C8F72] text-white"
                            : "bg-[#062C55] hover:bg-[#041D38] text-white"
                        }`}
                      >
                        {workingWeeksSaved ? "✓ Saved" : "Save"}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSaveWorkingWeeks("0")}
                        className="h-[45.5px] px-5 rounded-[10px] bg-white border border-[#D8D3C8] text-[#062C55] font-sans font-[700] text-[14px] hover:bg-[#F6F4EF] transition cursor-pointer"
                      >
                        Not sure
                      </button>
                    </div>

                    <p className="font-sans text-[12.5px] text-[#5A6B78] mt-2.5">
                      Enter 0 if you stopped working right away.
                    </p>
                  </div>
                  )}

                  {/* Card 2: Bonus each year (Only if user had bonus in answers) */}
                  {hasBonusQuestion && (
                    <div className="bg-white border border-[#E7E4DD] border-l-4 border-l-[#2F6AA3] rounded-[14px] p-5 sm:p-6 shadow-xs">
                      <span className="font-sans font-[800] text-[11.5px] tracking-[1px] text-[#2F6AA3] uppercase block mb-1">
                        ONE MORE NUMBER
                      </span>
                      <p className="font-sans font-[700] text-[15px] sm:text-[16px] text-[#062C55] mb-3.5">
                        About how much was your bonus each year?
                      </p>
                      {bonusDoc && (
                        <p className="font-sans text-[13px] text-[#5A6B78] -mt-2 mb-3">
                          Your documents say {bonusDoc.display}. Save it, or enter your own number.
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-2.5">
                        <div className="relative">
                          <input
                            type="text"
                            placeholder="$ per year"
                            value={bonusAmount}
                            onChange={(e) => {
                              setBonusAmount(e.target.value);
                              setBonusSaved(false);
                            }}
                            className="w-[170px] h-[45.5px] px-3.5 bg-[#FFFDF5] border border-[#E7C074] border-l-4 border-l-[#E7B74D] rounded-[10px] text-[15px] font-[600] text-[#062C55] placeholder:text-[#8A96A0] focus:outline-none focus:ring-1 focus:ring-[#E7B74D]"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => handleSaveBonus(bonusAmount)}
                          className={`h-[45.5px] px-5 rounded-[10px] font-sans font-[700] text-[14px] transition cursor-pointer flex items-center justify-center gap-1.5 ${
                            bonusSaved
                              ? "bg-[#0C8F72] text-white"
                              : "bg-[#062C55] hover:bg-[#041D38] text-white"
                          }`}
                        >
                          {bonusSaved ? "✓ Saved" : "Save"}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSaveBonus("0")}
                          className="h-[45.5px] px-5 rounded-[10px] bg-white border border-[#D8D3C8] text-[#062C55] font-sans font-[700] text-[14px] hover:bg-[#F6F4EF] transition cursor-pointer"
                        >
                          Not sure
                        </button>
                      </div>

                      <p className="font-sans text-[12.5px] text-[#5A6B78] mt-2.5">
                        A rough number is fine. Enter 0 if you had no bonus.
                      </p>
                    </div>
                  )}
                </div>
              </div>
              )}
            </>
          )}

          {/* SECTION 3: About you (you told us) */}
          <div className="mb-8">
            <div className="flex items-baseline gap-2 mb-3">
              <h2 className="font-sans font-[700] text-[17px] text-[#062C55]">
                About you
              </h2>
              <span className="font-sans font-normal text-[12.5px] text-[#5A6B78]">
                you told us
              </span>
            </div>

            <div className="space-y-2.5">
              {items.filter((item) => item.section === "you").map((item) => {
                const inlineMismatch =
                  item.id === "age" ? ageMismatch : item.id === "salary" ? payMismatch : undefined;
                return (
                  <ItemCard
                    key={item.id}
                    item={item}
                    hasUnresolvedMismatch={Boolean(inlineMismatch || (item.id === "years" && unresolvedYearsConflict))}
                    inlineMismatch={inlineMismatch}
                    mismatchBusy={Boolean(inlineMismatch && mismatchSavingKey === inlineMismatch.key)}
                    mismatchError={inlineMismatch ? mismatchErrorByKey[inlineMismatch.key] : undefined}
                    onResolveMismatch={handleResolveSingleMismatch}
                    onToggleConfirm={() => toggleConfirm(item.id)}
                    onStartInlineEdit={() => startInlineEdit(item.id)}
                    onCancelInlineEdit={() => cancelInlineEdit(item.id)}
                    onSaveInline={(val, force) => handleSaveInline(item.id, val, force)}
                    onFixPlausibility={() => handleFixPlausibility(item.id)}
                    onUseDocumentValue={() => handleUseDocumentValue(item.id)}
                    onKeepUserValue={() => handleKeepUserValue(item.id)}
                    onToggleUserChangeAck={() => toggleUserChangeAck(item.id)}
                    onViewCitation={(cit) =>
                      setActiveCitation({ title: item.label, text: cit })
                    }
                    onAddClearerCopy={navigateToClearerCopyUpload}
                  />
                );
              })}
            </div>
          </div>

          {/* SECTION 4: Your offer (from your letter) */}
          <div className="mb-8">
            <div className="flex items-baseline gap-2 mb-3">
              <h2 className="font-sans font-[700] text-[17px] text-[#062C55]">
                Your offer
              </h2>
              <span className="font-sans font-normal text-[12.5px] text-[#5A6B78]">
                from your letter
              </span>
            </div>

            <div className="space-y-2.5">
              {items.filter((item) => item.section === "offer").map((item) => (
                <ItemCard
                  key={item.id}
                  item={item}
                  hasUnresolvedMismatch={item.id === "offerMoney" && unresolvedOfferConflict}
                  offerConflictPanel={
                    item.id === "offerMoney" && offerConflictChoice === null && hasOfferConflict && (
                      <InlineOfferConflictBanner
                        docSourceText={
                          docOfferWhere
                            ? /^your\s+(letter|agreement|contract)/i.test(docOfferWhere.trim())
                              ? `${docOfferWhere.trim()}, says:`
                              : `Your letter, ${docOfferWhere.trim()}, says:`
                            : "Your letter says:"
                        }
                        docDisplay={docOfferDisplay}
                        docBreakdown={docOfferBreakdown}
                        docQuote={docOfferQuote}
                        keepDisplay={
                          item.value ||
                          intakeOfferDisplay ||
                          (intakeOfferNum ? `$${intakeOfferNum.toLocaleString()}` : "")
                        }
                        busy={offerConflictBusy}
                        error={offerConflictError}
                        onUseDocument={() => handleChooseOfferConflict("letter")}
                        onKeepCurrent={() => handleChooseOfferConflict("intake")}
                        onAddClearerCopy={navigateToClearerCopyUpload}
                      />
                    )
                  }
                  onToggleConfirm={() => toggleConfirm(item.id)}
                  onStartInlineEdit={() => startInlineEdit(item.id)}
                  onCancelInlineEdit={() => cancelInlineEdit(item.id)}
                  onSaveInline={(val, force) => handleSaveInline(item.id, val, force)}
                  onFixPlausibility={() => handleFixPlausibility(item.id)}
                  onUseDocumentValue={() => handleUseDocumentValue(item.id)}
                  onKeepUserValue={() => handleKeepUserValue(item.id)}
                  onToggleUserChangeAck={() => toggleUserChangeAck(item.id)}
                  onViewCitation={(cit) =>
                    setActiveCitation({ title: item.label, text: cit })
                  }
                  onAddClearerCopy={navigateToClearerCopyUpload}
                />
              ))}
            </div>
          </div>

          {/* SECTION 5: Your contract (from your contract) */}
          <div className="mb-8">
            <div className="flex items-baseline gap-2 mb-3">
              <h2 className="font-sans font-[700] text-[17px] text-[#062C55]">
                Your contract
              </h2>
              <span className="font-sans font-normal text-[12.5px] text-[#5A6B78]">
                from your contract
              </span>
            </div>

            <div className="space-y-2.5">
              {items.filter((item) => item.section === "contract").map((item) => (
                <ItemCard
                  key={item.id}
                  item={item}
                  hasUnresolvedMismatch={item.id === "contractLimit" && unresolvedContractConflict}
                  onToggleConfirm={() => toggleConfirm(item.id)}
                  onStartInlineEdit={() => startInlineEdit(item.id)}
                  onCancelInlineEdit={() => cancelInlineEdit(item.id)}
                  onSaveInline={(val, force) => handleSaveInline(item.id, val, force)}
                  onFixPlausibility={() => handleFixPlausibility(item.id)}
                  onUseDocumentValue={() => handleUseDocumentValue(item.id)}
                  onKeepUserValue={() => handleKeepUserValue(item.id)}
                  onToggleUserChangeAck={() => toggleUserChangeAck(item.id)}
                  onViewCitation={(cit) =>
                    setActiveCitation({ title: item.label, text: cit })
                  }
                  onAddClearerCopy={navigateToClearerCopyUpload}
                />
              ))}
            </div>
          </div>

          {conflictBlockNotice && (
            <p role="alert" className="mt-6 text-sm font-[600] text-[#A3231F]">
              {conflictBlockNotice}
            </p>
          )}

          {/* Confirmation Checkbox Box */}
          <div
            onClick={async () => {
              if (hasBlockingMismatches) {
                setConflictBlockNotice(mismatchHelperText);
                scrollToFirstUnresolvedMismatch();
                return;
              }
              const nextVal = !declaredCorrect;
              setConflictBlockNotice("");
              setBuildError("");
              if (nextVal) {
                const activeCaseId = caseId || cs?.id;
                if (activeCaseId) {
                  try {
                    await fairexit.attest(activeCaseId);
                  } catch (err) {
                    console.error("Failed to attest review page:", err);
                    setDeclaredCorrect(false);
                    setConflictBlockNotice(toPlainReportErrorMessage(err));
                    scrollToFirstUnresolvedMismatch();
                    return;
                  }
                }
              }
              setDeclaredCorrect(nextVal);
            }}
            className={`rounded-[14px] p-4.5 sm:p-5 ${conflictBlockNotice ? "mt-3" : "mt-8"} mb-5 flex items-start gap-3.5 shadow-xs transition border ${
              hasBlockingMismatches
                ? "bg-[#FAF9F5] border-[#E7E4DD] opacity-70 cursor-not-allowed"
                : declaredCorrect
                  ? "bg-[#EEF8F3] border-[#0C8F72] cursor-pointer"
                  : "bg-white border-[#E7E4DD] hover:border-[#C9D1D7] cursor-pointer"
            }`}
          >
            <div
              className={`w-[22px] h-[22px] rounded-[3px] flex items-center justify-center shrink-0 mt-0.5 transition ${
                declaredCorrect
                  ? "bg-[#0C8F72] text-white text-[16px] font-extrabold"
                  : "border-[1.5px] border-[#8A96A0] bg-white"
              }`}
            >
              {declaredCorrect && "✓"}
            </div>
            <p className="font-sans font-[700] text-[14.5px] leading-[22px] text-[#17242F] select-none">
              I&apos;ve checked each item against my documents and confirmed it&apos;s correct to the best of my knowledge. I understand my report is built on what I confirmed here.
              {changedItemsCount > 0 && (
                <span className="block mt-1 font-bold text-[#7A3CE3]">
                  This includes {changedItemsCount} {changedItemsCount === 1 ? "change" : "changes"}.
                </span>
              )}
            </p>
          </div>

          {/* Bottom Action CTA */}
          <div>
            {buildError && <p role="alert" className="mb-3 text-sm text-[#A3231F]">{buildError}</p>}
            <div
              onClick={() => {
                if (hasBlockingMismatches) {
                  setConflictBlockNotice(mismatchHelperText);
                  scrollToFirstUnresolvedMismatch();
                  return;
                }
                if (isAllConfirmed && !declaredCorrect) {
                  setConflictBlockNotice("Please tick the personal confirmation box above before building your report.");
                }
              }}
            >
            <button
              type="button"
              disabled={!canBuild || isBuilding}
              onClick={async () => {
                if (hasBlockingMismatches) {
                  setConflictBlockNotice(mismatchHelperText);
                  scrollToFirstUnresolvedMismatch();
                  return;
                }
                if (!declaredCorrect) {
                  setConflictBlockNotice("Please tick the personal confirmation box above before building your report.");
                  return;
                }
                if (buildSubmitLock.current || isBuilding) return;
                const activeCaseId = caseId || cs?.id;
                if (!activeCaseId) {
                  showErrorModal({
                    title: "Case Not Found",
                    message: "No case identifier was found to start building your report.",
                    stage: "Report Generation",
                  });
                  return;
                }
                buildSubmitLock.current = true;
                setIsBuilding(true);
                setBuildError("");

                try {
                  if (pendingSavesRef.current.length > 0) {
                    const pending = pendingSavesRef.current.splice(0, pendingSavesRef.current.length);
                    await Promise.allSettled(pending);
                  }
                  // Keep attestation requirement before building report
                  await fairexit.attest(activeCaseId);
                  const buildRes = await fairexit.buildReport(activeCaseId);

                  // Navigate to the existing step=building experience as soon as build starts or is already processing
                  if (buildRes?.status === "ready" && buildRes?.pdfReady) {
                    if (onContinue) {
                      onContinue("ready");
                    } else {
                      setIsDone(true);
                      router.push(`/report?step=ready${activeCaseId ? `&case=${activeCaseId}` : ""}`);
                    }
                  } else {
                    if (onContinue) {
                      onContinue("building");
                    } else {
                      setIsDone(true);
                      router.push(`/report?step=building${activeCaseId ? `&case=${activeCaseId}` : ""}`);
                    }
                  }
                } catch (err) {
                  buildSubmitLock.current = false;
                  setIsBuilding(false);
                  const apiErr =
                    err instanceof FairExitApiError
                      ? err
                      : new FairExitApiError(0, err instanceof Error ? err.message : "Failed to start report generation");
                  console.error("Report generation failed:", {
                    status: apiErr.status,
                    requestId: apiErr.requestId,
                    message: apiErr.message,
                  });
                  const plainMessage = toPlainReportErrorMessage(
                    apiErr,
                    "We couldn't build your report right now. Please check your confirmed details and try again."
                  );
                  setBuildError(plainMessage);
                  showErrorModal({
                    title: "Report Generation Failed",
                    message: plainMessage,
                    stage: "Report Generation",
                    statusCode: apiErr.status,
                    requestId: apiErr.requestId,
                  });
                }
              }}
              className={`w-full h-[48px] rounded-[9px] font-sans font-[700] text-[16px] transition flex items-center justify-center ${
                canBuild && !isBuilding
                  ? "bg-[#0EB28D] hover:bg-[#0C8F72] text-white shadow-[0px_18px_40px_-18px_rgba(5,43,84,0.12)] cursor-pointer"
                  : `bg-[#C9D1D7] text-white cursor-not-allowed opacity-90${hasBlockingMismatches ? " pointer-events-none" : ""}`
              }`}
            >
              {isBuilding ? (
                <div className="flex items-center gap-2">
                  <span className="w-4 h-4 rounded-full border-2 border-white border-t-transparent animate-spin" />
                  <span>Building your report…</span>
                </div>
              ) : canBuild ? (
                "Build my report (PDF) →"
              ) : hasBlockingMismatches ? (
                mismatchHelperText
              ) : remainingCount > 0 ? (
                `Confirm ${remainingCount} more to build your report`
              ) : (
                "Check the confirmation box above to proceed"
              )}
            </button>
            </div>
          </div>
            </>
          )}
        </div>
      </main>

      {/* ── Citation Modal ("See the words") ── */}
      {activeCitation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-xs">
          <div className="bg-white border border-[#E7E4DD] rounded-[14px] shadow-2xl max-w-[520px] w-full p-6 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-3 border-b border-[#E7E4DD]">
              <span className="font-sans font-[700] text-[12px] uppercase tracking-wider text-[#0C8F72]">
                Document Excerpt
              </span>
              <button
                type="button"
                onClick={() => setActiveCitation(null)}
                className="w-7 h-7 flex items-center justify-center rounded-full text-[#5A6B78] hover:text-[#062C55] hover:bg-[#F6F4EF]"
              >
                ✕
              </button>
            </div>
            <div className="mt-3.5 mb-2">
              <h4 className="font-serif font-[600] text-[18px] text-[#062C55] mb-2">
                {activeCitation.title}
              </h4>
              <div className="p-4 bg-[#FAF9F5] border border-[#E7E4DD] rounded-[8px] font-serif italic text-[14px] leading-[22px] text-[#17242F]">
                {activeCitation.text}
              </div>
            </div>
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setActiveCitation(null)}
                className="px-5 h-[38px] rounded-[8px] bg-[#062C55] text-white font-[700] text-[13px] hover:bg-[#041D38]"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}


      {/* ── Change Jurisdiction Modal ── */}
      <ChangeJurisdictionModal
        isOpen={showChangeRegionModal}
        onClose={() => setShowChangeRegionModal(false)}
        caseId={caseId || (cs?.id as string) || ""}
        currentCountry="CA"
        currentRegion={items.find(i => i.id === 'province')?.value || (cs?.jurisdiction as any)?.name || answers.provinceName || (cs ? "" : data.provinceName || data.province) || ""}
        suggestedCountry={locationMismatch?.documentCountry || (/\bcanada\b/i.test(`${locationMismatch?.documentPlace || ""} ${locationMismatch?.docPlace || ""}`) ? "CA" : /\b(?:US|USA|United States)\b/.test(`${locationMismatch?.documentPlace || ""} ${locationMismatch?.docPlace || ""}`) ? "US" : null)}
        suggestedRegion={locationMismatch?.documentRegion || locationMismatch?.docPlace || locationMismatch?.documentPlace}
        onSuccess={(result, updatedRegion) => {
          handleJurisdictionChanged(updatedRegion || locationMismatch?.documentRegion || locationMismatch?.docPlace || locationMismatch?.documentPlace || undefined, result);
        }}
      />
    </div>
  );
}

// ── Single Review Item Card Component ──
function ItemCard({
  item,
  hasUnresolvedMismatch,
  inlineMismatch,
  mismatchBusy,
  mismatchError,
  onResolveMismatch,
  offerConflictPanel,
  onToggleConfirm,
  onStartInlineEdit,
  onCancelInlineEdit,
  onSaveInline,
  onFixPlausibility,
  onUseDocumentValue,
  onKeepUserValue,
  onToggleUserChangeAck,
  onViewCitation,
  onAddClearerCopy,
}: {
  item: ReviewItem;
  hasUnresolvedMismatch?: boolean;
  inlineMismatch?: Mismatch;
  mismatchBusy?: boolean;
  mismatchError?: string;
  onResolveMismatch?: (key: string, pick: "user" | "doc") => void;
  offerConflictPanel?: React.ReactNode;
  onToggleConfirm: () => void;
  onStartInlineEdit: () => void;
  onCancelInlineEdit: () => void;
  onSaveInline: (val: string, force?: boolean) => void;
  onFixPlausibility: () => void;
  onUseDocumentValue: () => void;
  onKeepUserValue: () => void;
  onToggleUserChangeAck: () => void;
  onViewCitation: (citation: string) => void;
  onAddClearerCopy: () => void;
}) {
  const cfg = CA_FIELD_CONFIGS[item.id];
  const showRedMismatchCard = Boolean(inlineMismatch || offerConflictPanel || hasUnresolvedMismatch);

  // 1. CONFIRMED ROW STATE (Matches Image 1)
  if (item.confirmed && !item.isEditingInline && !item.userChanged && !item.showSecondLook && !showRedMismatchCard) {
    const hasSplitPill = Boolean(
      item.id === "offerMoney" &&
        item.offerBreakdown &&
        item.offerBreakdown.conditionalAdded > 0 &&
        !item.offerBreakdown.isUserOverride
    );
    const rawVal = item.value || "Yes";
    const isLongVal = rawVal.length > 25;
    const isNoDate = rawVal.toLowerCase().includes("no date");
    const displayPillVal =
      hasSplitPill && item.offerBreakdown
        ? `$${item.offerBreakdown.paidEitherWay.toLocaleString()} either way · $${item.offerBreakdown.ifSigned.toLocaleString()} if signed`
        : isNoDate && isLongVal
          ? "No date given"
          : rawVal;

    return (
      <div className="rounded-[10px] border border-[#E7E4DD] bg-white hover:border-[#D0CBC0] transition p-3.5 sm:px-5 sm:py-3.5 flex items-center justify-between gap-3 min-w-0">
        <div className="flex-1 min-w-[150px] sm:min-w-[180px] pr-2">
          <div className="flex items-center gap-2">
            <span className="font-sans font-bold text-[14.5px] leading-[20px] text-[#062C55]">
              {item.label}:
            </span>
            {item.isOptional && (
              <span className="text-[11.5px] font-medium text-[#5A6B78]">
                Optional
              </span>
            )}
          </div>
          {hasSplitPill && item.offerBreakdown && (
            <div className="font-sans text-[12px] leading-[17px] text-[#062C55] mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5">
              <span>Paid either way: <b>${item.offerBreakdown.paidEitherWay.toLocaleString()}</b></span>
              <span>Conditional on signing: <b>+${item.offerBreakdown.conditionalAdded.toLocaleString()}</b></span>
              <span>Total if signed: <b>${item.offerBreakdown.ifSigned.toLocaleString()}</b></span>
            </div>
          )}
          <div className="font-sans text-[12.5px] leading-[18px] text-[#5A6B78] mt-0.5">
            {item.source}
            {item.citation && (
              <>
                <span className="mx-1">·</span>
                <button
                  type="button"
                  onClick={() => onViewCitation(item.citation!)}
                  className="text-[#0C8F72] underline hover:opacity-80 font-medium cursor-pointer"
                >
                  See the words
                </button>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-col items-end shrink-0 max-w-[55%] sm:max-w-[60%]">
          <div
            onClick={onToggleConfirm}
            className="min-h-[34px] max-w-full px-3.5 py-1.5 rounded-[6px] font-sans font-bold text-[13px] flex items-center gap-1.5 transition cursor-pointer bg-[#0EB28D] text-white shadow-xs"
          >
            <svg
              className="w-3.5 h-3.5 shrink-0 text-white"
              viewBox="0 0 16 16"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <path
                d="M3.5 8.5L6.5 11.5L12.5 4.5"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span className={hasSplitPill ? "whitespace-nowrap" : "truncate max-w-[200px] sm:max-w-[340px]"} title={rawVal}>{displayPillVal}</span>
          </div>

          <button
            type="button"
            onClick={onStartInlineEdit}
            className="font-sans font-[600] text-[12px] leading-[18px] text-[#5A6B78] underline hover:text-[#062C55] transition cursor-pointer mt-1"
          >
            Change
          </button>
        </div>
      </div>
    );
  }

  // 2. NORMAL OR USER-CHANGED ROW STATE (Matches Image 3)
  return (
    <div
      data-unresolved-mismatch={showRedMismatchCard ? "true" : undefined}
      className={
        showRedMismatchCard
          ? "needs-pick rounded-[10px] border-2 border-[#D42E2B] bg-[#FFF8F8] transition p-4 sm:px-5 sm:py-4"
          : "rounded-[10px] border border-[#E7E4DD] bg-white hover:border-[#D0CBC0] transition p-4 sm:px-5 sm:py-4"
      }
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex-1 pr-2">
          <div className="flex items-center gap-2">
            <span className="font-sans font-bold text-[14.5px] text-[#062C55]">
              {item.label}
            </span>
            {item.isOptional && (
              <span className="px-1.5 py-0.5 rounded-[4px] bg-[#EEF1F3] text-[#5A6B78] text-[10px] font-bold tracking-wide">
                OPTIONAL
              </span>
            )}
          </div>
          {item.id === "offerMoney" && item.offerBreakdown && item.offerBreakdown.conditionalAdded > 0 && !item.offerBreakdown.isUserOverride ? (
            <div className="mt-1.5 grid grid-cols-1 sm:grid-cols-3 gap-2 text-[12.5px]">
              <div className="rounded-[7px] bg-[#EEF8F3] border border-[#C7E6D6] px-2.5 py-1.5">
                <span className="block text-[11px] font-[600] text-[#5A6B78]">Paid either way (guaranteed)</span>
                <span className="font-[700] text-[#062C55]">${item.offerBreakdown.paidEitherWay.toLocaleString()}</span>
              </div>
              <div className="rounded-[7px] bg-[#FBF3DF] border border-[#ECDCA6] px-2.5 py-1.5">
                <span className="block text-[11px] font-[600] text-[#5A6B78]">Conditional on signing</span>
                <span className="font-[700] text-[#062C55]">+${item.offerBreakdown.conditionalAdded.toLocaleString()}</span>
              </div>
              <div className="rounded-[7px] bg-[#FAF9F5] border border-[#E7E4DD] px-2.5 py-1.5">
                <span className="block text-[11px] font-[600] text-[#5A6B78]">Total if signed</span>
                <span className="font-[700] text-[#062C55]">${item.offerBreakdown.ifSigned.toLocaleString()}</span>
              </div>
            </div>
          ) : (
            <div className="font-sans font-bold text-[16px] text-[#062C55] mt-0.5">
              {item.value && item.value.toLowerCase().includes('no date') && item.value.length > 25
                ? 'No date given'
                : item.value || "—"}
            </div>
          )}
          <div className="font-sans text-[12.5px] text-[#5A6B78] mt-1 flex flex-wrap items-center gap-1.5">
            <span>{item.source}</span>
            {item.citation && (
              <>
                <span>·</span>
                <button
                  type="button"
                  onClick={() => onViewCitation(item.citation!)}
                  className="text-[#0C8F72] underline hover:opacity-80 font-medium cursor-pointer"
                >
                  See the words
                </button>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-center shrink-0">
          {!item.hasOnlyChange && !showRedMismatchCard && (
            <button
              type="button"
              onClick={onToggleConfirm}
              className="h-[38px] px-5 rounded-[8px] font-sans font-bold text-[13.5px] transition cursor-pointer flex items-center justify-center gap-1.5 bg-white border border-[#0C8F72] text-[#0C8F72] hover:bg-[#0C8F72]/5"
            >
              Yes
            </button>
          )}
          <button
            type="button"
            onClick={onStartInlineEdit}
            className="h-[38px] px-4 rounded-[8px] bg-white border border-[#D8D3C8] text-[#062C55] font-sans font-bold text-[13.5px] hover:bg-[#F6F4EF] transition cursor-pointer flex items-center justify-center"
          >
            Change
          </button>
        </div>
      </div>

      {/* Inline client mismatch UI for Age / Pay per year */}
      {inlineMismatch && onResolveMismatch && !item.isEditingInline && (
        <InlineMismatchPrompt
          mismatch={inlineMismatch}
          busy={mismatchBusy}
          error={mismatchError}
          onConfirm={onResolveMismatch}
        />
      )}

      {/* Inline Offer Amount Confirmation OR Amber "We looked again" banner */}
      {offerConflictPanel && !item.isEditingInline ? (
        offerConflictPanel
      ) : (item.userChanged || item.showSecondLook) && !item.isEditingInline ? (
        <div
          data-unresolved-mismatch={item.secondLookPending ? "true" : undefined}
          className="bg-[#FAF9F5] border border-[#E7E4DD] border-l-4 border-l-[#B07A00] rounded-[8px] p-3.5 sm:p-4 mt-3.5 animate-in fade-in duration-200"
        >
          <p className="font-sans text-[13.5px] text-[#062C55] mb-3">
            We looked again. {item.source ? `${item.source} says:` : "Your letter says:"}{" "}
            <span className="font-semibold">
              {item.id === "offerMoney" && item.offerBreakdown && item.offerBreakdown.conditionalAdded > 0
                ? `$${item.offerBreakdown.paidEitherWay.toLocaleString()} paid either way · $${item.offerBreakdown.conditionalAdded.toLocaleString()} conditional on signing · $${item.offerBreakdown.ifSigned.toLocaleString()} total if signed`
                : item.originalDocumentValue || "original"}
            </span>
            {item.citation && (
              <span className="block font-serif italic font-medium mt-1 text-[#17242F]">
                &ldquo;{item.citation.replace(/^"|"$/g, "")}&rdquo;
              </span>
            )}
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={onUseDocumentValue}
              className="h-[36px] px-4 rounded-[7px] bg-[#062C55] hover:bg-[#041D38] text-white font-[700] text-[13px] transition cursor-pointer"
            >
              Use {item.originalDocumentValue || "document value"}
            </button>
            <button
              type="button"
              onClick={onKeepUserValue}
              className="h-[36px] px-4 rounded-[7px] bg-white border border-[#D8D3C8] text-[#062C55] font-[700] text-[13px] hover:bg-[#F6F4EF] transition cursor-pointer"
            >
              Keep {item.value}
            </button>
            <button
              type="button"
              onClick={onAddClearerCopy}
              className="text-[12.5px] font-[600] text-[#0C8F72] hover:underline cursor-pointer ml-1"
            >
              Add a clearer copy
            </button>
          </div>
        </div>
      ) : null}

      {item.isEditingInline && (
        <div className="mt-4 pt-3.5 border-t border-[#F0EFEA]">
          <ItemCardInlineEditor
            item={item}
            fieldConfig={cfg}
            onCancel={onCancelInlineEdit}
            onSave={onSaveInline}
            onFixPlausibility={onFixPlausibility}
            onUseDocumentValue={onUseDocumentValue}
            onKeepUserValue={onKeepUserValue}
            onAddClearerCopy={onAddClearerCopy}
          />
        </div>
      )}
    </div>
  );
}

// ── Inline Editor Sub-component ──
function ItemCardInlineEditor({
  item,
  fieldConfig,
  onCancel,
  onSave,
  onFixPlausibility,
  onUseDocumentValue,
  onKeepUserValue,
  onAddClearerCopy,
}: {
  item: ReviewItem;
  fieldConfig?: CAFieldConfig;
  onCancel: () => void;
  onSave: (val: string, force?: boolean) => void;
  onFixPlausibility: () => void;
  onUseDocumentValue: () => void;
  onKeepUserValue: () => void;
  onAddClearerCopy: () => void;
}) {
  const type = fieldConfig?.type || "text";
  const isDurationItem = item.id === "years";
  const [localInput, setLocalInput] = useState(() => {
    if (item.inlineInputValue !== undefined) return item.inlineInputValue;
    if (type === "dollar") {
      return item.value.replace(/[^0-9]/g, "");
    }
    if (type === "date") {
      return parseDateToISO(item.value) || item.value;
    }
    return item.value;
  });
  const rawDurationInput = item.inlineInputValue ?? item.value;
  const parsedDuration = isDurationItem ? parseDurationInput(rawDurationInput, { preserveLegacyDecimal: true }) : null;
  const isLegacyDecimalInitial = Boolean(
    isDurationItem &&
      parsedDuration &&
      !parsedDuration.hasExplicitMonths &&
      (item.isLegacyDecimal ?? parsedDuration.isLegacyDecimal),
  );
  const [yearsPart, setYearsPart] = useState(() => {
    if (!isDurationItem || isLegacyDecimalInitial) return "";
    return parsedDuration ? String(parsedDuration.years) : "";
  });
  const [monthsPart, setMonthsPart] = useState(() => {
    if (!isDurationItem || isLegacyDecimalInitial) return "";
    return parsedDuration ? String(parsedDuration.months) : "";
  });
  const [durationError, setDurationError] = useState<string | null>(null);

  const label =
    fieldConfig?.label ||
    (type === "dollar"
      ? "Amount in dollars"
      : type === "date"
      ? "Select date"
      : type === "select"
      ? "Choose one"
      : "Edit value");

  const displayVal =
    type === "dollar"
      ? `$${Number(localInput.replace(/[^0-9]/g, "") || 0).toLocaleString()}`
      : type === "date" && localInput.includes("-")
      ? formatDateFromISO(localInput)
      : localInput;

  return (
    <div className="bg-[#FAF9F5] border border-[#E7E4DD] rounded-[10px] p-4 sm:p-5 space-y-3.5 animate-in fade-in duration-150">
      <div className="flex items-center justify-between">
        <label className="font-sans font-[700] text-[13.5px] text-[#062C55]">
          {label}
        </label>
        <button
          type="button"
          onClick={onCancel}
          className="text-[12.5px] font-[600] text-[#5A6B78] hover:text-[#062C55] underline cursor-pointer"
        >
          Cancel
        </button>
      </div>

      <div>
        {type === "select" && fieldConfig?.options ? (
          <select
            value={localInput}
            onChange={(e) => setLocalInput(e.target.value)}
            className="w-full sm:w-[320px] h-[44px] px-3 bg-white border-2 border-[#0EB28D] ring-2 ring-[#0EB28D]/20 rounded-[8px] text-[15px] font-[600] text-[#062C55] focus:outline-none cursor-pointer"
            autoFocus
          >
            {fieldConfig.options.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        ) : type === "date" ? (
          <input
            type="date"
            value={localInput}
            onChange={(e) => setLocalInput(e.target.value)}
            className="w-full sm:w-[240px] h-[44px] px-3.5 bg-white border-2 border-[#0EB28D] ring-2 ring-[#0EB28D]/20 rounded-[8px] text-[15px] font-[600] text-[#062C55] focus:outline-none cursor-pointer"
            autoFocus
          />
        ) : type === "dollar" ? (
          <div className="relative w-full sm:w-[240px]">
            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#5A6B78] font-bold text-[16px] pointer-events-none">
              $
            </span>
            <input
              type="text"
              value={localInput.replace(/[^0-9]/g, "")}
              onChange={(e) => setLocalInput(e.target.value.replace(/[^0-9]/g, ""))}
              placeholder={fieldConfig?.placeholder || "0"}
              className="w-full h-[44px] pl-8 pr-3.5 bg-white border-2 border-[#0EB28D] ring-2 ring-[#0EB28D]/20 rounded-[8px] text-[16px] font-[600] text-[#062C55] focus:outline-none"
              autoFocus
            />
          </div>
        ) : isDurationItem ? (
          <div>
            {isLegacyDecimalInitial && item.value && (
              <p className="font-sans text-[12.5px] text-[#5A6B78] mb-2">
                Current value: <strong className="text-[#062C55]">{item.value}</strong> (leave blank to keep, or enter years &amp; months)
              </p>
            )}
            <YearsMonthsField
              years={yearsPart}
              months={monthsPart}
              onChange={(nextY, nextM) => {
                setYearsPart(nextY);
                setMonthsPart(nextM);
                setDurationError(null);
              }}
              error={durationError}
              autoFocus
            />
          </div>
        ) : (
          <input
            type="text"
            value={localInput}
            onChange={(e) => setLocalInput(e.target.value)}
            placeholder={fieldConfig?.placeholder || ""}
            className="w-full sm:w-[280px] h-[44px] px-3.5 bg-white border-2 border-[#0EB28D] ring-2 ring-[#0EB28D]/20 rounded-[8px] text-[15px] font-[600] text-[#062C55] focus:outline-none"
            autoFocus
          />
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <button
          type="button"
          onClick={() => {
            if (isDurationItem) {
              if (isLegacyDecimalInitial && yearsPart.trim() === "" && monthsPart.trim() === "") {
                setDurationError(null);
                onSave(item.value, false);
                return;
              }
              const check = validateYearsMonthsStrings(yearsPart, monthsPart);
              if (!check.ok) {
                setDurationError(check.error);
                return;
              }
              setDurationError(null);
              onSave(`${check.yearsInt} years, ${check.monthsInt} months`, false);
              return;
            }
            onSave(localInput, false);
          }}
          className="h-[40px] px-5 rounded-[8px] bg-[#062C55] hover:bg-[#041D38] text-white font-[700] text-[14px] transition cursor-pointer"
        >
          Save
        </button>
        {item.originalDocumentValue && (
          <button
            type="button"
            onClick={() => {
              setLocalInput("Not in my documents");
              onSave("Not in my documents", true);
            }}
            className="h-[40px] px-4 rounded-[8px] bg-white border border-[#D8D3C8] text-[#062C55] font-[700] text-[14px] hover:bg-[#F6F4EF] transition cursor-pointer"
          >
            Not in my documents
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setLocalInput("Not sure");
            onSave("Not sure", true);
          }}
          className="h-[40px] px-4 rounded-[8px] bg-white border border-[#D8D3C8] text-[#062C55] font-[700] text-[14px] hover:bg-[#F6F4EF] transition cursor-pointer"
        >
          Not sure
        </button>
      </div>

      {item.showPlausibilityAlert && (
        <div className="bg-[#FAF9F5] border border-[#E7E4DD] border-l-4 border-l-[#B07A00] rounded-[10px] p-4 mt-3 animate-in fade-in duration-200">
          <p className="font-sans text-[13.5px] text-[#062C55] font-semibold mb-3">
            That&apos;s very different from what your letter says ({item.originalDocumentValue || "original"}). Is {displayVal} right?
          </p>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => onSave(localInput, true)}
              className="h-[36px] px-4 rounded-[7px] bg-[#062C55] hover:bg-[#041D38] text-white font-[700] text-[13px] transition cursor-pointer"
            >
              Yes, use {displayVal}
            </button>
            <button
              type="button"
              onClick={() => {
                onFixPlausibility();
                setLocalInput("");
              }}
              className="h-[36px] px-4 rounded-[7px] bg-white border border-[#D8D3C8] text-[#062C55] font-[700] text-[13px] hover:bg-[#F6F4EF] transition cursor-pointer"
            >
              Let me fix it
            </button>
          </div>
        </div>
      )}

      {item.isReReading && (
        <div className="flex items-center gap-2.5 p-3.5 bg-[#FAF9F5] border border-[#E7E4DD] rounded-[8px] mt-3 animate-in fade-in duration-150">
          <svg
            className="animate-spin h-4 w-4 text-[#0EB28D]"
            viewBox="0 0 24 24"
            fill="none"
          >
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="4"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8v8H4z"
            />
          </svg>
          <span className="font-sans text-[13.5px] font-[600] text-[#062C55]">
            Looking again at your document…
          </span>
        </div>
      )}


    
          </div>
  );
}
