import {
  assertFinanceRole,
  assertPayrollRole,
  type PubContext,
} from "../domain/pub-context.js";
import {
  parsePayrollCsv,
  parseVatCsv,
} from "../reconciliation/csv-import.js";
import {
  reconcilePayrollRows,
  reconcileVat,
} from "../reconciliation/reconcile.js";
import type {
  PayrollMetric,
  ReconciliationReport,
  VatMetric,
} from "../reconciliation/types.js";
import { calculateStandardVatReturn } from "../vat/calculator.js";
import type {
  VatTransactionInput,
  VatTransactionKind,
} from "../vat/calculator.js";
import { VAT_BOX_KEYS } from "../vat/types.js";
import {
  clearTrialWorkspace,
  insertTrialEntry,
  insertTrialFeedback,
  insertVatTransaction,
  listUserPubs,
  loadTrialWorkspace,
  type PubChoice,
  type TrialWorkspace,
} from "../supabase/trial-store.js";
import { getSupabaseClient, isSupabaseConfigured } from "../supabase/client.js";
import type {
  ShadowTrialEntryRow,
  ShadowTrialFeedbackRow,
  ShadowVatTransactionRow,
} from "../supabase/database.types.js";

type TrialEntry = {
  reference: string;
  date: string;
  category: string;
  type: "income" | "expense";
  paymentMethod: "Cash" | "Card" | "Bank transfer" | "Other";
  workspaceAmountPence: number;
  otherToolAmountPence: number | null;
  createdAt: string;
};

type TrialFeedback = {
  area: string;
  outcome: string;
  ease: number;
  createdAt: string;
};

type VatDraft = Omit<VatTransactionInput, "pubId">;

type AppState = {
  entries: TrialEntry[];
  feedback: TrialFeedback[];
  vatTransactions: VatDraft[];
};

const localPubId = "00000000-0000-4000-8000-000000000001";
const storageKey = "taproom-company-test";
const currency = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "GBP",
});
const app = requiredElement<HTMLElement>("#trial-app");
const statusMessage = requiredElement<HTMLElement>("#trial-status");
const entryForm = requiredElement<HTMLFormElement>("#trial-entry-form");
const feedbackForm = requiredElement<HTMLFormElement>("#trial-feedback-form");
const vatForm = requiredElement<HTMLFormElement>("#vat-transaction-form");
const supabase = isSupabaseConfigured ? getSupabaseClient() : null;
let savedStateInvalid = false;
let state = supabase ? emptyState() : loadLocalState();
let activeUser: { id: string } | null = null;
let activeContext: PubContext = {
  userId: "local-preview",
  pubId: localPubId,
  role: "owner",
};
let pubChoices: PubChoice[] = [];

function requiredElement<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`The company test page is missing ${selector}.`);
  return element;
}

function emptyState(): AppState {
  return { entries: [], feedback: [], vatTransactions: [] };
}

function loadLocalState(): AppState {
  try {
    const saved = localStorage.getItem(storageKey);
    if (!saved) return emptyState();
    const parsed: unknown = JSON.parse(saved);
    if (
      !isRecord(parsed) ||
      !Array.isArray(parsed.entries) ||
      !Array.isArray(parsed.feedback)
    ) {
      throw new Error("The saved test workspace has an invalid format.");
    }
    return {
      entries: parsed.entries.map(migrateLocalEntry),
      feedback: parsed.feedback.map(migrateLocalFeedback),
      vatTransactions: Array.isArray(parsed.vatTransactions)
        ? parsed.vatTransactions.map(migrateLocalVatTransaction)
        : [],
    };
  } catch (error) {
    savedStateInvalid = true;
    console.error("Could not load the saved company test data.", error);
    setStatus(
      "Saved local test data could not be loaded. Clear this browser’s test data before continuing.",
      true,
    );
    return emptyState();
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== "string") {
    throw new Error(`Saved test data has an invalid ${key} value.`);
  }
  return value;
}

function migrateLocalEntry(value: unknown): TrialEntry {
  if (!isRecord(value)) throw new Error("Saved test data contains an invalid entry.");
  const workspacePence = value.workspaceAmountPence;
  const oldWorkspacePounds = value.workspaceAmount;
  const otherPence = value.otherToolAmountPence;
  const oldOtherPounds = value.otherToolAmount;
  const entryType = value.type;
  const paymentMethod = value.paymentMethod;
  if (
    (entryType !== "income" && entryType !== "expense") ||
    !isPaymentMethod(paymentMethod)
  ) {
    throw new Error("Saved test data contains an unsupported entry type or payment method.");
  }
  return {
    reference: requiredString(value, "reference"),
    date: requiredString(value, "date"),
    category: requiredString(value, "category"),
    type: entryType,
    paymentMethod,
    workspaceAmountPence: typeof workspacePence === "number"
      ? safePence(workspacePence)
      : parsePence(String(oldWorkspacePounds), "Saved workspace amount"),
    otherToolAmountPence: otherPence === null
      ? null
      : typeof otherPence === "number"
        ? safePence(otherPence)
        : oldOtherPounds === null || oldOtherPounds === undefined || oldOtherPounds === ""
          ? null
          : parsePence(String(oldOtherPounds), "Saved other-tool amount"),
    createdAt: requiredString(value, "createdAt"),
  };
}

