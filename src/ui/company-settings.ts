import type { PubRole } from "../domain/pub-context.js";
import {
  createPubWorkspace,
  listUserPubs,
  loadPubDocumentProfile,
  savePubDocumentProfile,
  type PubChoice,
  type PubDocumentProfile,
} from "../supabase/trial-store.js";
import { getSupabaseClient, isSupabaseConfigured } from "../supabase/client.js";

type FormControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const app = requiredElement<HTMLElement>("#settings-app");
const form = requiredElement<HTMLFormElement>("#company-settings-form");
const status = requiredElement<HTMLElement>("#settings-status");
const supabase = isSupabaseConfigured ? getSupabaseClient() : null;
const invoicePreview = requiredElement<HTMLElement>("#invoice-preview");
const payslipPreview = requiredElement<HTMLElement>("#payslip-preview");
const saveButton = requiredElement<HTMLButtonElement>("#save-company-settings");
let activePubId: string | null = null;
let activeRole: PubRole | null = null;
let pubChoices: PubChoice[] = [];

function requiredElement<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`The company settings page is missing ${selector}.`);
  return element;
}

function field<T extends FormControl = FormControl>(name: string): T {
  const element = form.querySelector<T>(`[name="${name}"]`);
  if (!element) throw new Error(`The company settings form is missing ${name}.`);
  return element;
}

function setStatus(message: string, isError = false): void {
  status.textContent = message;
  status.classList.toggle("error", isError);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character] ?? character);
}

function formatAddress(value: string): string {
  return escapeHtml(value.trim() || "Company address").replace(/\r?\n/g, "<br>");
}

function profileFromForm(): PubDocumentProfile {
  const template = (value: string): "classic" | "modern" =>
    value === "modern" ? "modern" : "classic";
  return {
    legalName: field<HTMLInputElement>("legalName").value.trim(),
    vatRegistrationNumber: field<HTMLInputElement>("vatRegistrationNumber").value.trim(),
    payeReference: field<HTMLInputElement>("payeReference").value.trim(),
    settings: {
      trading_name: field<HTMLInputElement>("tradingName").value.trim() || null,
      business_address: field<HTMLTextAreaElement>("businessAddress").value.trim(),
      contact_email: field<HTMLInputElement>("contactEmail").value.trim(),
      contact_phone: field<HTMLInputElement>("contactPhone").value.trim(),
      website: field<HTMLInputElement>("website").value.trim(),
      invoice_prefix: field<HTMLInputElement>("invoicePrefix").value.trim(),
      catering_invoices_enabled: field<HTMLInputElement>("cateringInvoicesEnabled").checked,
      invoice_template: template(field<HTMLSelectElement>("invoiceTemplate").value),
      invoice_brand_color: field<HTMLInputElement>("invoiceBrandColor").value,
      payslip_template: template(field<HTMLSelectElement>("payslipTemplate").value),
      payslip_brand_color: field<HTMLInputElement>("payslipBrandColor").value,
    },
  };
}

function fillForm(profile: PubDocumentProfile): void {
  field<HTMLInputElement>("legalName").value = profile.legalName;
  field<HTMLInputElement>("vatRegistrationNumber").value = profile.vatRegistrationNumber;
  field<HTMLInputElement>("payeReference").value = profile.payeReference;
  field<HTMLInputElement>("tradingName").value = profile.settings.trading_name ?? "";
  field<HTMLTextAreaElement>("businessAddress").value = profile.settings.business_address;
  field<HTMLInputElement>("contactEmail").value = profile.settings.contact_email;
  field<HTMLInputElement>("contactPhone").value = profile.settings.contact_phone;
  field<HTMLInputElement>("website").value = profile.settings.website;
  field<HTMLInputElement>("invoicePrefix").value = profile.settings.invoice_prefix;
  field<HTMLInputElement>("cateringInvoicesEnabled").checked =
    profile.settings.catering_invoices_enabled;
  field<HTMLSelectElement>("invoiceTemplate").value = profile.settings.invoice_template;
  field<HTMLInputElement>("invoiceBrandColor").value = profile.settings.invoice_brand_color;
  field<HTMLSelectElement>("payslipTemplate").value = profile.settings.payslip_template;
  field<HTMLInputElement>("payslipBrandColor").value = profile.settings.payslip_brand_color;
  renderPreviews();
}

function setFormEnabled(enabled: boolean): void {
  form.querySelectorAll<FormControl>("input, select, textarea").forEach((control) => {
    control.disabled = !enabled;
  });
  saveButton.disabled = !enabled;
}

