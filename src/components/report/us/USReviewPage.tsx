"use client";
"use no memo";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  getReportInputs,
  saveReportInputs,
  ReportInputs,
  pickExtractedFact,
  pickContractSeveranceFact,
  isUsableContractSeveranceValue,
  buildReportStepUrl,
  readConfirmedAnswers,
  writeConfirmedAnswers,
} from "@/lib/report-storage";
import { resolveDocumentOfferFromFacts, formatUSConfirmationMoney, summarizePayments } from "@/lib/payments";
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
  extractDocNonCompete,
  extractDocYearsOfService,
  findUnresolvedMismatches,
  applySingleMismatchChoice,
  parseOfferNumber,
  toPlainReportErrorMessage,
} from "@/lib/confirmation-mismatch";

interface USReviewPageProps {
  caseId?: string | null;
  cs?: { id?: string; [key: string]: unknown } | null;
  onContinue?: (targetStep?: string) => void;
}

// Round 7 follow-up: a row the server holds as "waiting" (the second look found a different value in the
// document) shows the "We looked again" card, also after a reload.
function secondLookFrom(mr: any): Partial<USReviewItem> {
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

interface USReviewItem {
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
  citation?: string;
  warningNote?: string;
  hasOnlyChange?: boolean;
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
  /** Round 7 #11: the server does not ask this (the 40+ questions for someone under 40). */
  hiddenByServer?: boolean;
  section: "you" | "offer" | "layoff";
  isOptional?: boolean;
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

export interface USFieldConfig {
  type: "select" | "date" | "dollar" | "number" | "text";
  label: string;
  options?: string[];
  placeholder?: string;
  formatSave?: (val: string) => string;
}

export const US_KEY_MAP: Record<string, string> = {
  state: "state",
  employee_name: "employee_name",
  employer_name: "employer_name",
  age: "age",
  years: "years",
  salary: "pay",
  offerMoney: "offer_amount",
  pay_rate: "pay_rate",
  document_place: "document_place",
  contractStartDate: "contract_start",
  contractJobTitle: "job_title_contract",
  signRelease: "release_required",
  daysToDecide: "days_to_decide",
  revocationPeriod: "take_back",
  seeAttorney: "attorney_line",
  agesTitlesList: "age_list",
  nonCompete: "non_compete",
  lastDayAgreement: "last_day",
  advanceNotice: "advance_notice",
  contractSeveranceFormula: "severance_formula",
  contract_severance_formula: "severance_formula",
  severance_formula: "severance_formula",
};

export const US_FIELD_CONFIGS: Record<string, USFieldConfig> = {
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
    placeholder: "e.g. $32.00 per hour or $128,000 / year",
  },
  document_place: {
    type: "text",
    label: "Place in documents",
    placeholder: "e.g. New York, NY",
  },
  contractStartDate: {
    type: "date",
    label: "Contract start date",
    placeholder: "Aug 11, 2025",
  },
  contractJobTitle: {
    type: "text",
    label: "Contract job title",
    placeholder: "e.g. Temporary Data Operations Analyst",
  },
  state: {
    type: "select",
    label: "Choose state",
    options: [
      "California",
      "New York",
      "Texas",
      "Washington",
      "Illinois",
      "Florida",
      "Massachusetts",
      "Pennsylvania",
      "Ohio",
      "Georgia",
      "North Carolina",
      "Michigan",
      "New Jersey",
      "Virginia",
      "Colorado",
      "Arizona",
      "Oregon",
      "Minnesota",
      "Wisconsin",
      "Maryland",
      "Missouri",
      "Indiana",
      "Tennessee",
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
    placeholder: "e.g. 9",
    formatSave: (v) => {
      const parsed = parseDurationInput(v, { preserveLegacyDecimal: true });
      if (!parsed) return v;
      return parsed.hasExplicitMonths ? parsed.text : formatLegacyDecimalDuration(parsed.decimalYears, "long");
    },
  },
  salary: {
    type: "dollar",
    label: "Pay per year",
    placeholder: "128000",
    formatSave: (v) => {
      const num = Number(v.replace(/[^0-9]/g, ""));
      return num ? `${num.toLocaleString()}` : v;
    },
  },
  offerMoney: {
    type: "dollar",
    label: "Amount in dollars",
    placeholder: "22154",
    formatSave: (v) => {
      const cleaned = v.replace(/[^0-9.]/g, "");
      const num = Number(cleaned);
      return cleaned && Number.isFinite(num) ? formatUSConfirmationMoney(num).replace(/^\$/, "") : v;
    },
  },
  signRelease: {
    type: "select",
    label: "Choose one",
    options: ["Yes", "No", "Unclear"],
  },
  daysToDecide: {
    type: "number",
    label: "Days to decide",
    placeholder: "e.g. 21",
    formatSave: (v) => {
      const num = v.replace(/[^0-9]/g, "");
      return num ? `${num} days` : v;
    },
  },
  revocationPeriod: {
    type: "select",
    label: "Choose one",
    options: ["Not mentioned", "7 days", "None"],
  },
  seeAttorney: {
    type: "select",
    label: "Choose one",
    options: ["Yes", "No", "Not mentioned"],
  },
  agesTitlesList: {
    type: "select",
    label: "Choose one",
    options: ["Not found", "Provided", "Not applicable"],
  },
  nonCompete: {
    type: "select",
    label: "Choose one",
    options: ["No", "Yes", "Not mentioned"],
  },
  lastDayAgreement: {
    type: "date",
    label: "Select date",
    placeholder: "Oct 31, 2026",
  },
  advanceNotice: {
    type: "text",
    label: "Advance notice you got",
    placeholder: "e.g. 12 days or None, or the same day",
  },
  contractSeveranceFormula: {
    type: "text",
    label: "Severance your contract promises",
    placeholder: "e.g. 2 weeks per full year, min 8, max 26",
  },
};

export default function USReviewPage({
  caseId,
  cs,
  onContinue,
}: USReviewPageProps) {
  const { showErrorModal } = useErrorModal();
  const router = useRouter();
  const [isDone, setIsDone] = useState(false);
  const [data] = useState<ReportInputs>(() => getReportInputs());
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [buildError, setBuildError] = useState("");
  const [isBuilding, setIsBuilding] = useState(false);
  const buildSubmitLock = useRef(false);
  const navigateToClearerCopyUpload = () => {
    router.push(buildReportStepUrl({ step: "upload", caseId: caseId || cs?.id, country: "US" }));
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

  // Round 2 Fix 3: Age & annual pay inline mismatch resolution state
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
  const serviceResolvedLocallyRef = useRef<boolean>(false);
  const noticeResolvedLocallyRef = useRef<boolean>(false);
  const nonCompeteResolvedLocallyRef = useRef<boolean>(false);
  const reviewRootRef = useRef<HTMLDivElement>(null);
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
      s === "not in your agreement" ||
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
        value: formatUSConfirmationMoney(summary.ifSigned),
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
  const [conflictBlockNotice, setConflictBlockNotice] = useState<string>("");

  // Change 19 / Issue 1: Years of service conflict (hire/contract start vs answered years)
  const [hasServiceConflict, setHasServiceConflict] = useState<boolean>(false);
  const [docServiceDisplay, setDocServiceDisplay] = useState<string>("");
  const [docYearsValue, setDocYearsValue] = useState<string>("");
  const [docServiceQuote, setDocServiceQuote] = useState<string>("");
  const [docServiceWhere, setDocServiceWhere] = useState<string>("");
  const [docServiceSourceLabel, setDocServiceSourceLabel] = useState<string>("Your contract");
  const [intakeServiceDisplay, setIntakeServiceDisplay] = useState<string>("");
  const [serviceConflictChoice, setServiceConflictChoice] = useState<"contract" | "told" | "custom" | null>(null);
  const [serviceConflictBusy, setServiceConflictBusy] = useState(false);
  const [serviceConflictError, setServiceConflictError] = useState("");
  const [showServiceConflictCustom, setShowServiceConflictCustom] = useState(false);
  const [serviceConflictCustomYears, setServiceConflictCustomYears] = useState("");
  const [serviceConflictCustomMonths, setServiceConflictCustomMonths] = useState("");
  const [serviceConflictCustomError, setServiceConflictCustomError] = useState<string | null>(null);

  // Issue 2: Non-compete conflict (combined offer letter / agreement evidence vs answered nc)
  const [hasNonCompeteConflict, setHasNonCompeteConflict] = useState<boolean>(false);
  const [docNonCompeteVal, setDocNonCompeteVal] = useState<"yes" | "no">("yes");
  const [docNonCompeteDisplay, setDocNonCompeteDisplay] = useState<string>("Yes");
  const [docNonCompeteQuote, setDocNonCompeteQuote] = useState<string>("");
  const [docNonCompeteWhere, setDocNonCompeteWhere] = useState<string>("");
  const [docNonCompeteSourceLabel, setDocNonCompeteSourceLabel] = useState<string>("Your offer letter / contract");
  const [intakeNonCompeteDisplay, setIntakeNonCompeteDisplay] = useState<string>("No");
  const [nonCompeteConflictChoice, setNonCompeteConflictChoice] = useState<"document" | "told" | null>(null);
  const [nonCompeteConflictBusy, setNonCompeteConflictBusy] = useState(false);
  const [nonCompeteConflictError, setNonCompeteConflictError] = useState("");


  // Resolved intake answers (from server case answers or client storage)
  const answers = (cs?.answers as Record<string, any>) || {};
  const intakeOfferNum = parseOfferNumber(answers.offer) ?? parseOfferNumber(data.offer);

  // ══════════════════════════════════════════════════════════
  // Section 1: Conflict resolution ("Check these first")
  // ══════════════════════════════════════════════════════════
  // Offer conflict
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
  const [intakeOfferDisplay, setIntakeOfferDisplay] = useState<string>(intakeOfferNum ? formatUSConfirmationMoney(intakeOfferNum) : "");
  const [offerConflictChoice, setOfferConflictChoice] = useState<"agreement" | "told" | "custom" | null>(null);
  const [offerConflictBusy, setOfferConflictBusy] = useState(false);
  const [offerConflictError, setOfferConflictError] = useState("");
  const [showOfferConflictCustom, setShowOfferConflictCustom] = useState(false);
  const [offerConflictCustomVal, setOfferConflictCustomVal] = useState("");

  // Notice conflict
  const [hasNoticeConflict, setHasNoticeConflict] = useState<boolean>(false);
  const [docNoticeVal, setDocNoticeVal] = useState<string>("");
  const [docNoticeQuote, setDocNoticeQuote] = useState<string>("");
  const [docNoticeWhere, setDocNoticeWhere] = useState<string>("");
  const [intakeNoticeVal, setIntakeNoticeVal] = useState<string>("");
  const [noticeConflictChoice, setNoticeConflictChoice] = useState<"agreement" | "told" | "custom" | null>(null);
  const [noticeConflictBusy, setNoticeConflictBusy] = useState(false);
  const [noticeConflictError, setNoticeConflictError] = useState("");
  const [showNoticeConflictCustom, setShowNoticeConflictCustom] = useState(false);
  const [noticeConflictCustomVal, setNoticeConflictCustomVal] = useState("");

  // ══════════════════════════════════════════════════════════
  // Section 2: Missing numbers ("We need one more answer")
  // ══════════════════════════════════════════════════════════
  const [lastDayWork, setLastDayWork] = useState<string>("");
  const [lastDayWorkSaved, setLastDayWorkSaved] = useState<boolean>(false);

  // Modal for "See the words" citation preview
  const [activeCitation, setActiveCitation] = useState<{ title: string; text: string } | null>(null);

  // Overall declaration checkbox
  const [declaredCorrect, setDeclaredCorrect] = useState(false);

  // ══════════════════════════════════════════════════════════
  // Review Items (13 items total matching US spec)
  // ══════════════════════════════════════════════════════════
  const [items, setItems] = useState<USReviewItem[]>([
    // Section 3: About you (6 items)
    {
      id: "state",
      section: "you",
      label: "State",
      // Round 7 #8: the case's state comes first; this browser's stored answers only when there is no case; no California guess.
      value: (cs?.jurisdiction as any)?.name || answers.state || (cs ? "" : data.state) || "",
      originalDocumentValue: (cs?.jurisdiction as any)?.name || answers.state || (cs ? "" : data.state) || "",
      source: "From your answers",
      confirmed: false,
    },
    {
      id: "employee_name",
      section: "you",
      label: "Your name",
      value: answers.employee_name || answers.name || answers.full_name || data.employee_name || "",
      originalDocumentValue: "",
      source: "Your agreement",
      citation: "",
      confirmed: false,
    },
    {
      id: "employer_name",
      section: "you",
      label: "Employer",
      value: answers.employer_name || answers.employer || answers.company || data.employer_name || "",
      originalDocumentValue: "",
      source: "Your agreement",
      citation: "",
      confirmed: false,
    },
    {
      id: "age",
      section: "you",
      label: "Age",
      value: answers.age !== undefined && answers.age !== null ? String(answers.age) : (data.age ? String(data.age) : ""),
      originalDocumentValue: answers.age !== undefined && answers.age !== null ? String(answers.age) : (data.age ? String(data.age) : ""),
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
      originalDocumentValue: answers.years !== undefined && answers.years !== null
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
      originalDocumentValue: answers.salary ? `$${Number(answers.salary).toLocaleString()}` : (data.salary ? `$${Number(data.salary).toLocaleString()}` : ""),
      source: "From your answers",
      confirmed: false,
    },

    // Section 4: Your agreement (from your documents) - 12 items
    {
      id: "offerMoney",
      section: "offer",
      label: "Money offered",
      value: intakeOfferNum ? formatUSConfirmationMoney(intakeOfferNum) : "",
      originalDocumentValue: "",
      source: "Your agreement",
      citation: "",
      confirmed: false,
    },
    {
      id: "pay_rate",
      section: "offer",
      label: "Pay rate",
      value: "",
      originalDocumentValue: "",
      source: "Your agreement",
      citation: "",
      confirmed: false,
    },
    {
      id: "document_place",
      section: "offer",
      label: "Place in documents",
      value: "",
      originalDocumentValue: "",
      source: "Your agreement",
      citation: "",
      confirmed: false,
    },
    {
      id: "contractStartDate",
      section: "offer",
      label: "Contract start date",
      value: "",
      originalDocumentValue: "",
      source: "Your contract",
      citation: "",
      confirmed: false,
    },
    {
      id: "contractJobTitle",
      section: "offer",
      label: "Contract job title",
      value: "",
      originalDocumentValue: "",
      source: "Your contract",
      citation: "",
      confirmed: false,
    },
    {
      id: "signRelease",
      section: "offer",
      label: "You must sign a release",
      value: "",
      originalDocumentValue: "",
      source: "Your agreement",
      citation: "",
      confirmed: false,
    },
    {
      id: "daysToDecide",
      section: "offer",
      label: "Days to decide",
      value: "",
      originalDocumentValue: "",
      source: "Your agreement",
      citation: "",
      confirmed: false,
    },
    {
      id: "revocationPeriod",
      section: "offer",
      label: "7 days to change your mind after signing",
      value: "",
      originalDocumentValue: "",
      source: "Your agreement",
      citation: "",
      confirmed: false,
    },
    {
      id: "seeAttorney",
      section: "offer",
      label: "Tells you to see an attorney",
      value: "",
      originalDocumentValue: "",
      source: "Your agreement",
      citation: "",
      confirmed: false,
    },
    {
      id: "agesTitlesList",
      section: "offer",
      label: "List of ages and job titles",
      value: "",
      originalDocumentValue: "",
      source: "The list attached to your agreement",
      citation: "",
      confirmed: false,
    },
    {
      id: "nonCompete",
      section: "offer",
      label: "Non-compete",
      value: "",
      originalDocumentValue: "",
      source: "Your agreement",
      citation: "",
      confirmed: false,
    },
    {
      id: "lastDayAgreement",
      section: "offer",
      label: "Last day of work",
      value: "Not in your agreement",
      originalDocumentValue: "Not in your agreement",
      source: "Your agreement",
      warningNote: "Your agreement doesn't say. Answer the question at the top.",
      hasOnlyChange: true,
      confirmed: false,
    },

    // Section 5: The layoff (from your documents) - 1 item
    {
      id: "advanceNotice",
      section: "layoff",
      label: "Advance notice you got",
      value: "",
      originalDocumentValue: "",
      source: "Your agreement",
      citation: "",
      confirmed: false,
    },
  ]);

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
      const offerNumFromFact = fOffer?.value ? Number(String(fOffer.value).replace(/[^0-9.]/g, '')) : NaN;
      const validFactOfferNum =
        typeof confOffer?.document?.value === 'number'
          ? confOffer.document.value
          : docOfferResolved.amount ?? (Number.isFinite(offerNumFromFact) && offerNumFromFact > 0 ? offerNumFromFact : null);
      setDocOfferNumeric(typeof validFactOfferNum === 'number' && Number.isFinite(validFactOfferNum) ? validFactOfferNum : null);
      setDocOfferBreakdown(validOfferBreakdown);
      const serverIntakeOfferNum = parseOfferNumber(res?.answers?.offer) ?? intakeOfferNum;
      const offerRowStatus = checkRows.offer_amount?.status;
      const offerAlreadyResolved =
        offerResolvedLocallyRef.current ||
        offerRowStatus === 'confirmed' ||
        offerRowStatus === 'corrected' ||
        offerRowStatus === 'not_sure' ||
        Boolean(corrections.offer_amount);

      let docOffVal = "";
      if (confOffer) {
        docOffVal = validFactOfferNum !== null ? formatUSConfirmationMoney(validFactOfferNum) : (confOffer.document?.display || String(fOffer?.value || ""));
        setDocOfferQuote(confOffer.document?.quote || docOfferResolved.quote || fOffer?.quote || "");
        setDocOfferWhere(confOffer.document?.where || docOfferResolved.where || fOffer?.where || "");
      } else if (validFactOfferNum !== null) {
        docOffVal = formatUSConfirmationMoney(validFactOfferNum);
        setDocOfferQuote(docOfferResolved.quote || fOffer?.quote || "");
        setDocOfferWhere(docOfferResolved.where || fOffer?.where || "");
      } else if (fOffer?.value) {
        docOffVal = String(fOffer.value);
        setDocOfferQuote(fOffer.quote || "");
        setDocOfferWhere(fOffer.where || "");
      }
      setDocOfferDisplay(docOffVal);
      const intakeOffVal = confOffer?.answers?.display || (serverIntakeOfferNum !== null ? formatUSConfirmationMoney(serverIntakeOfferNum) : "");
      if (intakeOffVal) {
        setIntakeOfferDisplay(intakeOffVal);
      }

      const matchesDocGuaranteed = Boolean(
        validOfferBreakdown &&
          validOfferBreakdown.paidEitherWay > 0 &&
          serverIntakeOfferNum !== null &&
          Math.abs(validOfferBreakdown.paidEitherWay - serverIntakeOfferNum) < 1
      );
      const offerConflictDetected =
        !offerAlreadyResolved &&
        (Boolean(confOffer) ||
          (serverIntakeOfferNum !== null &&
            validFactOfferNum !== null &&
            Math.abs(validFactOfferNum - serverIntakeOfferNum) > 100 &&
            !matchesDocGuaranteed));
      setHasOfferConflict(offerConflictDetected);

      // Sync extracted document facts into storage
      const fSignBy = pickExtractedFact(facts, 'sign_by');
      const fDays = pickExtractedFact(facts, 'days_to_decide');
      const fRelease = pickExtractedFact(facts, 'release_required');
      const fName = pickExtractedFact(facts, 'employee_name');
      const fEmployer = pickExtractedFact(facts, 'employer_name');
      const dOfferNum = validFactOfferNum;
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

      // 2. Process Notice Conflict
      const confNotice = conflicts.find((c: any) => c.key === 'advance_notice');
      const fNotice = pickExtractedFact(facts, 'advance_notice');
      const intakeNotice = answers.advanceNotice || data.userAnswers?.advanceNotice || (data.flagged ? "None, or the same day" : "");
      const noticeAlreadyResolved =
        noticeResolvedLocallyRef.current ||
        checkRows.advance_notice?.status === 'confirmed' ||
        checkRows.advance_notice?.status === 'corrected' ||
        checkRows.advance_notice?.status === 'not_sure' ||
        Boolean(corrections.advance_notice);

      if (!noticeAlreadyResolved && confNotice) {
        setHasNoticeConflict(true);
        setDocNoticeVal(confNotice.document.display || String(fNotice?.value || ""));
        setDocNoticeQuote(confNotice.document.quote || fNotice?.quote || "");
        setDocNoticeWhere(confNotice.document.where || fNotice?.where || "");
        setIntakeNoticeVal(confNotice.answers.display || intakeNotice || "None, or the same day");
      } else if (!noticeAlreadyResolved && fNotice?.value && intakeNotice && String(fNotice.value).toLowerCase() !== intakeNotice.toLowerCase()) {
        const dVal = String(fNotice.value).includes('day') ? String(fNotice.value) : `${fNotice.value} days`;
        setHasNoticeConflict(true);
        setDocNoticeVal(dVal);
        setDocNoticeQuote(fNotice.quote || "");
        setDocNoticeWhere(fNotice.where || "");
        setIntakeNoticeVal(intakeNotice);
      } else {
        setHasNoticeConflict(false);
        if (fNotice?.value) {
          const dVal = String(fNotice.value).includes('day') ? String(fNotice.value) : `${fNotice.value} days`;
          setDocNoticeVal(dVal);
        }
      }

      // 3. Process Service Conflict (hire / contract start vs answered years)
      const activeAnsYears = res?.answers || answers;
      const confService = conflicts.find((c: any) => c.key === 'years' || c.key === 'contract_start');
      const localServiceConflict = !confService
        ? extractDocYearsOfService({ facts, checkRows, answers: activeAnsYears, isUS: true })
        : null;
      const serviceAlreadyResolved =
        serviceResolvedLocallyRef.current ||
        Boolean(checkRows.years?.status) ||
        Boolean(corrections.years);
      const serviceConflictDetected = Boolean((confService || localServiceConflict) && !serviceAlreadyResolved);
      if (serviceConflictDetected) {
        if (confService) {
          const docRawVal = confService.document?.value != null ? String(confService.document.value) : "";
          const docDisp = confService.document?.display || (docRawVal ? formatDurationValue(docRawVal, undefined, undefined, "long") : "");
          setHasServiceConflict(true);
          setDocYearsValue(docRawVal);
          setDocServiceDisplay(docDisp);
          setDocServiceQuote(confService.document?.quote || "");
          setDocServiceWhere(confService.document?.where || "");
          setDocServiceSourceLabel(confService.document?.label || "Your contract says");
          setIntakeServiceDisplay(confService.answers?.display || (activeAnsYears?.years != null ? formatDurationForMeta(activeAnsYears.years, activeAnsYears, "long") : ""));
          if (confService.resolved) {
            setServiceConflictChoice(
              confService.resolved.choice === 'answers' ? 'told' : confService.resolved.choice === 'custom' ? 'custom' : 'contract'
            );
          }
        } else if (localServiceConflict) {
          setHasServiceConflict(true);
          setDocYearsValue(String(localServiceConflict.docYears));
          setDocServiceDisplay(localServiceConflict.docDisplay);
          setDocServiceQuote(localServiceConflict.quote || "");
          setDocServiceWhere(localServiceConflict.where || "");
          setDocServiceSourceLabel(
            localServiceConflict.source === "contract" ? "Your contract says" : "Your agreement says"
          );
          setIntakeServiceDisplay(localServiceConflict.userDisplay);
        }
      } else {
        setHasServiceConflict(false);
      }

      // 3b. Process Non-Compete Conflict (combined contract / offer letter + separation agreement evidence)
      const confNonCompete = conflicts.find((c: { key?: string }) => c.key === 'non_compete');
      const docNcResolved = extractDocNonCompete(facts, true);
      const nonCompeteAlreadyResolved =
        nonCompeteResolvedLocallyRef.current ||
        checkRows.non_compete?.status === 'confirmed' ||
        checkRows.non_compete?.status === 'corrected' ||
        checkRows.non_compete?.status === 'not_sure' ||
        Boolean(corrections.non_compete);
      const userNcRaw = String(activeAnsYears?.nc || data?.userAnswers?.nc || "").trim().toLowerCase();
      const localNonCompeteConflict = Boolean(
        !confNonCompete &&
          docNcResolved &&
          ((docNcResolved.value === "yes" && userNcRaw === "no") ||
            (docNcResolved.value === "no" && userNcRaw === "yes"))
      );
      const nonCompeteConflictDetected = Boolean(
        !nonCompeteAlreadyResolved && (confNonCompete || localNonCompeteConflict)
      );
      if (nonCompeteConflictDetected) {
        const docVal = confNonCompete?.document?.value === "no" ? "no" : (docNcResolved?.value || "yes");
        const docDisp =
          docVal === "yes"
            ? (docNcResolved?.display && docNcResolved.display !== "Yes" ? docNcResolved.display : "Yes")
            : "No";
        const srcTag = confNonCompete?.document?.label
          ? confNonCompete.document.label
          : docNcResolved?.source === "contract"
            ? "Your offer letter / contract says"
            : docNcResolved?.source === "letter"
              ? "Your letter says"
              : "Your agreement says";
        setHasNonCompeteConflict(true);
        setDocNonCompeteVal(docVal);
        setDocNonCompeteDisplay(docDisp);
        setDocNonCompeteQuote(confNonCompete?.document?.quote || docNcResolved?.quote || "");
        setDocNonCompeteWhere(confNonCompete?.document?.where || docNcResolved?.where || "");
        setDocNonCompeteSourceLabel(srcTag);
        setIntakeNonCompeteDisplay(
          confNonCompete?.answers?.display || (userNcRaw === "yes" ? "Yes" : "No")
        );
      } else {
        setHasNonCompeteConflict(false);
      }

      if (res.reviewModel?.locationMismatch?.detected) {
        setLocationMismatch(res.reviewModel.locationMismatch);
      }
      // 2. Process Last Day of Work (check if present in agreement)
      const fLastDay = facts.find((f: any) => f.key === 'last_day');
      if (fLastDay?.value) {
        setLastDayWork(String(fLastDay.value));
        setLastDayWorkSaved(true);
      }

      // 3. Update items from extracted facts and review rows
      const activeAnswers = res?.answers || answers;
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
      const docAge = extractDocAge(facts, true, lastDayForDob);
      const docPay = extractDocAnnualPay(facts, true);
      const mmRows = buildMismatchRows({
        answers: activeAnswers,
        data,
        facts,
        checkRows,
        conflicts,
        isUS: true,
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
          const keyMap = US_KEY_MAP;
          const factKey = keyMap[item.id] || item.id;
          const modelRow = allModelRows.find((r: any) => r.key === factKey);

          const fact = pickExtractedFact(facts, factKey);
          const correction = corrections[factKey];
          const checkRow = checkRows[factKey];

          let origVal = item.originalDocumentValue || "";
          let cit = item.citation || "";
          let src = item.source;
          let val = item.value;
          let warningNote = item.warningNote;
          let confirmed = item.confirmed;
          let userChanged = item.userChanged;
          let userChangeAck = item.userChangeAck;

          if (fact && fact.value !== null && fact.value !== undefined && fact.value !== "") {
            let formatted = String(fact.value);
            if (factKey === 'offer_amount') {
              const n =
                docOfferResolved.amount !== null && docOfferResolved.summary.hasOfferPayments
                  ? docOfferResolved.amount
                  : Number(formatted.replace(/[^0-9.]/g, ''));
              formatted = Number.isFinite(n) && n > 0 ? formatUSConfirmationMoney(n) : formatted;
              const pay = Number(answers.salary || data.salary || 0);
              if (pay > 0 && n > 0) {
                const wks = Math.round(n / (pay / 52));
                if (wks > 0) formatted += ` (about ${wks} weeks)`;
              }
            } else if (factKey === 'days_to_decide') {
              formatted = formatted.includes('day') ? formatted : `${formatted} days`;
            } else if (factKey === 'advance_notice') {
              formatted = formatted.includes('day') ? formatted : `${formatted} days`;
            } else if (factKey === 'release_required') {
              formatted = /yes|true|full/i.test(formatted) ? "Yes" : /no/i.test(formatted) ? "No" : formatted;
            } else if (factKey === 'take_back') {
              formatted = formatted === '7_days' || formatted === '7' ? "7 days" : /not/i.test(formatted) ? "Not mentioned" : formatted;
            } else if (factKey === 'attorney_line') {
              formatted = /yes|advis/i.test(formatted) ? "Yes" : /no/i.test(formatted) ? "No" : formatted;
            } else if (factKey === 'age_list') {
              formatted = /provided|given|yes/i.test(formatted) ? "Provided" : /miss|no/i.test(formatted) ? "Missing" : formatted;
            } else if (factKey === 'non_compete') {
              if (docNcResolved) {
                formatted = docNcResolved.display;
              } else {
                const extractedNc = extractDocNonCompete([fact], true);
                formatted = extractedNc ? extractedNc.display : formatted;
              }
            }
            // Round 6 #6: ISO dates from the documents read in full ("December 21, 2026").
            if (/^\d{4}-\d{2}-\d{2}$/.test(formatted.trim())) formatted = formatDateFromISO(formatted.trim());

            origVal = formatted;
            val = formatted;
            if (factKey === 'last_day') item.hasOnlyChange = false;
            if (factKey === 'non_compete' && docNcResolved) {
              if (docNcResolved.quote) {
                cit = docNcResolved.where ? `"${docNcResolved.quote}" · ${docNcResolved.where}` : `"${docNcResolved.quote}"`;
              }
              const ncDocName =
                docNcResolved.source === 'contract'
                  ? 'Your contract'
                  : docNcResolved.source === 'letter'
                    ? 'Your letter'
                    : 'Your agreement';
              src = docNcResolved.where ? `${ncDocName}, ${docNcResolved.where}` : ncDocName;
            } else {
              if (fact.quote) {
                cit = fact.where ? `"${fact.quote}" · ${fact.where}` : `"${fact.quote}"`;
              }
              if (fact.where) {
                src = `Your agreement, ${fact.where}`;
              }
            }
            if (item.id === 'lastDayAgreement') {
              warningNote = undefined;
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
                  val = Number.isFinite(n) && n >= 0 ? formatUSConfirmationMoney(n) : String(checkRow.value);
                } else if (item.id === 'nonCompete') {
                  const s = String(checkRow.value).trim().toLowerCase();
                  val = s === 'yes' ? 'Yes' : s === 'no' ? 'No' : String(checkRow.value);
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
              } else if (item.id === 'salary') {
                const n = Number(String(rawCorrected).replace(/[^0-9.]/g, ''));
                val = Number.isFinite(n) && n > 0 ? `$${Math.round(n).toLocaleString()}` : String(rawCorrected);
              } else if (item.id === 'offerMoney') {
                const n = Number(String(rawCorrected).replace(/[^0-9.]/g, ''));
                val = Number.isFinite(n) && n >= 0 ? formatUSConfirmationMoney(n) : String(rawCorrected);
              } else if (item.id === 'nonCompete') {
                const s = String(rawCorrected).trim().toLowerCase();
                val = s === 'yes' ? 'Yes' : s === 'no' ? 'No' : String(rawCorrected);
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
          } else {
            if (item.id === 'age') {
              if (activeAnswers?.age !== undefined && activeAnswers?.age !== null && activeAnswers?.age !== '') {
                val = String(activeAnswers.age);
              }
              if (docAge) origVal = String(docAge.value);
            } else if (item.id === 'years') {
              if (activeAnswers?.years !== undefined && activeAnswers?.years !== null && activeAnswers?.years !== '') {
                val = formatDurationForMeta(activeAnswers.years, activeAnswers, "long") || val;
                yearsLegacy = isLegacyDecimalDurationMeta(activeAnswers);
              }
            } else if (item.id === 'salary') {
              if (activeAnswers?.salary !== undefined && activeAnswers?.salary !== null && activeAnswers?.salary !== '') {
                const n = Number(String(activeAnswers.salary).replace(/[^0-9.]/g, ''));
                if (Number.isFinite(n) && n > 0) val = `$${Math.round(n).toLocaleString()}`;
              }
              if (docPay) origVal = `$${Math.round(docPay.value).toLocaleString()}`;
            }
          }

          // Round 7 #3: every answered row the server counts (confirmed, not sure, not in documents) shows ticked.
          if (modelRow?.counted && modelRow.status !== 'corrected') confirmed = true;

          if (item.id === 'offerMoney' && offerConflictDetected) {
            if (intakeOffVal) val = intakeOffVal;
            else if (docOffVal) val = docOffVal;
            if (docOffVal) origVal = docOffVal;
            confirmed = false;
            userChanged = false;
          }
          if (item.id === 'years' && serviceConflictDetected) {
            confirmed = false;
          }
          if (item.id === 'nonCompete' && nonCompeteConflictDetected) {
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
            // Round 7 #11: the 7-day take-back and the list of ages show only when the server shows them.
            ...(allModelRows.length && (item.id === 'revocationPeriod' || item.id === 'agesTitlesList') ? { hiddenByServer: !modelRow } : {}),
            source: src,
            citation: cit,
            warningNote,
            confirmed,
            userChanged,
            userChangeAck,
            ...(modelRow ? secondLookFrom(modelRow) : {}),
          };
        });

        const baseWithoutDynamic = mapped.filter(
          (i) => !/^payment_items_\d+$/.test(i.id) && i.id !== "contractSeveranceFormula",
        );

        const formulaFact = pickContractSeveranceFact(facts);
        const formulaModelRow = allModelRows.find(
          (r: any) => r.key === "severance_formula" || r.key === "contract_severance_formula",
        );
        const formulaDocRaw =
          (formulaFact?.value != null ? String(formulaFact.value).trim() : "") ||
          (formulaModelRow?.docValue != null && isUsableContractSeveranceValue(formulaModelRow.docValue)
            ? String(formulaModelRow.docValue).trim()
            : "");
        const formulaCheckRow = checkRows.severance_formula || checkRows.contract_severance_formula;
        const formulaCorrection = corrections.severance_formula || corrections.contract_severance_formula;

        let nextItems: USReviewItem[] = baseWithoutDynamic;
        if (formulaDocRaw) {
          let formulaVal = formulaDocRaw;
          let formulaConfirmed = false;
          let formulaUserChanged = false;
          let formulaUserChangeAck = false;

          if (formulaCheckRow) {
            if (formulaCheckRow.status === "confirmed") {
              formulaConfirmed = true;
              if (formulaCheckRow.value != null && isUsableContractSeveranceValue(formulaCheckRow.value)) {
                formulaVal = String(formulaCheckRow.value).trim();
              }
            } else if (formulaCheckRow.status === "corrected") {
              formulaUserChanged = true;
              const rawCorr = formulaCheckRow.user_value ?? formulaCheckRow.value;
              if (rawCorr != null && String(rawCorr).trim() !== "") {
                formulaVal = String(rawCorr).trim();
              }
              formulaUserChangeAck = !!formulaCheckRow.change_ack;
            }
          } else if (formulaCorrection) {
            formulaUserChanged = true;
            if (formulaCorrection.user_value != null && String(formulaCorrection.user_value).trim() !== "") {
              formulaVal = String(formulaCorrection.user_value).trim();
            }
            formulaUserChangeAck = !!formulaCorrection.change_ack;
            if (formulaCorrection.status === "confirmed") formulaConfirmed = true;
          }

          const formulaItem: USReviewItem = {
            id: "contractSeveranceFormula",
            section: "offer",
            label: "Severance your contract promises",
            value: formulaVal,
            originalDocumentValue: formulaDocRaw,
            source: formulaFact?.where
              ? `Your contract, ${formulaFact.where}`
              : (formulaModelRow?.sourceLine || "Your contract"),
            citation: formulaFact?.quote
              ? (formulaFact.where ? `"${formulaFact.quote}" · ${formulaFact.where}` : `"${formulaFact.quote}"`)
              : (formulaModelRow?.quote ? `"${formulaModelRow.quote}"` : ""),
            isOptional: allModelRows.length ? !(formulaModelRow && formulaModelRow.required) : false,
            confirmed: formulaConfirmed || Boolean(formulaModelRow?.counted && formulaModelRow.status !== 'corrected'),
            userChanged: formulaUserChanged,
            userChangeAck: formulaUserChangeAck,
          };

          const jobTitleIdx = nextItems.findIndex((i) => i.id === "contractJobTitle");
          if (jobTitleIdx !== -1) {
            nextItems = [
              ...nextItems.slice(0, jobTitleIdx + 1),
              formulaItem,
              ...nextItems.slice(jobTitleIdx + 1),
            ];
          } else {
            nextItems = [...nextItems, formulaItem];
          }
        }

        // Round 7 #3: tick again the answers this device saved as confirmed, when the value is unchanged.
        // Open red boxes stay as they are.
        const blockedIds = new Set<string>([
          ...(offerConflictDetected ? ['offerMoney'] : []),
          ...(serviceConflictDetected ? ['years'] : []),
          ...(nonCompeteConflictDetected ? ['nonCompete'] : []),
          ...(conflicts.some((c: any) => c.key === 'advance_notice') ? ['advanceNotice'] : []),
          ...(mmRows.age && !resolvedMismatchKeysRef.current.has('age') && findMismatches({ age: mmRows.age }).length > 0 ? ['age'] : []),
          ...(mmRows.annual_pay && !resolvedMismatchKeysRef.current.has('annual_pay') && findMismatches({ annual_pay: mmRows.annual_pay }).length > 0 ? ['salary'] : []),
        ]);
        const savedConfirmed = readConfirmedAnswers(activeCaseId);
        const withSaved = (list: USReviewItem[]) =>
          list.map((it) => {
            const saved = savedConfirmed[it.id];
            if (!saved || it.confirmed || it.userChanged || blockedIds.has(it.id)) return it;
            if (String(saved.value ?? '') !== String(it.value ?? '')) return it;
            return { ...it, confirmed: true, localRestored: true };
          });

        const paymentModelRows = allModelRows.filter((r: any) => /^payment_items_\d+$/.test(r.key));
        if (!paymentModelRows.length) return withSaved(nextItems);
        const dynamicPayItems: USReviewItem[] = paymentModelRows.map((mr: any) => ({
          id: mr.key,
          section: "offer",
          label: mr.label || mr.key,
          value: mr.display || (mr.value != null ? String(mr.value) : ""),
          originalDocumentValue: mr.docDisplay || (mr.docValue != null ? String(mr.docValue) : ""),
          source: mr.sourceLine || "Your agreement",
          citation: mr.quote ? (mr.where ? `"${mr.quote}" · ${mr.where}` : `"${mr.quote}"`) : "",
          isOptional: true,
          confirmed: Boolean(mr.counted && mr.status !== 'corrected'),
          userChanged: mr.status === 'corrected',
          userChangeAck: mr.status === 'corrected' ? Boolean(mr.needsChangeAck === false) : false,
          ...secondLookFrom(mr),
        }));
        const offerIdx = nextItems.findIndex((i) => i.id === "offerMoney");
        if (offerIdx === -1) return withSaved([...nextItems, ...dynamicPayItems]);
        return withSaved([
          ...nextItems.slice(0, offerIdx + 1),
          ...dynamicPayItems,
          ...nextItems.slice(offerIdx + 1),
        ]);
      });
      reviewLoadOkRef.current = true;
    }).catch((e) => console.warn('Could not load US review data:', e)).finally(() => setReviewLoaded(true));
  }, [caseId, cs, intakeOfferNum]);

  // Confirmation counting: 1-to-1 mapping with actual confirmation tasks
  const hasMissingLastDay = !items.find((i) => i.id === "lastDayAgreement")?.originalDocumentValue ||
    items.find((i) => i.id === "lastDayAgreement")?.originalDocumentValue === "Not in your agreement";

  const requiredItems = items.filter((i) => !i.isOptional);

  const allDetectedMismatches = findMismatches(mismatchRows);
  const unresolvedMismatches = findUnresolvedMismatches(mismatchRows, allDetectedMismatches);
  const ageMismatch = unresolvedMismatches.find((m) => m.key === "age");
  const payMismatch = unresolvedMismatches.find(
    (m) => m.key === "annual_pay" || m.key === "pay" || m.key === "base_salary" || m.key === "salary"
  );
  const unresolvedOfferConflict = hasOfferConflict && offerConflictChoice === null;
  const unresolvedServiceConflict = hasServiceConflict && serviceConflictChoice === null;
  const unresolvedNoticeConflict = hasNoticeConflict && noticeConflictChoice === null;
  const unresolvedNonCompeteConflict = hasNonCompeteConflict && nonCompeteConflictChoice === null;
  // Round 7 follow-up: an open "We looked again" card must be picked before the report can be built.
  const pendingSecondLookCount = items.filter((i) => i.secondLookPending).length;
  const unresolvedMismatchesCount =
    pendingSecondLookCount +
    unresolvedMismatches.length +
    (unresolvedOfferConflict ? 1 : 0) +
    (unresolvedServiceConflict ? 1 : 0) +
    (unresolvedNoticeConflict ? 1 : 0) +
    (unresolvedNonCompeteConflict ? 1 : 0);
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

  const isItemConfirmed = (item: USReviewItem) => {
    if (item.id === "age" && ageMismatch) {
      return false;
    }
    if (item.id === "salary" && payMismatch) {
      return false;
    }
    if (item.id === "advanceNotice" && unresolvedNoticeConflict) {
      return false;
    }
    if (item.id === "lastDayAgreement" && hasMissingLastDay) {
      return lastDayWorkSaved || (item.userChanged ? item.userChangeAck === true : item.confirmed === true);
    }
    if (item.id === "offerMoney" && unresolvedOfferConflict) {
      return false;
    }
    if (item.id === "years" && unresolvedServiceConflict) {
      return false;
    }
    if (item.id === "nonCompete" && unresolvedNonCompeteConflict) {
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
  }, [items, reviewLoaded, caseId, cs?.id, mismatchRows, offerConflictChoice, serviceConflictChoice, noticeConflictChoice, nonCompeteConflictChoice, lastDayWorkSaved]);

  // Round 7 #3: answers ticked again from this device but not yet confirmed on the server are sent once.
  useEffect(() => {
    const activeCaseId = caseId || cs?.id;
    if (!activeCaseId || !reviewLoaded) return;
    const toSend = items.filter((it) => it.localRestored);
    if (!toSend.length) return;
    setItems((prev) => prev.map((it) => (it.localRestored ? { ...it, localRestored: false } : it)));
    for (const it of toSend) {
      if (!isItemConfirmed(it)) continue;
      const factKey = US_KEY_MAP[it.id] || it.id;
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

  const totalCount = requiredItems.length;
  const confirmedCount = Math.min(
    totalCount,
    requiredItems.filter(isItemConfirmed).length
  );
  const remainingCount = Math.max(0, totalCount - confirmedCount);
  const isAllConfirmed = remainingCount === 0;
  const canBuild = isAllConfirmed && declaredCorrect && !hasBlockingMismatches;
  const changedItemsCount = items.filter((i) => i.userChanged).length;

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
            source: fromDoc ? (fixedRow.source === "contract" ? "Your contract" : "Your agreement") : "From your answers",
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

  // ── Handlers ──
  const handleChooseOfferConflict = async (choice: "agreement" | "told" | "custom", customVal?: string) => {
    let chosenVal = docOfferNumeric !== null ? formatUSConfirmationMoney(docOfferNumeric) : docOfferDisplay;
    if (choice === "told") {
      chosenVal = intakeOfferDisplay || (intakeOfferNum ? formatUSConfirmationMoney(intakeOfferNum) : "");
    } else if (choice === "custom" && customVal) {
      const cleanNum = Number(customVal.replace(/[^0-9.]/g, ""));
      chosenVal = Number.isFinite(cleanNum) && cleanNum > 0 ? formatUSConfirmationMoney(cleanNum) : customVal;
    }
    const chosenNum =
      choice === "agreement" && docOfferNumeric !== null
        ? docOfferNumeric
        : (parseOfferNumber(chosenVal) ?? Number(String(chosenVal || "").replace(/[^0-9.]/g, "")));
    const activeCaseId = caseId || cs?.id;
    const backendChoice = choice === "agreement" ? "document" : choice === "told" ? "answers" : "other";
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
              action: choice === 'custom' || choice === 'told' ? 'change' : 'confirm',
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
        offerSource: choice === "agreement" ? "document" : choice === "told" ? "questionnaire" : "user",
      });
    }
    setItems((prev) =>
      prev.map((i) =>
        i.id === "offerMoney"
          ? {
              ...i,
              value: chosenVal,
              offerBreakdown: i.offerBreakdown
                ? { ...i.offerBreakdown, isUserOverride: choice !== "agreement" }
                : i.offerBreakdown,
              source: choice === "agreement" ? "Your agreement" : "From your answers",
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
      (id === "years" && unresolvedServiceConflict) ||
      (id === "advanceNotice" && unresolvedNoticeConflict)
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
      const keyMap = US_KEY_MAP;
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
        const factKey = US_KEY_MAP[item.id] || item.id;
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
            (item.id === "years" && unresolvedServiceConflict) ||
            (item.id === "advanceNotice" && unresolvedNoticeConflict),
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

  const handleChooseServiceConflict = async (choice: "contract" | "told" | "custom", customVal?: string) => {
    const rawChosen =
      choice === "told"
        ? intakeServiceDisplay
        : choice === "custom" && customVal
          ? customVal
          : (docYearsValue || docServiceDisplay);
    const parsedChosen = parseDurationInput(rawChosen, { preserveLegacyDecimal: true });
    const chosenVal =
      choice === "contract"
        ? (docServiceDisplay || parsedChosen?.text || "")
        : choice === "told"
          ? (intakeServiceDisplay || parsedChosen?.text || "")
          : (parsedChosen?.text || customVal || docServiceDisplay);
    const explicitMeta =
      choice === "custom" ||
      (choice === "told" &&
        (Boolean(parsedChosen?.hasExplicitMonths) ||
          ((hasExplicitYearsMonthsMeta(answers) || hasExplicitYearsMonthsMeta(getReportInputs())) &&
            !String(rawChosen ?? "").includes("."))));
    const activeCaseId = caseId || cs?.id;
    const apiChoice = choice === "told" ? "answers" : choice === "custom" ? "other" : "document";
    const parsedNum =
      choice === "contract" && docYearsValue
        ? (parseDurationInput(docYearsValue, { preserveLegacyDecimal: true })?.decimalYears ?? NaN)
        : (parsedChosen?.decimalYears ?? NaN);
    const payloadVal =
      choice === "custom" && parsedChosen?.hasExplicitMonths
        ? String(rawChosen ?? "").trim()
        : Number.isFinite(parsedNum) && parsedNum >= 0
          ? parsedNum
          : chosenVal;

    if (activeCaseId) {
      setServiceConflictBusy(true);
      setServiceConflictError("");
      try {
        try {
          await fairexit.resolveConflict(activeCaseId, 'years', apiChoice, payloadVal);
        } catch (apiErr) {
          if (apiErr instanceof FairExitApiError && apiErr.status === 404) {
            await fairexit.saveReviewData(activeCaseId, {
              key: 'years',
              action: choice === 'custom' || choice === 'told' ? 'change' : 'confirm',
              value: payloadVal,
            });
          } else {
            throw apiErr;
          }
        }
      } catch (err) {
        console.error("Failed to save years of service conflict choice:", err);
        setServiceConflictError(toPlainReportErrorMessage(err));
        setServiceConflictBusy(false);
        return;
      }
      setServiceConflictBusy(false);
    }

    serviceResolvedLocallyRef.current = true;
    setServiceConflictChoice(choice);
    setShowServiceConflictCustom(false);
    setServiceConflictError("");
    setConflictBlockNotice("");
    setBuildError("");
    if (choice === "contract" && Number.isFinite(parsedNum) && parsedNum >= 0) {
      saveReportInputs({
        years: parsedNum,
        yearsWhole: undefined,
        months: undefined,
        yearsText: chosenVal,
      });
    } else if (parsedChosen) {
      saveReportInputs({
        years: Number.isFinite(parsedNum) ? parsedNum : parsedChosen.decimalYears,
        yearsWhole: explicitMeta ? parsedChosen.years : undefined,
        months: explicitMeta ? parsedChosen.months : undefined,
        yearsText: parsedChosen.text,
      });
    } else if (Number.isFinite(parsedNum) && parsedNum > 0) {
      saveReportInputs({ years: parsedNum, yearsWhole: undefined, months: undefined });
    }
    setItems((prev) =>
      prev.map((i) =>
        i.id === "years"
          ? {
              ...i,
              value: chosenVal,
              isLegacyDecimal: !explicitMeta,
              source: choice === "contract" ? "Your contract" : "From your answers",
              confirmed: choice !== "custom",
              userChanged: choice === "custom",
              userChangeAck: choice === "custom",
            }
          : i
      )
    );
  };

  const handleChooseNoticeConflict = async (choice: "agreement" | "told" | "custom", customVal?: string) => {
    let chosenVal = docNoticeVal;
    if (choice === "told") {
      chosenVal = intakeNoticeVal || "None, or the same day";
    } else if (choice === "custom" && customVal) {
      chosenVal = customVal;
    }
    const activeCaseId = caseId || cs?.id;
    if (activeCaseId) {
      setNoticeConflictBusy(true);
      setNoticeConflictError("");
      try {
        try {
          const backendChoice = choice === "agreement" ? "document" : choice === "told" ? "answers" : "other";
          await fairexit.resolveConflict(activeCaseId, 'advance_notice', backendChoice, chosenVal);
        } catch (apiErr) {
          if (apiErr instanceof FairExitApiError && apiErr.status === 404) {
            await fairexit.saveReviewData(activeCaseId, {
              key: 'advance_notice',
              action: choice === 'custom' || choice === 'told' ? 'change' : 'confirm',
              value: chosenVal,
            });
          } else {
            throw apiErr;
          }
        }
      } catch (err) {
        console.error("Failed to save advance notice conflict choice:", err);
        setNoticeConflictError(toPlainReportErrorMessage(err));
        setNoticeConflictBusy(false);
        return;
      }
      setNoticeConflictBusy(false);
    }

    noticeResolvedLocallyRef.current = true;
    setNoticeConflictChoice(choice);
    setShowNoticeConflictCustom(false);
    setNoticeConflictError("");
    setConflictBlockNotice("");
    setBuildError("");
    setItems((prev) =>
      prev.map((i) =>
        i.id === "advanceNotice"
          ? {
              ...i,
              value: chosenVal,
              source: choice === "agreement" ? "Your agreement" : "From your answers",
              warningNote: undefined,
              confirmed: true,
              userChanged: false,
            }
          : i
      )
    );
  };

  const handleChooseNonCompeteConflict = async (choice: "document" | "told") => {
    const chosenCode: "yes" | "no" =
      choice === "document"
        ? docNonCompeteVal
        : intakeNonCompeteDisplay.toLowerCase().startsWith("yes")
          ? "yes"
          : "no";
    const chosenLabel = choice === "document" ? docNonCompeteDisplay : intakeNonCompeteDisplay;
    const activeCaseId = caseId || cs?.id;
    if (activeCaseId) {
      setNonCompeteConflictBusy(true);
      setNonCompeteConflictError("");
      try {
        try {
          const backendChoice = choice === "document" ? "document" : "answers";
          await fairexit.resolveConflict(activeCaseId, "non_compete", backendChoice, chosenCode);
        } catch (apiErr) {
          if (apiErr instanceof FairExitApiError && apiErr.status === 404) {
            await fairexit.saveReviewData(activeCaseId, {
              key: "non_compete",
              action: choice === "document" ? "confirm" : "change",
              value: chosenCode,
            });
          } else {
            throw apiErr;
          }
        }
      } catch (err) {
        console.error("Failed to save non-compete conflict choice:", err);
        setNonCompeteConflictError(toPlainReportErrorMessage(err));
        setNonCompeteConflictBusy(false);
        return;
      }
      setNonCompeteConflictBusy(false);
    }

    nonCompeteResolvedLocallyRef.current = true;
    setNonCompeteConflictChoice(choice);
    setNonCompeteConflictError("");
    setConflictBlockNotice("");
    setBuildError("");
    saveReportInputs({ nc: chosenCode });
    setItems((prev) =>
      prev.map((i) =>
        i.id === "nonCompete"
          ? {
              ...i,
              value: chosenLabel,
              source:
                choice === "document"
                  ? docNonCompeteSourceLabel.replace(/\s+says$/i, "")
                  : "From your answers",
              warningNote: undefined,
              confirmed: true,
              userChanged: choice === "told",
              userChangeAck: choice === "told",
            }
          : i
      )
    );
  };

  const handleSaveLastDay = (dayStr: string) => {
    const finalVal = dayStr.trim() ? dayStr : "";
    if (!finalVal) return;
    setLastDayWork(finalVal);
    setLastDayWorkSaved(true);
    setItems((prev) =>
      prev.map((i) =>
        i.id === "lastDayAgreement"
          ? { ...i, value: finalVal, warningNote: undefined, confirmed: true }
          : i
      )
    );
    const activeCaseId = caseId || cs?.id;
    if (activeCaseId) {
      trackPendingSave(
        fairexit.saveReviewData(activeCaseId, { key: 'last_day', action: 'change', value: finalVal }).catch((err) => {
          console.error("Failed to save last day:", err);
          setLastDayWorkSaved(false);
          markNotSaved("lastDayAgreement", "Last day of work");
        }),
        'last_day',
      );
    }
    refreshAgeMismatchFromLastDay(finalVal);
  };

  const handleUndoLastDay = () => {
    setLastDayWorkSaved(false);
    setItems((prev) =>
      prev.map((i) =>
        i.id === "lastDayAgreement"
          ? { ...i, confirmed: false, warningNote: "Your agreement doesn't say. Answer the question at the top." }
          : i
      )
    );
  };

  const startInlineEdit = (id: string) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const cfg = US_FIELD_CONFIGS[id];
        let initialVal = item.value;
        if (cfg?.type === "dollar") {
          if (id === "offerMoney") {
            const parsedOff = parseOfferNumber(item.value);
            initialVal = parsedOff !== null ? String(parsedOff) : "";
          } else {
            initialVal = item.value.replace(/[^0-9]/g, "");
          }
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

    const cfg = US_FIELD_CONFIGS[id];
    let formattedVal = inputVal.trim();
    if (cfg?.type === "date" && formattedVal.includes("-")) {
      formattedVal = formatDateFromISO(formattedVal);
    } else if (cfg?.formatSave) {
      formattedVal = cfg.formatSave(formattedVal);
    }

    if (cfg?.type === "dollar") {
      const cleanNum = Number(inputVal.replace(/[^0-9.]/g, ""));
      const origNum =
        id === "offerMoney"
          ? (parseOfferNumber(item.originalDocumentValue) ?? 0)
          : Number(item.originalDocumentValue?.replace(/[^0-9]/g, "") || 0);
      if (!force && origNum > 0 && cleanNum > 0 && (cleanNum < origNum * 0.4 || cleanNum > origNum * 2.5)) {
        setItems((prev) =>
          prev.map((i) => (i.id === id ? { ...i, inlineInputValue: inputVal, showPlausibilityAlert: true } : i))
        );
        return;
      }
    }

    const isDocItem = !!item.originalDocumentValue;
    const isChangedFromDoc =
      isDocItem &&
      (id === "offerMoney"
        ? parseOfferNumber(formattedVal) !== parseOfferNumber(item.originalDocumentValue)
        : formattedVal !== item.originalDocumentValue);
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
        const factKey = US_KEY_MAP[id] || id;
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
        if (id === 'state') {
          fairexit.changeJurisdiction(activeCaseId, 'US', formattedVal).then((res) => {
            handleJurisdictionChanged(formattedVal, res);
          }).catch((err) => {
            console.error('Failed to update jurisdiction via state card inline edit:', err);
          });
        } else {
          const factKey = US_KEY_MAP[id] || id;
          trackPendingSave(
            fairexit.saveReviewData(activeCaseId, { key: factKey, action: 'change', value: backendInlineVal }),
            factKey,
          );
          syncResolvedInlineItem(id, formattedVal === item.originalDocumentValue ? "doc" : "custom", rawYearsInput);
          if (id === 'lastDayAgreement') refreshAgeMismatchFromLastDay(formattedVal);
        }
      } else {
        syncResolvedInlineItem(id, formattedVal === item.originalDocumentValue ? "doc" : "custom", rawYearsInput);
        if (id === 'lastDayAgreement') refreshAgeMismatchFromLastDay(formattedVal);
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
      const docAgeNext = extractDocAge(updatedFacts, true, nextLastDay);
      const updatedMm = buildMismatchRows({
        answers: snap.answers,
        data: snap.data,
        facts: updatedFacts,
        checkRows: updatedRows,
        conflicts: snap.conflicts,
        isUS: true,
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

    if (!serviceResolvedLocallyRef.current && !updatedRows.years?.status) {
      const nextSvc = extractDocYearsOfService({
        facts: updatedFacts,
        checkRows: updatedRows,
        answers: snap.answers,
        isUS: true,
      });
      if (nextSvc) {
        setHasServiceConflict(true);
        setDocYearsValue(String(nextSvc.docYears));
        setDocServiceDisplay(nextSvc.docDisplay);
        setDocServiceQuote(nextSvc.quote || "");
        setDocServiceWhere(nextSvc.where || "");
        setDocServiceSourceLabel(nextSvc.source === "contract" ? "Your contract says" : "Your agreement says");
        setIntakeServiceDisplay(nextSvc.userDisplay);
        setServiceConflictChoice(null);
        setItems((prev) =>
          prev.map((it) => (it.id === "years" ? { ...it, confirmed: false } : it))
        );
      } else {
        setHasServiceConflict(false);
      }
    }
  };

  const handleJurisdictionChanged = (newRegion?: string, apiResult?: { case?: any; page?: any }) => {
    setShowChangeRegionModal(false);
    if (!newRegion) return;

    // 1. In-place update of state review item (preserving all other review items)
    setItems((prev) =>
      prev.map((i) =>
        i.id === 'state'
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

    // 3. User must re-attest after changing state (statutory rules/calculations updated)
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
      setOfferConflictChoice(kind === "doc" ? "agreement" : "custom");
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
      serviceResolvedLocallyRef.current = true;
      setServiceConflictChoice(kind === "doc" ? "contract" : "told");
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
    if (id === "advanceNotice") {
      noticeResolvedLocallyRef.current = true;
      setNoticeConflictChoice(kind === "doc" ? "agreement" : "custom");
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
      const keyMap = US_KEY_MAP;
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
    const cfg = US_FIELD_CONFIGS[id];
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
      const keyMap = US_KEY_MAP;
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
      const factKey = US_KEY_MAP[id] || id;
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
            We&apos;ve read your severance agreement. Before we build your report, check that everything we found is right. Your report is built only on what you confirm here. About 2 minutes.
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
                    Severance laws and regulations differ by state. If you worked in {locationMismatch.documentPlace || locationMismatch.docPlace}, please update your state before generating the report.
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

          {/* SECTION 1: Check these first (Conflict card if exists) */}
          {hasServiceConflict && (
            <div className="mb-8">
              <div className="flex items-baseline gap-2 mb-3">
                <h2 className="font-sans font-[700] text-[17px] text-[#062C55]">
                  Check these first
                </h2>
                <span className="font-sans font-normal text-[12.5px] text-[#5A6B78]">
                  your answers and your agreement don&apos;t match
                </span>
              </div>

              <div
                data-testid="years-conflict-card"
                data-unresolved-mismatch={serviceConflictChoice === null ? "true" : undefined}
                className={
                  serviceConflictChoice === null
                    ? "needs-pick bg-[#FFF8F8] border-2 border-[#D42E2B] border-l-4 border-l-[#D42E2B] rounded-[14px] p-5 sm:p-6 shadow-xs"
                    : "bg-white border border-[#E7E4DD] border-l-4 border-l-[#0C8F72] rounded-[14px] p-5 sm:p-6 shadow-xs"
                }
              >
                <div className="mb-1.5 flex items-center gap-2">
                  <span
                    className={
                      serviceConflictChoice === null
                        ? "inline-flex items-center px-2 py-0.5 rounded bg-[#D42E2B] text-white text-[11px] font-[700] uppercase tracking-wider"
                        : "font-sans font-[800] text-[11.5px] tracking-[1px] text-[#0C8F72] uppercase"
                    }
                  >
                    {serviceConflictChoice === null ? "Mismatch" : "Resolved"}
                  </span>
                  <span className="font-sans font-[700] text-[12px] tracking-[0.5px] text-[#5A6B78] uppercase">
                    YEARS WITH YOUR EMPLOYER
                  </span>
                </div>
                <h3 className="font-sans font-[700] text-[16px] leading-[24px] text-[#062C55] mb-3.5">
                  Please choose which value is correct. Which is right?
                </h3>
                {serviceConflictError && (
                  <div role="alert" className="mb-3 rounded-[8px] bg-[#FBECEB] border border-[#F5C6C5] px-3 py-2 text-[13px] font-[600] text-[#A3231F]">
                    {serviceConflictError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div
                    className={`rounded-[12px] p-4 flex flex-col justify-between transition border ${
                      serviceConflictChoice === "contract"
                        ? "bg-[#EEF8F3] border-[#0C8F72] ring-1 ring-[#0C8F72]"
                        : "bg-white border-[#D9DEE2]"
                    }`}
                  >
                    <div>
                      <span className="font-sans text-[12.5px] font-[600] text-[#5A6B78] block">
                        Document says
                      </span>
                      <span className="font-sans font-bold text-[18px] text-[#062C55] block mt-0.5">
                        {docServiceDisplay || "—"}
                      </span>
                      {docServiceQuote && (
                        <p className="font-serif italic text-[14.5px] text-[#17242F] mt-2 mb-3 leading-[20px]">
                          &ldquo;{docServiceQuote}&rdquo;
                        </p>
                      )}
                      <span className="font-sans text-[12px] text-[#5A6B78] block">
                        {docServiceSourceLabel.replace(/\s+says$/i, "")}{docServiceWhere ? `, ${docServiceWhere}` : ""}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={serviceConflictBusy}
                      onClick={() => handleChooseServiceConflict("contract")}
                      className={`w-full h-[38px] mt-4 rounded-[8px] font-sans font-[700] text-[13px] transition cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50 ${
                        serviceConflictChoice === "contract"
                          ? "bg-[#0C8F72] text-white"
                          : "border border-[#0C8F72] text-[#0C8F72] bg-white hover:bg-[#0C8F72]/5"
                      }`}
                    >
                      {serviceConflictChoice === "contract"
                        ? "✓ Selected (document)"
                        : `Use document${docServiceDisplay ? ` — ${docServiceDisplay}` : ""}`}
                    </button>
                  </div>

                  <div
                    className={`rounded-[12px] p-4 flex flex-col justify-between transition border ${
                      serviceConflictChoice === "told"
                        ? "bg-[#EEF8F3] border-[#0C8F72] ring-1 ring-[#0C8F72]"
                        : "bg-white border-[#D9DEE2]"
                    }`}
                  >
                    <div>
                      <span className="font-sans text-[12.5px] font-[600] text-[#5A6B78] block">
                        Your answer
                      </span>
                      <span className="font-sans font-bold text-[18px] text-[#062C55] block mt-0.5">
                        {intakeServiceDisplay || "—"}
                      </span>
                      <p className="font-sans text-[12.5px] text-[#5A6B78] mt-2 mb-3 leading-[18px]">
                        Based on your initial intake answers.
                      </p>
                      <span className="font-sans text-[12px] text-[#5A6B78] block">
                        From your answers
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={serviceConflictBusy}
                      onClick={() => handleChooseServiceConflict("told")}
                      className={`w-full h-[38px] mt-4 rounded-[8px] font-sans font-[700] text-[13px] transition cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50 ${
                        serviceConflictChoice === "told"
                          ? "bg-[#0C8F72] text-white"
                          : "border border-[#0C8F72] text-[#0C8F72] bg-white hover:bg-[#0C8F72]/5"
                      }`}
                    >
                      {serviceConflictChoice === "told"
                        ? "✓ Selected (my answer)"
                        : `Use my answer${intakeServiceDisplay ? ` — ${intakeServiceDisplay}` : ""}`}
                    </button>
                  </div>
                </div>

                <div className="mt-3.5">
                  {!showServiceConflictCustom ? (
                    <button
                      type="button"
                      onClick={() => setShowServiceConflictCustom(true)}
                      className="font-sans text-[13.5px] font-[700] text-[#0C8F72] underline hover:opacity-80 cursor-pointer"
                    >
                      Something else
                    </button>
                  ) : (
                    <div className="p-3.5 bg-[#FAF9F5] border border-[#E7E4DD] rounded-[10px] mt-2 space-y-3">
                      <label className="block text-[13px] font-[700] text-[#062C55]">
                        How long did you work there?
                      </label>
                      <div className="flex flex-wrap items-start gap-2.5">
                        <YearsMonthsField
                          years={serviceConflictCustomYears}
                          months={serviceConflictCustomMonths}
                          onChange={(nextY, nextM) => {
                            setServiceConflictCustomYears(nextY);
                            setServiceConflictCustomMonths(nextM);
                            setServiceConflictCustomError(null);
                          }}
                          error={serviceConflictCustomError}
                          compact
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const check = validateYearsMonthsStrings(
                              serviceConflictCustomYears,
                              serviceConflictCustomMonths,
                            );
                            if (!check.ok) {
                              setServiceConflictCustomError(check.error);
                              return;
                            }
                            setServiceConflictCustomError(null);
                            handleChooseServiceConflict("custom", `${check.yearsInt} years, ${check.monthsInt} months`);
                          }}
                          className="h-[38px] px-4 rounded-[8px] bg-[#062C55] text-white text-[13px] font-bold"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowServiceConflictCustom(false);
                            setServiceConflictCustomError(null);
                          }}
                          className="h-[38px] px-3 rounded-[8px] border border-[#D8D3C8] text-[#5A6B78] text-[13px]"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {hasNoticeConflict && (
            <div className="mb-8">
              <div className="flex items-baseline gap-2 mb-3">
                <h2 className="font-sans font-[700] text-[17px] text-[#062C55]">
                  Check these first
                </h2>
                <span className="font-sans font-normal text-[12.5px] text-[#5A6B78]">
                  your answers and your agreement don&apos;t match
                </span>
              </div>

              <div
                data-testid="notice-conflict-card"
                data-unresolved-mismatch={noticeConflictChoice === null ? "true" : undefined}
                className={
                  noticeConflictChoice === null
                    ? "needs-pick bg-[#FFF8F8] border-2 border-[#D42E2B] border-l-4 border-l-[#D42E2B] rounded-[14px] p-5 sm:p-6 shadow-xs"
                    : "bg-white border border-[#E7E4DD] border-l-4 border-l-[#0C8F72] rounded-[14px] p-5 sm:p-6 shadow-xs"
                }
              >
                <div className="mb-1.5 flex items-center gap-2">
                  <span
                    className={
                      noticeConflictChoice === null
                        ? "inline-flex items-center px-2 py-0.5 rounded bg-[#D42E2B] text-white text-[11px] font-[700] uppercase tracking-wider"
                        : "font-sans font-[800] text-[11.5px] tracking-[1px] text-[#0C8F72] uppercase"
                    }
                  >
                    {noticeConflictChoice === null ? "Mismatch" : "Resolved"}
                  </span>
                  <span className="font-sans font-[700] text-[12px] tracking-[0.5px] text-[#5A6B78] uppercase">
                    ADVANCE NOTICE YOU GOT
                  </span>
                </div>
                <h3 className="font-sans font-[700] text-[16px] leading-[24px] text-[#062C55] mb-3.5">
                  Please choose which value is correct. Which is right?
                </h3>
                {noticeConflictError && (
                  <div role="alert" className="mb-3 rounded-[8px] bg-[#FBECEB] border border-[#F5C6C5] px-3 py-2 text-[13px] font-[600] text-[#A3231F]">
                    {noticeConflictError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {/* Tile 1: Your agreement says */}
                  <div
                    className={`rounded-[12px] p-4 flex flex-col justify-between transition border ${
                      noticeConflictChoice === "agreement"
                        ? "bg-[#EEF8F3] border-[#0C8F72] ring-1 ring-[#0C8F72]"
                        : "bg-white border-[#D9DEE2]"
                    }`}
                  >
                    <div>
                      <span className="font-sans text-[12.5px] font-[600] text-[#5A6B78] block">
                        Document says
                      </span>
                      <span className="font-sans font-bold text-[18px] text-[#062C55] block mt-0.5">
                        {docNoticeVal || "—"}
                      </span>
                      {docNoticeQuote && (
                        <p className="font-serif italic text-[14.5px] text-[#17242F] mt-2 mb-3 leading-[20px]">
                          &ldquo;{docNoticeQuote}&rdquo;
                        </p>
                      )}
                      <span className="font-sans text-[12px] text-[#5A6B78] block">
                        {docNoticeWhere ? `Your agreement, ${docNoticeWhere}` : "Your agreement"}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={noticeConflictBusy}
                      onClick={() => handleChooseNoticeConflict("agreement")}
                      className={`w-full h-[38px] mt-4 rounded-[8px] font-sans font-[700] text-[13px] transition cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50 ${
                        noticeConflictChoice === "agreement"
                          ? "bg-[#0C8F72] text-white"
                          : "border border-[#0C8F72] text-[#0C8F72] bg-white hover:bg-[#0C8F72]/5"
                      }`}
                    >
                      {noticeConflictChoice === "agreement" ? "✓ Selected (document)" : "Use document"}
                    </button>
                  </div>

                  {/* Tile 2: You told us */}
                  <div
                    className={`rounded-[12px] p-4 flex flex-col justify-between transition border ${
                      noticeConflictChoice === "told"
                        ? "bg-[#EEF8F3] border-[#0C8F72] ring-1 ring-[#0C8F72]"
                        : "bg-white border-[#D9DEE2]"
                    }`}
                  >
                    <div>
                      <span className="font-sans text-[12.5px] font-[600] text-[#5A6B78] block">
                        Your answer
                      </span>
                      <span className="font-sans font-bold text-[18px] text-[#062C55] block mt-0.5">
                        {intakeNoticeVal || "None, or the same day"}
                      </span>
                      <p className="font-sans text-[12.5px] text-[#5A6B78] mt-2 mb-3 leading-[18px]">
                        Based on your initial intake answers.
                      </p>
                      <span className="font-sans text-[12px] text-[#5A6B78] block">
                        From your answers
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={noticeConflictBusy}
                      onClick={() => handleChooseNoticeConflict("told")}
                      className={`w-full h-[38px] mt-4 rounded-[8px] font-sans font-[700] text-[13px] transition cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50 ${
                        noticeConflictChoice === "told"
                          ? "bg-[#0C8F72] text-white"
                          : "border border-[#0C8F72] text-[#0C8F72] bg-white hover:bg-[#0C8F72]/5"
                      }`}
                    >
                      {noticeConflictChoice === "told" ? "✓ Selected (my answer)" : "Use my answer"}
                    </button>
                  </div>
                </div>

                {/* "Something else" */}
                <div className="mt-3.5">
                  {!showNoticeConflictCustom ? (
                    <button
                      type="button"
                      onClick={() => setShowNoticeConflictCustom(true)}
                      className="font-sans text-[13.5px] font-[700] text-[#0C8F72] underline hover:opacity-80 cursor-pointer"
                    >
                      Something else
                    </button>
                  ) : (
                    <div className="p-3.5 bg-[#FAF9F5] border border-[#E7E4DD] rounded-[10px] mt-2 space-y-3">
                      <label className="block text-[13px] font-[700] text-[#062C55]">
                        Enter correct advance notice days:
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          placeholder="e.g. 14 days"
                          value={noticeConflictCustomVal}
                          onChange={(e) => setNoticeConflictCustomVal(e.target.value)}
                          className="h-[38px] px-3 rounded-[8px] border border-[#D8D3C8] bg-white text-[14px] text-[#062C55] w-[180px]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (noticeConflictCustomVal) {
                              handleChooseNoticeConflict("custom", noticeConflictCustomVal);
                            }
                          }}
                          className="h-[38px] px-4 rounded-[8px] bg-[#062C55] text-white text-[13px] font-bold"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowNoticeConflictCustom(false)}
                          className="h-[38px] px-3 rounded-[8px] border border-[#D8D3C8] text-[#5A6B78] text-[13px]"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {hasNonCompeteConflict && (
            <div className="mb-8">
              <div className="flex items-baseline gap-2 mb-3">
                <h2 className="font-sans font-[700] text-[17px] text-[#062C55]">
                  Check these first
                </h2>
                <span className="font-sans font-normal text-[12.5px] text-[#5A6B78]">
                  your answers and your documents don&apos;t match
                </span>
              </div>

              <div
                data-testid="noncompete-conflict-card"
                data-unresolved-mismatch={nonCompeteConflictChoice === null ? "true" : undefined}
                className={
                  nonCompeteConflictChoice === null
                    ? "needs-pick bg-[#FFF8F8] border-2 border-[#D42E2B] border-l-4 border-l-[#D42E2B] rounded-[14px] p-5 sm:p-6 shadow-xs"
                    : "bg-white border border-[#E7E4DD] border-l-4 border-l-[#0C8F72] rounded-[14px] p-5 sm:p-6 shadow-xs"
                }
              >
                <div className="mb-1.5 flex items-center gap-2">
                  <span
                    className={
                      nonCompeteConflictChoice === null
                        ? "inline-flex items-center px-2 py-0.5 rounded bg-[#D42E2B] text-white text-[11px] font-[700] uppercase tracking-wider"
                        : "font-sans font-[800] text-[11.5px] tracking-[1px] text-[#0C8F72] uppercase"
                    }
                  >
                    {nonCompeteConflictChoice === null ? "Mismatch" : "Resolved"}
                  </span>
                  <span className="font-sans font-[700] text-[12px] tracking-[0.5px] text-[#5A6B78] uppercase">
                    NON-COMPETE CLAUSE
                  </span>
                </div>
                <h3 className="font-sans font-[700] text-[16px] leading-[24px] text-[#062C55] mb-3.5">
                  Please choose which value is correct. Which is right?
                </h3>
                {nonCompeteConflictError && (
                  <div role="alert" className="mb-3 rounded-[8px] bg-[#FBECEB] border border-[#F5C6C5] px-3 py-2 text-[13px] font-[600] text-[#A3231F]">
                    {nonCompeteConflictError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div
                    className={`rounded-[12px] p-4 flex flex-col justify-between transition border ${
                      nonCompeteConflictChoice === "document"
                        ? "bg-[#EEF8F3] border-[#0C8F72] ring-1 ring-[#0C8F72]"
                        : "bg-white border-[#D9DEE2]"
                    }`}
                  >
                    <div>
                      <span className="font-sans text-[12.5px] font-[600] text-[#5A6B78] block">
                        Document says
                      </span>
                      <span className="font-sans font-bold text-[18px] text-[#062C55] block mt-0.5">
                        {docNonCompeteDisplay}
                      </span>
                      {docNonCompeteQuote && (
                        <p className="font-serif italic text-[14.5px] text-[#17242F] mt-2 mb-3 leading-[20px]">
                          &ldquo;{docNonCompeteQuote}&rdquo;
                        </p>
                      )}
                      <span className="font-sans text-[12px] text-[#5A6B78] block">
                        {docNonCompeteSourceLabel.replace(/\s+says$/i, "")}{docNonCompeteWhere ? `, ${docNonCompeteWhere}` : ""}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={nonCompeteConflictBusy}
                      onClick={() => handleChooseNonCompeteConflict("document")}
                      className={`w-full h-[38px] mt-4 rounded-[8px] font-sans font-[700] text-[13px] transition cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50 ${
                        nonCompeteConflictChoice === "document"
                          ? "bg-[#0C8F72] text-white"
                          : "border border-[#0C8F72] text-[#0C8F72] bg-white hover:bg-[#0C8F72]/5"
                      }`}
                    >
                      {nonCompeteConflictChoice === "document"
                        ? "✓ Selected (document)"
                        : `Use document — ${docNonCompeteDisplay}`}
                    </button>
                  </div>

                  <div
                    className={`rounded-[12px] p-4 flex flex-col justify-between transition border ${
                      nonCompeteConflictChoice === "told"
                        ? "bg-[#EEF8F3] border-[#0C8F72] ring-1 ring-[#0C8F72]"
                        : "bg-white border-[#D9DEE2]"
                    }`}
                  >
                    <div>
                      <span className="font-sans text-[12.5px] font-[600] text-[#5A6B78] block">
                        Your answer
                      </span>
                      <span className="font-sans font-bold text-[18px] text-[#062C55] block mt-0.5">
                        {intakeNonCompeteDisplay}
                      </span>
                      <p className="font-sans text-[12.5px] text-[#5A6B78] mt-2 mb-3 leading-[18px]">
                        Based on your initial intake answers.
                      </p>
                      <span className="font-sans text-[12px] text-[#5A6B78] block">
                        From your answers
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={nonCompeteConflictBusy}
                      onClick={() => handleChooseNonCompeteConflict("told")}
                      className={`w-full h-[38px] mt-4 rounded-[8px] font-sans font-[700] text-[13px] transition cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50 ${
                        nonCompeteConflictChoice === "told"
                          ? "bg-[#0C8F72] text-white"
                          : "border border-[#0C8F72] text-[#0C8F72] bg-white hover:bg-[#0C8F72]/5"
                      }`}
                    >
                      {nonCompeteConflictChoice === "told"
                        ? "✓ Selected (my answer)"
                        : `Use my answer — ${intakeNonCompeteDisplay}`}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* SECTION 2: We need one more answer (Only if last day not specified yet) */}
          {!lastDayWorkSaved && (
            <div className="mb-8">
              <div className="flex items-baseline gap-2 mb-3">
                <h2 className="font-sans font-[700] text-[17px] text-[#062C55]">
                  We need one more answer
                </h2>
                <span className="font-sans font-normal text-[12.5px] text-[#5A6B78]">
                  your agreement doesn&apos;t say
                </span>
              </div>

              <div className="bg-white border border-[#E7E4DD] border-l-4 border-l-[#2F6AA3] rounded-[14px] p-5 sm:p-6 shadow-xs">
                <span className="font-sans font-[800] text-[11.5px] tracking-[1px] text-[#2F6AA3] uppercase block mb-1">
                  LAST DAY OF WORK
                </span>
                <p className="font-sans font-[700] text-[15px] sm:text-[16px] text-[#062C55] mb-3.5">
                  What was (or will be) your last day of work?
                </p>

                <div className="flex flex-wrap items-center gap-2.5">
                  <input
                    type="date"
                    value={lastDayWork ? (parseDateToISO(lastDayWork) || lastDayWork) : ""}
                    onChange={(e) => setLastDayWork(formatDateFromISO(e.target.value) || e.target.value)}
                    className="h-[45.5px] px-3.5 bg-[#FFFDF5] border border-[#E7C074] border-l-4 border-l-[#E7B74D] rounded-[10px] text-[15px] font-[600] text-[#062C55] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => handleSaveLastDay(lastDayWork)}
                    className="h-[45.5px] px-5 rounded-[10px] bg-[#062C55] hover:bg-[#041D38] text-white font-sans font-[700] text-[14px] transition cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </div>
            </div>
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
                  <USItemCard
                    key={item.id}
                    item={item}
                    hasUnresolvedMismatch={Boolean(inlineMismatch || (item.id === "years" && unresolvedServiceConflict))}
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

          {/* SECTION 4: Your agreement (from your documents) */}
          <div className="mb-8">
            <div className="flex items-baseline gap-2 mb-3">
              <h2 className="font-sans font-[700] text-[17px] text-[#062C55]">
                Your agreement
              </h2>
              <span className="font-sans font-normal text-[12.5px] text-[#5A6B78]">
                from your documents
              </span>
            </div>

            <div className="space-y-2.5">
              {items.filter((item) => item.section === "offer").filter((item) => !item.hiddenByServer).map((item) => (
                <USItemCard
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
                              : `Your agreement, ${docOfferWhere.trim()}, says:`
                            : "Your agreement says:"
                        }
                        docDisplay={docOfferDisplay}
                        docBreakdown={docOfferBreakdown}
                        docQuote={docOfferQuote}
                        keepDisplay={
                          item.value ||
                          intakeOfferDisplay ||
                          (intakeOfferNum ? formatUSConfirmationMoney(intakeOfferNum) : "")
                        }
                        busy={offerConflictBusy}
                        error={offerConflictError}
                        onUseDocument={() => handleChooseOfferConflict("agreement")}
                        onKeepCurrent={() => handleChooseOfferConflict("told")}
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

          {/* SECTION 5: The layoff (from your documents) */}
          <div className="mb-8">
            <div className="flex items-baseline gap-2 mb-3">
              <h2 className="font-sans font-[700] text-[17px] text-[#062C55]">
                The layoff
              </h2>
              <span className="font-sans font-normal text-[12.5px] text-[#5A6B78]">
                from your documents
              </span>
            </div>

            <div className="space-y-2.5">
              {items.filter((item) => item.section === "layoff").filter((item) => !item.hiddenByServer).map((item) => (
                <USItemCard
                  key={item.id}
                  item={item}
                  hasUnresolvedMismatch={item.id === "advanceNotice" && unresolvedNoticeConflict}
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
                    console.error("Failed to attest US review page:", err);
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
                      router.push(buildReportStepUrl({ step: "ready", caseId: activeCaseId, country: "US" }));
                    }
                  } else {
                    if (onContinue) {
                      onContinue("building");
                    } else {
                      setIsDone(true);
                      router.push(buildReportStepUrl({ step: "building", caseId: activeCaseId, country: "US" }));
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
        currentCountry="US"
        currentRegion={items.find(i => i.id === 'state')?.value || (cs?.jurisdiction as any)?.name || answers.state || (cs ? "" : data.state) || ""}
        suggestedCountry={locationMismatch?.documentCountry || (/\bcanada\b/i.test(`${locationMismatch?.documentPlace || ""} ${locationMismatch?.docPlace || ""}`) ? "CA" : /\b(?:US|USA|United States)\b/.test(`${locationMismatch?.documentPlace || ""} ${locationMismatch?.docPlace || ""}`) ? "US" : null)}
        suggestedRegion={locationMismatch?.documentRegion || locationMismatch?.docPlace || locationMismatch?.documentPlace}
        onSuccess={(result, updatedRegion) => {
          handleJurisdictionChanged(updatedRegion || locationMismatch?.documentRegion || locationMismatch?.docPlace || locationMismatch?.documentPlace || undefined, result);
        }}
      />
    </div>
  );
}

// ── US Single Review Item Card Component ──
function USItemCard({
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
  item: USReviewItem;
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
  const cfg = US_FIELD_CONFIGS[item.id];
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
        ? `${formatUSConfirmationMoney(item.offerBreakdown.paidEitherWay)} either way · ${formatUSConfirmationMoney(item.offerBreakdown.ifSigned)} if signed`
        : isNoDate && isLongVal
          ? "No date given"
          : rawVal;

    return (
      <div className="rounded-[10px] border border-[#E7E4DD] bg-white hover:border-[#D0CBC0] transition p-3.5 sm:px-5 sm:py-3.5 flex items-center justify-between gap-3 min-w-0">
        <div className="flex-1 min-w-[150px] sm:min-w-[180px] pr-2">
          <div className="font-sans font-bold text-[14.5px] leading-[20px] text-[#062C55]">
            {item.label}:
          </div>
          {hasSplitPill && item.offerBreakdown && (
            <div className="font-sans text-[12px] leading-[17px] text-[#062C55] mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5">
              <span>Paid either way: <b>{formatUSConfirmationMoney(item.offerBreakdown.paidEitherWay)}</b></span>
              <span>Conditional on signing: <b>+{formatUSConfirmationMoney(item.offerBreakdown.conditionalAdded)}</b></span>
              <span>Total if signed: <b>{formatUSConfirmationMoney(item.offerBreakdown.ifSigned)}</b></span>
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
          {item.id === "agesTitlesList" && (rawVal.toLowerCase().includes("missing") || rawVal.toLowerCase().includes("not found")) ? (
            <div
              onClick={onToggleConfirm}
              className="min-h-[34px] max-w-full px-3.5 py-1.5 rounded-[6px] font-sans font-bold text-[13px] flex items-center gap-1.5 transition cursor-pointer bg-[#0EB28D] text-white shadow-xs"
            >
              <span className="truncate max-w-[180px] sm:max-w-[280px]" title={rawVal}>{rawVal || "Missing"}</span>
            </div>
          ) : (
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
          )}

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
          <div className="font-sans font-bold text-[14.5px] text-[#062C55]">
            {item.label}
          </div>
          {item.id === "offerMoney" && item.offerBreakdown && item.offerBreakdown.conditionalAdded > 0 && !item.offerBreakdown.isUserOverride ? (
            <div className="mt-1.5 grid grid-cols-1 sm:grid-cols-3 gap-2 text-[12.5px]">
              <div className="rounded-[7px] bg-[#EEF8F3] border border-[#C7E6D6] px-2.5 py-1.5">
                <span className="block text-[11px] font-[600] text-[#5A6B78]">Paid either way (guaranteed)</span>
                <span className="font-[700] text-[#062C55]">{formatUSConfirmationMoney(item.offerBreakdown.paidEitherWay)}</span>
              </div>
              <div className="rounded-[7px] bg-[#FBF3DF] border border-[#ECDCA6] px-2.5 py-1.5">
                <span className="block text-[11px] font-[600] text-[#5A6B78]">Conditional on signing</span>
                <span className="font-[700] text-[#062C55]">+{formatUSConfirmationMoney(item.offerBreakdown.conditionalAdded)}</span>
              </div>
              <div className="rounded-[7px] bg-[#FAF9F5] border border-[#E7E4DD] px-2.5 py-1.5">
                <span className="block text-[11px] font-[600] text-[#5A6B78]">Total if signed</span>
                <span className="font-[700] text-[#062C55]">{formatUSConfirmationMoney(item.offerBreakdown.ifSigned)}</span>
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
          {item.warningNote && (
            <div className="text-[12px] text-[#B07A00] font-medium mt-1">
              {item.warningNote}
            </div>
          )}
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
            We looked again. {item.source ? `${item.source} says:` : "Your agreement says:"}{" "}
            <span className="font-semibold">
              {item.id === "offerMoney" && item.offerBreakdown && item.offerBreakdown.conditionalAdded > 0
                ? `${formatUSConfirmationMoney(item.offerBreakdown.paidEitherWay)} paid either way · ${formatUSConfirmationMoney(item.offerBreakdown.conditionalAdded)} conditional on signing · ${formatUSConfirmationMoney(item.offerBreakdown.ifSigned)} total if signed`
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
          <USItemCardInlineEditor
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

// ── US Inline Editor Sub-component ──
function USItemCardInlineEditor({
  item,
  fieldConfig,
  onCancel,
  onSave,
  onFixPlausibility,
  onUseDocumentValue,
  onKeepUserValue,
  onAddClearerCopy,
}: {
  item: USReviewItem;
  fieldConfig?: USFieldConfig;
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
      ? (item.id === "offerMoney"
          ? formatUSConfirmationMoney(Number(localInput.replace(/[^0-9.]/g, "") || 0))
          : `$${Number(localInput.replace(/[^0-9]/g, "") || 0).toLocaleString()}`)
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
              value={item.id === "offerMoney" ? localInput.replace(/[^0-9.]/g, "") : localInput.replace(/[^0-9]/g, "")}
              onChange={(e) => setLocalInput(item.id === "offerMoney" ? e.target.value.replace(/[^0-9.]/g, "") : e.target.value.replace(/[^0-9]/g, ""))}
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
              setLocalInput("Not in my agreement");
              onSave("Not in my agreement", true);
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
            That&apos;s very different from what your agreement says ({item.originalDocumentValue || "original"}). Is {displayVal} right?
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