function isPaymentMethod(value: unknown): value is TrialEntry["paymentMethod"] {
  return value === "Cash" || value === "Card" || value === "Bank transfer" || value === "Other";
}

function isEntryType(value: string): value is TrialEntry["type"] {
  return value === "income" || value === "expense";
}

function isAmountBasis(value: string): value is VatTransactionInput["amountBasis"] {
  return value === "gross" || value === "net";
}

function migrateLocalFeedback(value: unknown): TrialFeedback {
  if (!isRecord(value)) throw new Error("Saved test data contains invalid feedback.");
  const ease = Number(value.ease);
  if (!Number.isInteger(ease) || ease < 1 || ease > 5) {
    throw new Error("Saved feedback has an invalid ease rating.");
  }
  return {
    area: requiredString(value, "area"),
    outcome: requiredString(value, "outcome"),
    ease,
    createdAt: requiredString(value, "createdAt"),
  };
}

function migrateLocalVatTransaction(value: unknown): VatDraft {
  if (!isRecord(value)) throw new Error("Saved test data contains an invalid VAT transaction.");
  const kind = value.kind;
  const amountBasis = value.amountBasis;
  if (
    typeof kind !== "string" ||
    !isVatKind(kind) ||
    (amountBasis !== "gross" && amountBasis !== "net")
  ) {
    throw new Error("Saved VAT transaction has an unsupported treatment or amount basis.");
  }
  const recoverable = value.recoverableVatBasisPoints;
  const outsideScopeBox = value.outsideScopeBox;
  let validOutsideScopeBox: VatDraft["outsideScopeBox"];
  if (kind === "outside-scope") {
    if (typeof outsideScopeBox !== "string" || !isOutsideScopeBox(outsideScopeBox)) {
      throw new Error("Saved VAT transaction has an invalid outside-scope box treatment.");
    }
    validOutsideScopeBox = outsideScopeBox;
  } else if (outsideScopeBox !== undefined) {
    throw new Error("Saved VAT transaction has an invalid outside-scope box treatment.");
  }
  return {
    transactionId: requiredString(value, "transactionId"),
    taxPointDate: requiredString(value, "taxPointDate"),
    kind,
    amountPence: safePence(Number(value.amountPence)),
    amountBasis,
    vatRateBasisPoints: safePence(Number(value.vatRateBasisPoints)),
    ...(validOutsideScopeBox === undefined
      ? {}
      : { outsideScopeBox: validOutsideScopeBox }),
    ...(recoverable === undefined
      ? {}
      : { recoverableVatBasisPoints: safePence(Number(recoverable)) }),
  };
}

function safePence(value: number): number {
  if (!Number.isSafeInteger(value)) {
    throw new Error("Saved amount is outside the supported integer-pence range.");
  }
  return value;
}

function saveLocalState(): boolean {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
    savedStateInvalid = false;
    return true;
  } catch (error) {
    console.error("Could not save company test data in this browser.", error);
    setStatus("The test data could not be saved in this browser.", true);
    return false;
  }
}

function setStatus(message: string, isError = false): void {
  statusMessage.textContent = message;
  statusMessage.classList.toggle("error", isError);
}

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character] ?? character);
}

function formatPence(value: number): string {
  return currency.format(value / 100);
}

function parsePence(value: string, label: string): number {
  const pounds = Number(value);
  const pence = Math.round(pounds * 100);
  if (!Number.isFinite(pounds) || !Number.isSafeInteger(pence)) {
    throw new RangeError(`${label} must be a valid amount in pounds.`);
  }
  return pence;
}

function localDateValue(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
}

function mapRemoteWorkspace(workspace: TrialWorkspace): AppState {
  return {
    entries: workspace.entries.map(mapRemoteEntry),
    feedback: workspace.feedback.map(mapRemoteFeedback),
    vatTransactions: workspace.vatTransactions.map(mapRemoteVatTransaction),
  };
}

function mapRemoteEntry(row: ShadowTrialEntryRow): TrialEntry {
  return {
    reference: row.reference,
    date: row.entry_date,
    category: row.category,
    type: row.entry_type,
    paymentMethod: row.payment_method,
    workspaceAmountPence: row.workspace_amount_pence,
    otherToolAmountPence: row.other_tool_amount_pence,
    createdAt: row.created_at,
  };
}