function renderPreviews(): void {
  const profile = profileFromForm();
  const companyName = escapeHtml(
    profile.settings.trading_name?.trim() || profile.legalName || "Your company name",
  );
  const address = formatAddress(profile.settings.business_address);
  const email = escapeHtml(profile.settings.contact_email || "hello@example.co.uk");
  const phone = escapeHtml(profile.settings.contact_phone || "Contact phone");
  const website = profile.settings.website
    ? `<p>${escapeHtml(profile.settings.website)}</p>`
    : "";
  const vatNumber = profile.vatRegistrationNumber
    ? `<p>VAT registration: ${escapeHtml(profile.vatRegistrationNumber)}</p>`
    : "";
  const invoiceClass = profile.settings.invoice_template === "modern" ? "modern" : "classic";
  const payslipClass = profile.settings.payslip_template === "modern" ? "modern" : "classic";
  const invoiceColor = /^#[0-9a-f]{6}$/i.test(profile.settings.invoice_brand_color)
    ? profile.settings.invoice_brand_color
    : "#2c6849";
  const payslipColor = /^#[0-9a-f]{6}$/i.test(profile.settings.payslip_brand_color)
    ? profile.settings.payslip_brand_color
    : "#2c6849";
  const isCatering = profile.settings.catering_invoices_enabled;
  const invoiceTitle = isCatering ? "Catering services invoice" : "Sales invoice";
  const prefix = escapeHtml(profile.settings.invoice_prefix || "INV");

  invoicePreview.className = `print-document ${invoiceClass}`;
  invoicePreview.style.setProperty("--document-accent", invoiceColor);
  invoicePreview.innerHTML = `
    <div class="document-brand"><strong>${companyName}</strong><span>${invoiceTitle}</span></div>
    <p class="document-sample-label">ILLUSTRATIVE PREVIEW · NOT A REAL INVOICE</p>
    <div class="document-company-details"><p>${address}</p><p>${email} · ${phone}</p>${website}${vatNumber}</div>
    <div class="document-meta"><span>Invoice number<br><strong>${prefix}-0001</strong></span><span>Invoice date<br><strong>Sample date</strong></span></div>
    <div class="document-line document-line-heading"><span>Description</span><span>Amount</span></div>
    <div class="document-line"><span>${isCatering ? "Sample event catering service" : "Sample pub sale"}</span><strong>£250.00</strong></div>
    <div class="document-total"><span>Sample total</span><strong>£250.00</strong></div>
    <p class="document-footer">Example only. Not a tax invoice, payment request, or accounting record.</p>`;

  const payeReference = profile.payeReference
    ? `<p>Employer PAYE reference: ${escapeHtml(profile.payeReference)}</p>`
    : "";
  payslipPreview.className = `print-document ${payslipClass}`;
  payslipPreview.style.setProperty("--document-accent", payslipColor);
  payslipPreview.innerHTML = `
    <div class="document-brand"><strong>${companyName}</strong><span>Employee payslip</span></div>
    <p class="document-sample-label">ILLUSTRATIVE DESIGN PREVIEW · NO PAY CALCULATED</p>
    <div class="document-company-details"><p>${address}</p>${payeReference}</div>
    <div class="document-meta"><span>Employee reference<br><strong>EXAMPLE-001</strong></span><span>Pay period<br><strong>Sample period</strong></span></div>
    <div class="document-line"><span>Hours worked</span><strong>—</strong></div>
    <div class="document-line"><span>Gross pay</span><strong>—</strong></div>
    <div class="document-line"><span>PAYE Income Tax</span><strong>—</strong></div>
    <div class="document-line"><span>Employee National Insurance</span><strong>—</strong></div>
    <div class="document-line"><span>Pension and other deductions</span><strong>—</strong></div>
    <div class="document-total"><span>Net pay</span><strong>—</strong></div>
    <p class="document-footer">Example layout only. No employee data or payroll calculation is included.</p>`;
}