function mapRemoteFeedback(row: ShadowTrialFeedbackRow): TrialFeedback {
  return {
    area: row.area,
    outcome: row.outcome,
    ease: row.ease,
    createdAt: row.created_at,
  };
}

function mapRemoteVatTransaction(row: ShadowVatTransactionRow): VatDraft {
  return {
    transactionId: row.transaction_id,
    taxPointDate: row.tax_point_date,
    kind: row.kind,
    amountPence: row.amount_pence,
    amountBasis: row.amount_basis,
    vatRateBasisPoints: row.vat_rate_basis_points,
    ...(row.outside_scope_box === null
      ? {}
      : { outsideScopeBox: row.outside_scope_box }),
    ...(row.recoverable_vat_basis_points === null
      ? {}
      : { recoverableVatBasisPoints: row.recoverable_vat_basis_points }),
  };
}

async function initialize(): Promise<void> {
  if (!supabase) {
    app.hidden = false;
    requiredElement<HTMLElement>("#workspace-identity").textContent =
      "Local preview — data stays in this browser.";
    requiredElement<HTMLElement>("#results-storage-label").textContent =
      "Saved in this browser";
    initializeForms();
    if (!savedStateInvalid) {
      setStatus("Local preview mode. Configure Supabase to enable account sign-in and shared pub storage.");
    }
    render();
    return;
  }

  try {
    const { data, error } = await supabase.auth.getUser();
    if (error) throw error;
    if (!data.user) {
      window.location.replace("login.html");
      return;
    }
    activeUser = data.user;
    pubChoices = await listUserPubs(supabase, data.user);
    if (!pubChoices.length) {
      window.location.replace("company-settings.html");
      return;
    }

    const choiceLabel = requiredElement<HTMLElement>("#pub-choice-label");
    const choice = requiredElement<HTMLSelectElement>("#pub-choice");
    choiceLabel.hidden = false;
    choice.replaceChildren(
      ...pubChoices.map((pub) => {
        const option = document.createElement("option");
        option.value = pub.id;
        option.textContent = `${pub.name} (${pub.role})`;
        return option;
      }),
    );
    choice.addEventListener("change", () => {
      void selectPub(choice.value);
    });
    requiredElement<HTMLButtonElement>("#sign-out").hidden = false;
    requiredElement<HTMLButtonElement>("#sign-out").addEventListener("click", async () => {
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) {
        setStatus(`Could not sign out: ${signOutError.message}`, true);
        return;
      }
      window.location.replace("login.html");
    });
    initializeForms();
    await selectPub(pubChoices[0].id);
    showHmrcCallbackStatus();
  } catch (error) {
    app.hidden = false;
    setStatus(
      error instanceof Error ? `Could not load the pub workspace: ${error.message}` : "Could not load the pub workspace.",
      true,
    );
    activeContext = { ...activeContext, role: "member" };
    setFinanceControls(false);
    updateHmrcControls(activeContext.role);
    initializeForms();
  }
}

async function selectPub(pubId: string): Promise<void> {
  if (!supabase || !activeUser) return;
  const pub = pubChoices.find((choice) => choice.id === pubId);
  if (!pub) {
    setStatus("The selected pub is not available to this account.", true);
    return;
  }
  activeContext = { userId: activeUser.id, pubId: pub.id, role: pub.role };
  state = emptyState();
  setFinanceControls(canUseFinance(pub.role));
  updateHmrcControls(pub.role);
  requiredElement<HTMLElement>("#workspace-identity").textContent =
    `Signed in · ${pub.name} · ${pub.role}`;
  requiredElement<HTMLElement>("#results-storage-label").textContent =
    "Stored under this pub";
  app.hidden = false;
  setStatus("Loading this pub’s test workspace…");
  try {
    state = mapRemoteWorkspace(await loadTrialWorkspace(supabase, pub.id));
    render();
    setStatus("Workspace loaded. Imported CSV files are compared in memory and are not stored.");
  } catch (error) {
    setStatus(
      error instanceof Error ? `Could not load this pub’s data: ${error.message}` : "Could not load this pub’s data.",
      true,
    );
  }
}

function canUseFinance(role: PubContext["role"]): boolean {
  return ["owner", "admin", "manager", "finance"].includes(role);
}

function canUsePayroll(role: PubContext["role"]): boolean {
  return ["owner", "admin", "manager", "payroll"].includes(role);
}

function updateHmrcControls(role: PubContext["role"]): void {
  const vatButton = requiredElement<HTMLButtonElement>("#hmrc-vat-connect");
  const payeButton = requiredElement<HTMLButtonElement>("#hmrc-paye-connect");
  const payrollButton = requiredElement<HTMLButtonElement>("#run-payroll-reconciliation");
  vatButton.hidden = !supabase || !canUseFinance(role);
  payeButton.hidden = !supabase || !canUsePayroll(role);
  payrollButton.hidden = !canUsePayroll(role);
}

function showHmrcCallbackStatus(): void {
  const query = new URLSearchParams(window.location.search);
  const result = query.get("hmrcConnection");
  const serviceArea = query.get("serviceArea");
  if (result === "connected" && (serviceArea === "vat" || serviceArea === "paye")) {
    setStatus(`HMRC ${serviceArea.toUpperCase()} sandbox authorisation completed. No return or payroll data was submitted.`);
  } else if (result === "failed") {
    setStatus("HMRC sandbox authorisation did not complete. No return or payroll data was submitted.", true);
  } else {
    return;
  }
  window.history.replaceState(null, "", window.location.pathname);
}

function setFinanceControls(enabled: boolean): void {
  for (const selector of [
    "#trial-entry-form",
    "#trial-feedback-form",
    "#vat-transaction-form",
    "#run-vat-reconciliation",
    "#reset-trial",
  ]) {
    const element = document.querySelector<HTMLFormElement | HTMLButtonElement>(selector);
    if (element) element.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>(
      "input, select, button",
    ).forEach((control) => {
      control.disabled = !enabled;
    });
    if (element instanceof HTMLButtonElement) element.disabled = !enabled;
  }
}

function initializeForms(): void {
  const today = localDateValue();
  requiredElement<HTMLInputElement>("#trial-entry-form [name=date]").value = today;
  requiredElement<HTMLInputElement>("#vat-transaction-form [name=taxPointDate]").value = today;
  requiredElement<HTMLInputElement>("#vat-period-start").value = `${today.slice(0, 7)}-01`;
  requiredElement<HTMLInputElement>("#vat-period-end").value = today;
  updateVatTreatmentFields();

  requiredElement<HTMLSelectElement>("#vat-transaction-form [name=kind]")
    .addEventListener("change", updateVatTreatmentFields);
  requiredElement<HTMLButtonElement>("#hmrc-vat-connect")
    .addEventListener("click", () => void startHmrcAuthorization("vat"));
  requiredElement<HTMLButtonElement>("#hmrc-paye-connect")
    .addEventListener("click", () => void startHmrcAuthorization("paye"));
  entryForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void submitTrialEntry();
  });
  feedbackForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void submitFeedback();
  });
  vatForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void submitVatTransaction();
  });
  requiredElement<HTMLButtonElement>("#run-payroll-reconciliation")
    .addEventListener("click", () => void runPayrollReconciliation());
  requiredElement<HTMLButtonElement>("#run-vat-reconciliation")
    .addEventListener("click", () => void runVatReconciliation());
  requiredElement<HTMLButtonElement>("#export-trial")
    .addEventListener("click", exportTrialData);
  requiredElement<HTMLButtonElement>("#reset-trial")
    .addEventListener("click", () => void resetTrialData());
}

async function startHmrcAuthorization(serviceArea: "vat" | "paye"): Promise<void> {
  if (!supabase) {
    setStatus("Supabase must be configured before HMRC sandbox authorisation can start.", true);
    return;
  }
  try {
    if (serviceArea === "vat") assertFinanceRole(activeContext);
    else assertPayrollRole(activeContext);
    setStatus(`Starting HMRC ${serviceArea.toUpperCase()} sandbox authorisation…`);
    const { data, error } = await supabase.functions.invoke("hmrc-oauth", {
      body: { pubId: activeContext.pubId, serviceArea },
    });
    if (error) throw error;
    if (!isRecord(data) || typeof data.authorizationUrl !== "string") {
      throw new Error("The HMRC authorisation service returned an invalid response.");
    }
    const authorizationUrl = new URL(data.authorizationUrl);
    if (
      authorizationUrl.origin !== "https://test-www.tax.service.gov.uk" ||
      authorizationUrl.pathname !== "/oauth/authorize"
    ) {
      throw new Error("The authorisation service did not return the HMRC sandbox URL.");
    }
    window.location.assign(authorizationUrl);
  } catch (error) {
    setStatus(
      error instanceof Error ? `Could not start HMRC sandbox authorisation: ${error.message}` : "Could not start HMRC sandbox authorisation.",
      true,
    );
  }
}