function setSelectedPreview(name: "invoice" | "payslip"): void {
  invoicePreview.hidden = name !== "invoice";
  payslipPreview.hidden = name !== "payslip";
  document.querySelectorAll<HTMLButtonElement>("[data-preview]").forEach((button) => {
    const selected = button.dataset.preview === name;
    button.classList.toggle("selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
}

async function selectPub(pub: PubChoice): Promise<void> {
  if (!supabase) return;
  activePubId = pub.id;
  activeRole = pub.role;
  requiredElement<HTMLElement>("#settings-workspace-identity").textContent =
    `${pub.name} · ${pub.role}`;
  setFormEnabled(pub.role === "owner" || pub.role === "admin");
  if (!saveButton.disabled) {
    saveButton.textContent = "Save company details and designs";
  }
  setStatus("Loading company details…");
  try {
    fillForm(await loadPubDocumentProfile(supabase, pub.id));
    setStatus(
      pub.role === "owner" || pub.role === "admin"
        ? "Edit your company details and save to this pub workspace."
        : "You can preview this pub’s details. Ask an owner or admin to make changes.",
    );
  } catch (error) {
    setStatus(
      error instanceof Error ? `Could not load company details: ${error.message}` : "Could not load company details.",
      true,
    );
  }
}

async function initialize(): Promise<void> {
  app.hidden = false;
  if (!supabase) {
    requiredElement<HTMLElement>("#settings-workspace-identity").textContent =
      "Sign-in is unavailable until Supabase is configured.";
    setFormEnabled(false);
    setStatus("Configure Supabase before creating an account or saving company details.", true);
    return;
  }

  try {
    const { data, error } = await supabase.auth.getUser();
    if (error) throw error;
    if (!data.user) {
      window.location.replace("login.html");
      return;
    }

    const signOutButton = requiredElement<HTMLButtonElement>("#settings-sign-out");
    signOutButton.hidden = false;
    signOutButton.addEventListener("click", async () => {
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) {
        setStatus(`Could not sign out: ${signOutError.message}`, true);
        return;
      }
      window.location.replace("login.html");
    });

    pubChoices = await listUserPubs(supabase, data.user);
    if (pubChoices.length === 0) {
      activePubId = null;
      activeRole = null;
      requiredElement<HTMLElement>("#settings-workspace-identity").textContent =
        "New company workspace";
      fillForm({
        legalName: "",
        vatRegistrationNumber: "",
        payeReference: "",
        settings: {
          trading_name: null,
          business_address: "",
          contact_email: "",
          contact_phone: "",
          website: "",
          invoice_prefix: "INV",
          catering_invoices_enabled: false,
          invoice_template: "classic",
          invoice_brand_color: "#2c6849",
          payslip_template: "classic",
          payslip_brand_color: "#2c6849",
        },
      });
      setFormEnabled(true);
      setStatus("Add your company details to create a private pub workspace.");
      return;
    }

    if (pubChoices.length > 1) {
      const label = requiredElement<HTMLElement>("#settings-pub-choice-label");
      const choice = requiredElement<HTMLSelectElement>("#settings-pub-choice");
      label.hidden = false;
      choice.replaceChildren(
        ...pubChoices.map((pub) => {
          const option = document.createElement("option");
          option.value = pub.id;
          option.textContent = `${pub.name} (${pub.role})`;
          return option;
        }),
      );
      choice.addEventListener("change", () => {
        const selected = pubChoices.find((pub) => pub.id === choice.value);
        if (selected) void selectPub(selected);
      });
    }
    await selectPub(pubChoices[0]);
  } catch (error) {
    setStatus(
      error instanceof Error ? `Could not load your workspace: ${error.message}` : "Could not load your workspace.",
      true,
    );
    setFormEnabled(false);
  }
}

form.addEventListener("input", renderPreviews);
form.addEventListener("change", renderPreviews);
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!form.reportValidity() || !supabase) return;
  const profile = profileFromForm();
  if (!profile.legalName) {
    setStatus("Enter the legal company name.", true);
    return;
  }

  setFormEnabled(false);
  saveButton.textContent = "Saving…";
  setStatus("Saving your company profile and document designs…");
  try {
    if (activePubId) {
      if (activeRole !== "owner" && activeRole !== "admin") {
        throw new Error("Only a pub owner or admin can edit company details.");
      }
      await savePubDocumentProfile(supabase, activePubId, profile);
      setStatus("Company details and document designs saved to this pub.");
    } else {
      const createdPubId = await createPubWorkspace(supabase, profile);
      activePubId = createdPubId;
      activeRole = "owner";
      requiredElement<HTMLElement>("#settings-workspace-identity").textContent =
        "Company workspace created";
      try {
        const { data: userData, error: userError } = await supabase.auth.getUser();
        if (userError) throw userError;
        if (!userData.user) throw new Error("The sign-in expired.");
        pubChoices = await listUserPubs(supabase, userData.user);
      } catch (error) {
        setStatus(
          error instanceof Error
            ? `Workspace created and saved, but its membership could not be refreshed: ${error.message}`
            : "Workspace created and saved, but its membership could not be refreshed.",
          true,
        );
        return;
      }
      const createdPub = pubChoices.find((pub) => pub.id === createdPubId);
      if (!createdPub) {
        setStatus("Workspace created and saved, but its owner membership could not be loaded.", true);
        return;
      }
      await selectPub(createdPub);
      setStatus("Company workspace created and details saved.");
    }
  } catch (error) {
    setStatus(
      error instanceof Error ? `Could not save company details: ${error.message}` : "Could not save company details.",
      true,
    );
  } finally {
    setFormEnabled(activePubId === null || activeRole === "owner" || activeRole === "admin");
    saveButton.textContent = "Save company details and designs";
  }
});

document.querySelectorAll<HTMLButtonElement>("[data-preview]").forEach((button) => {
  button.addEventListener("click", () => {
    const preview = button.dataset.preview;
    if (preview === "invoice" || preview === "payslip") setSelectedPreview(preview);
  });
});

requiredElement<HTMLButtonElement>("#print-document-preview").addEventListener("click", () => {
  const target = invoicePreview.hidden ? payslipPreview : invoicePreview;
  target.classList.add("print-target");
  document.body.classList.add("document-preview-printing");
  try {
    window.print();
  } finally {
    target.classList.remove("print-target");
    document.body.classList.remove("document-preview-printing");
  }
});

setSelectedPreview("invoice");
renderPreviews();
await initialize();