async function submitTrialEntry(): Promise<void> {
  const form = new FormData(entryForm);
  const reference = String(form.get("reference") ?? "").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$/.test(reference)) {
    setStatus("Use a coded reference with letters, numbers, hyphens or underscores only.", true);
    return;
  }
  if (state.entries.some((entry) => entry.reference.toLowerCase() === reference.toLowerCase())) {
    setStatus("That test reference is already in use.", true);
    return;
  }

  try {
    const otherToolAmount = String(form.get("otherToolAmount") ?? "").trim();
    const type = String(form.get("type") ?? "");
    const paymentMethod = String(form.get("paymentMethod") ?? "");
    if (!isEntryType(type) || !isPaymentMethod(paymentMethod)) {
      throw new RangeError("Choose a valid entry type and payment method.");
    }
    const entry: TrialEntry = {
      reference,
      date: String(form.get("date") ?? ""),
      category: String(form.get("category") ?? ""),
      type,
      paymentMethod,
      workspaceAmountPence: parsePence(String(form.get("workspaceAmount") ?? ""), "Workspace amount"),
      otherToolAmountPence: otherToolAmount
        ? parsePence(otherToolAmount, "Other-tool amount")
        : null,
      createdAt: new Date().toISOString(),
    };
    if (supabase && activeUser) {
      await insertTrialEntry(supabase, activeContext.pubId, activeUser.id, {
        reference: entry.reference,
        entry_date: entry.date,
        category: entry.category,
        entry_type: entry.type,
        payment_method: entry.paymentMethod,
        workspace_amount_pence: entry.workspaceAmountPence,
        other_tool_amount_pence: entry.otherToolAmountPence,
      });
      await selectPub(activeContext.pubId);
    } else {
      state.entries.push(entry);
      if (!saveLocalState()) {
        state.entries.pop();
        return;
      }
      render();
      setStatus("Test entry saved in this browser.");
    }
    entryForm.reset();
    requiredElement<HTMLInputElement>("#trial-entry-form [name=date]").value = localDateValue();
    requiredElement<HTMLInputElement>("#trial-entry-form [name=reference]").focus();
  } catch (error) {
    setStatus(error instanceof Error ? `Could not save the test entry: ${error.message}` : "Could not save the test entry.", true);
  }
}

async function submitFeedback(): Promise<void> {
  const form = new FormData(feedbackForm);
  const feedback: TrialFeedback = {
    area: String(form.get("area") ?? ""),
    outcome: String(form.get("outcome") ?? ""),
    ease: Number(form.get("ease")),
    createdAt: new Date().toISOString(),
  };
  try {
    if (supabase && activeUser) {
      await insertTrialFeedback(supabase, activeContext.pubId, activeUser.id, {
        area: feedback.area,
        outcome: feedback.outcome,
        ease: feedback.ease,
      });
      await selectPub(activeContext.pubId);
    } else {
      state.feedback.push(feedback);
      if (!saveLocalState()) {
        state.feedback.pop();
        return;
      }
      render();
      setStatus("Feedback saved in this browser.");
    }
    feedbackForm.reset();
  } catch (error) {
    setStatus(error instanceof Error ? `Could not save feedback: ${error.message}` : "Could not save feedback.", true);
  }
}

function updateVatTreatmentFields(): void {
  const kind = requiredElement<HTMLSelectElement>("#vat-transaction-form [name=kind]").value;
  const recoverabilityLabel = requiredElement<HTMLElement>("#vat-recoverability-label");
  const outsideScopeLabel = requiredElement<HTMLElement>("#outside-scope-box-label");
  const outsideScopeChoice = requiredElement<HTMLSelectElement>("#vat-transaction-form [name=outsideScopeBox]");
  const recoverability = requiredElement<HTMLInputElement>("#vat-transaction-form [name=recoverableVat]");
  const rate = requiredElement<HTMLInputElement>("#vat-transaction-form [name=vatRate]");
  const zeroRated = kind === "eu-dispatch" || kind === "outside-scope";
  recoverabilityLabel.hidden = kind !== "purchase" && kind !== "eu-acquisition";
  recoverability.required = !recoverabilityLabel.hidden;
  outsideScopeLabel.hidden = kind !== "outside-scope";
  outsideScopeChoice.required = !outsideScopeLabel.hidden;
  rate.disabled = zeroRated;
  if (zeroRated) rate.value = "0";
  else if (rate.value === "0") rate.value = "20";
}

function isVatKind(value: string): value is VatTransactionKind {
  return [
    "sale",
    "purchase",
    "eu-acquisition",
    "eu-dispatch",
    "outside-scope",
  ].includes(value);
}

function isOutsideScopeBox(value: string): value is "box6" | "box7" | "exclude" {
  return value === "box6" || value === "box7" || value === "exclude";
}

async function submitVatTransaction(): Promise<void> {
  const form = new FormData(vatForm);
  const transactionId = String(form.get("transactionId") ?? "").trim();
  const taxPointDate = String(form.get("taxPointDate") ?? "");
  const kindValue = String(form.get("kind") ?? "");
  if (!isVatKind(kindValue)) {
    setStatus("Choose a supported VAT transaction treatment.", true);
    return;
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(transactionId)) {
    setStatus("Use a coded VAT reference with letters, numbers, hyphens or underscores.", true);
    return;
  }
  if (state.vatTransactions.some((item) => item.transactionId.toLowerCase() === transactionId.toLowerCase())) {
    setStatus("That VAT transaction reference is already in use.", true);
    return;
  }

  try {
    const rate = Number(requiredElement<HTMLInputElement>("#vat-transaction-form [name=vatRate]").value);
    const recoverableInput = requiredElement<HTMLInputElement>("#vat-transaction-form [name=recoverableVat]");
    const amountBasisValue = String(form.get("amountBasis") ?? "");
    if (!isAmountBasis(amountBasisValue)) {
      throw new RangeError("Choose whether the VAT amount includes VAT.");
    }
    const vatRateBasisPoints = Math.round(rate * 100);
    if (!Number.isFinite(rate) || vatRateBasisPoints < 0 || vatRateBasisPoints > 10000) {
      throw new RangeError("VAT rate must be between 0% and 100%.");
    }
    const recoverableRate = Number(recoverableInput.value);
    const recoverableVatBasisPoints = Math.round(recoverableRate * 100);
    if (
      (kindValue === "purchase" || kindValue === "eu-acquisition") &&
      (!Number.isFinite(recoverableRate) ||
        recoverableVatBasisPoints < 0 ||
        recoverableVatBasisPoints > 10000)
    ) {
      throw new RangeError("Recoverable VAT must be between 0% and 100%.");
    }
    const outsideScopeBoxValue = String(form.get("outsideScopeBox") ?? "");
    let validOutsideScopeBox: VatDraft["outsideScopeBox"];
    if (kindValue === "outside-scope") {
      if (!isOutsideScopeBox(outsideScopeBoxValue)) {
        throw new RangeError("Choose whether the outside-scope value belongs in Box 6, Box 7, or neither.");
      }
      validOutsideScopeBox = outsideScopeBoxValue;
    }
    const transaction: VatDraft = {
      transactionId,
      taxPointDate,
      kind: kindValue,
      amountPence: parsePence(String(form.get("amount") ?? ""), "VAT amount"),
      amountBasis: amountBasisValue,
      vatRateBasisPoints,
      ...(validOutsideScopeBox === undefined
        ? {}
        : { outsideScopeBox: validOutsideScopeBox }),
      ...((kindValue === "purchase" || kindValue === "eu-acquisition")
        ? { recoverableVatBasisPoints }
        : {}),
    };
    if (supabase && activeUser) {
      await insertVatTransaction(supabase, activeContext.pubId, activeUser.id, {
        transaction_id: transaction.transactionId,
        tax_point_date: transaction.taxPointDate,
        kind: transaction.kind,
        amount_pence: transaction.amountPence,
        amount_basis: transaction.amountBasis,
        vat_rate_basis_points: transaction.vatRateBasisPoints,
        outside_scope_box: transaction.outsideScopeBox ?? null,
        recoverable_vat_basis_points: transaction.recoverableVatBasisPoints ?? null,
      });
      await selectPub(activeContext.pubId);
    } else {
      state.vatTransactions.push(transaction);
      if (!saveLocalState()) {
        state.vatTransactions.pop();
        return;
      }
      render();
      setStatus("VAT test transaction saved in this browser.");
    }
    vatForm.reset();
    requiredElement<HTMLInputElement>("#vat-transaction-form [name=taxPointDate]").value = localDateValue();
    updateVatTreatmentFields();
  } catch (error) {
    setStatus(error instanceof Error ? `Could not save the VAT transaction: ${error.message}` : "Could not save the VAT transaction.", true);
  }
}

async function readCsv(selector: string, label: string): Promise<string> {
  const input = requiredElement<HTMLInputElement>(selector);
  const file = input.files?.[0];
  if (!file) throw new RangeError(`Choose a ${label} CSV file.`);
  if (file.size > 5_000_000) throw new RangeError(`${label} CSV cannot exceed 5 MB.`);
  return file.text();
}

async function runPayrollReconciliation(): Promise<void> {
  try {
    assertPayrollRole(activeContext);
    const source = parsePayrollCsv(
      await readCsv("#payroll-source-csv", "approved-tool payroll"),
      activeContext.pubId,
    );
    const shadow = parsePayrollCsv(
      await readCsv("#payroll-shadow-csv", "shadow payroll"),
      activeContext.pubId,
    );
    const report = reconcilePayrollRows(activeContext, source, shadow);
    requiredElement<HTMLElement>("#payroll-report").innerHTML =
      renderPayrollReport(report);
    setStatus("Payroll CSVs compared in memory. The imported files were not saved.");
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Payroll reconciliation failed.", true);
  }
}

async function runVatReconciliation(): Promise<void> {
  try {
    assertFinanceRole(activeContext);
    const startDate = requiredElement<HTMLInputElement>("#vat-period-start").value;
    const endDate = requiredElement<HTMLInputElement>("#vat-period-end").value;
    const calculated = calculateStandardVatReturn(
      activeContext,
      { startDate, endDate },
      state.vatTransactions.map((transaction) => ({
        ...transaction,
        pubId: activeContext.pubId,
      })),
    );
    const imported = parseVatCsv(
      await readCsv("#vat-source-csv", "approved-tool VAT"),
      activeContext.pubId,
    );
    const source = imported.filter((row) => row.periodEnd === endDate);
    if (source.length !== 1) {
      throw new RangeError("The approved-tool VAT CSV must contain exactly one row for this period end.");
    }
    const report = reconcileVat(activeContext, source, [calculated]);
    requiredElement<HTMLElement>("#vat-report").innerHTML =
      renderVatReport(calculated.boxes, report);
    setStatus("VAT figures calculated and compared in memory. The imported CSV was not saved.");
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "VAT calculation failed.", true);
  }
}

function renderPayrollReport(
  report: ReconciliationReport<PayrollMetric>,
): string {
  const metrics = [
    ["grossPayPence", "Gross pay"],
    ["incomeTaxPence", "Tax"],
    ["employeeNiPence", "Employee NI"],
    ["employerNiPence", "Employer NI"],
    ["netPayPence", "Net pay"],
  ] as const;
  const rows = report.rows.map((row) => {
    const [reference, periodEnd] = [row.dimensions.employeeReference, row.dimensions.periodEnd];
    const discrepancies = metrics
      .filter(([key]) => row.metrics[key].variancePence !== 0)
      .map(([key, title]) => `${title}: ${row.metrics[key].reason}`);
    const detailRow = discrepancies.length
      ? `<tr><td class="trial-reason" colspan="8">${escapeHtml(discrepancies.join(" · "))}</td></tr>`
      : "";
    return `<tr><td>${escapeHtml(reference)}</td><td>${escapeHtml(periodEnd)}</td><td>${escapeHtml(row.status)}</td>${metrics.map(([key]) => `<td>${formatComparison(row.metrics[key].sourcePence, row.metrics[key].shadowPence, row.metrics[key].variancePence)}</td>`).join("")}</tr>${detailRow}`;
  }).join("");
  const totals = `<tr class="trial-total-row"><th colspan="3">Totals</th>${metrics.map(([key]) => `<td>${formatComparison(report.totals[key].sourcePence, report.totals[key].shadowPence, report.totals[key].variancePence)}</td>`).join("")}</tr>`;
  return `<p class="trial-help">Each metric shows shadow / approved-tool / variance. Differences and unmatched rows include checks to investigate, not a proven cause.</p><div class="table-wrap"><table class="data-table trial-table"><thead><tr><th>Reference</th><th>Period end</th><th>Status</th>${metrics.map(([, title]) => `<th>${title}<br><small>shadow / approved / variance</small></th>`).join("")}</tr></thead><tbody>${rows}${totals}</tbody></table></div>`;
}

function renderVatReport(
  boxes: Record<(typeof VAT_BOX_KEYS)[number], number>,
  report: ReconciliationReport<VatMetric>,
): string {
  return `<div class="table-wrap"><table class="data-table trial-table"><thead><tr><th>Box</th><th>Calculated</th><th>Approved tool</th><th>Variance</th><th>Status</th></tr></thead><tbody>${VAT_BOX_KEYS.map((box) => {
    const metric = report.totals[box];
    return `<tr><td>${box.replace("box", "Box ")}</td><td>${formatPence(boxes[box])}</td><td>${formatPence(metric.sourcePence ?? 0)}</td><td>${formatPence(metric.variancePence ?? 0)}</td><td>${escapeHtml(metric.reason)}</td></tr>`;
  }).join("")}</tbody></table></div>`;
}

function formatComparison(
  source: number | null,
  shadow: number | null,
  variance: number | null,
): string {
  return source === null || shadow === null || variance === null
    ? "No match"
    : `${formatPence(shadow)} / ${formatPence(source)} / ${formatPence(variance)}`;
}

function render(): void {
  const compared = state.entries.filter((entry) => entry.otherToolAmountPence !== null);
  const workspaceTotal = compared.reduce((total, entry) => total + entry.workspaceAmountPence, 0);
  const otherToolTotal = compared.reduce((total, entry) => total + (entry.otherToolAmountPence ?? 0), 0);
  const difference = workspaceTotal - otherToolTotal;

  requiredElement<HTMLElement>("#entry-count").textContent = String(state.entries.length);
  requiredElement<HTMLElement>("#workspace-total").textContent = formatPence(workspaceTotal);
  requiredElement<HTMLElement>("#approved-total").textContent =
    compared.length ? formatPence(otherToolTotal) : "—";
  const differenceElement = requiredElement<HTMLElement>("#total-difference");
  differenceElement.textContent = compared.length ? formatPence(difference) : "—";
  differenceElement.classList.toggle("positive", compared.length > 0 && difference > 0);
  differenceElement.classList.toggle("negative", compared.length > 0 && difference < 0);

  const entryRows = requiredElement<HTMLElement>("#trial-entry-rows");
  entryRows.innerHTML = state.entries.length
    ? state.entries.map((entry) => {
      const variance = entry.otherToolAmountPence === null
        ? null
        : entry.workspaceAmountPence - entry.otherToolAmountPence;
      const differenceClass = variance !== null && variance > 0
        ? "positive"
        : variance !== null && variance < 0
          ? "negative"
          : "";
      return `<tr><td>${escapeHtml(new Date(`${entry.date}T00:00:00`).toLocaleDateString("en-GB"))}</td><td>${escapeHtml(entry.reference)}</td><td>${escapeHtml(entry.category)} · ${escapeHtml(entry.paymentMethod)} (${escapeHtml(entry.type)})</td><td>${formatPence(entry.workspaceAmountPence)}</td><td>${entry.otherToolAmountPence === null ? "—" : formatPence(entry.otherToolAmountPence)}</td><td class="${differenceClass}">${variance === null ? "—" : formatPence(variance)}</td></tr>`;
    }).join("")
    : `<tr><td colspan="6" class="trial-empty">No test entries yet.</td></tr>`;

  requiredElement<HTMLElement>("#trial-feedback-rows").innerHTML =
    state.feedback.length
      ? state.feedback.slice().reverse().map((item) => `<div class="trial-feedback-row"><strong>${escapeHtml(item.area)}</strong><span>${escapeHtml(item.outcome)}</span><span>Ease: ${escapeHtml(item.ease)}/5</span><time>${escapeHtml(new Date(item.createdAt).toLocaleString("en-GB"))}</time></div>`).join("")
      : `<p class="trial-empty">No feedback saved yet.</p>`;
  requiredElement<HTMLElement>("#vat-transaction-rows").innerHTML =
    state.vatTransactions.length
      ? state.vatTransactions.map((transaction) => `<tr><td>${escapeHtml(transaction.taxPointDate)}</td><td>${escapeHtml(transaction.transactionId)}</td><td>${escapeHtml(transaction.kind)}</td><td>${formatPence(transaction.amountPence)}</td><td>${(transaction.vatRateBasisPoints / 100).toFixed(2)}%</td><td></td></tr>`).join("")
      : `<tr><td colspan="6" class="trial-empty">No VAT inputs yet.</td></tr>`;
}

function csvCell(value: unknown): string {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

function exportTrialData(): void {
  const rows: unknown[][] = [[
    "record_type",
    "timestamp",
    "reference",
    "date",
    "category",
    "entry_type",
    "payment_method",
    "workspace_amount_gbp",
    "other_tool_amount_gbp",
    "difference_gbp",
    "feedback_area",
    "feedback_outcome",
    "ease_rating",
    "vat_treatment",
    "vat_rate_percent",
  ]];
  state.entries.forEach((entry) => rows.push([
    "entry", entry.createdAt, entry.reference, entry.date, entry.category,
    entry.type, entry.paymentMethod, entry.workspaceAmountPence / 100,
    entry.otherToolAmountPence === null ? "" : entry.otherToolAmountPence / 100,
    entry.otherToolAmountPence === null
      ? ""
      : (entry.workspaceAmountPence - entry.otherToolAmountPence) / 100,
    "", "", "", "", "",
  ]));
  state.feedback.forEach((item) => rows.push([
    "feedback", item.createdAt, "", "", "", "", "", "", "", "",
    item.area, item.outcome, item.ease, "", "",
  ]));
  state.vatTransactions.forEach((item) => rows.push([
    "vat_transaction", "", item.transactionId, item.taxPointDate, "", "", "",
    item.amountPence / 100, "", "", "", "", "", item.kind,
    item.vatRateBasisPoints / 100,
  ]));
  const csv = `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}`;
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const download = document.createElement("a");
  download.href = url;
  download.download = "taproom-anonymised-test-results.csv";
  document.body.appendChild(download);
  download.click();
  download.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function resetTrialData(): Promise<void> {
  if (
    !state.entries.length &&
    !state.feedback.length &&
    !state.vatTransactions.length &&
    !savedStateInvalid
  ) return;
  if (!window.confirm("Clear all company test entries, VAT inputs and feedback for this pub?")) return;
  try {
    if (supabase) {
      await clearTrialWorkspace(supabase, activeContext.pubId);
      await selectPub(activeContext.pubId);
    } else {
      state = emptyState();
      if (!saveLocalState()) return;
      render();
    }
    setStatus("Test data cleared for this pub.");
  } catch (error) {
    setStatus(error instanceof Error ? `Could not clear the test workspace: ${error.message}` : "Could not clear the test workspace.", true);
  }
}

void initialize();
