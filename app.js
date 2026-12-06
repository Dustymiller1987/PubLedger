import { calculatePayrollShadow } from "./src/payroll/engine.ts";

"use strict";

const initialTransactions = [];
const initialStaff = [];

const storageKey = "taproom-ledger-workspace";
const root = document.querySelector("#view-root");
const dialog = document.querySelector("#app-dialog");
const dialogContent = document.querySelector("#dialog-content");
let activeView = "overview";
let transactionFilter = "all";
let transactionSearch = "";

function readSavedState() {
  try {
    const saved = localStorage.getItem(storageKey);
    if (!saved) return { transactions: initialTransactions, staff: initialStaff, business: {} };
    const state = JSON.parse(saved);
    return {
      transactions: Array.isArray(state.transactions) ? state.transactions : initialTransactions,
      staff: Array.isArray(state.staff) ? state.staff : initialStaff,
      business: state.business && typeof state.business === "object" ? state.business : {}
    };
  } catch (error) {
    console.error("Could not read saved Taproom Ledger data.", error);
    return { transactions: initialTransactions, staff: initialStaff, business: {} };
  }
}

const savedState = readSavedState();
const transactions = savedState.transactions;
const staff = savedState.staff;
let business = savedState.business;

const money = (amount) => new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "GBP",
  minimumFractionDigits: 2
}).format(Number(amount) || 0);

function createUuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return "10000000-1000-4000-8000-" + Math.floor(Date.now()).toString().slice(-12).padStart(12, "0");
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function saveState() {
  try {
    localStorage.setItem(storageKey, JSON.stringify({ transactions, staff, business }));
    return true;
  } catch (error) {
    console.error("Could not save Taproom Ledger data in this browser.", error);
    window.alert("Your changes could not be saved in this browser. The browser may be out of storage space.");
    return false;
  }
}

function renderHeading(title, subtitle, action = "") {
  return `
    <div class="page-heading">
      <div>
        <div class="eyebrow">Sunday, 6 December 2026</div>
        <h1>${title}</h1>
        <p class="subtitle">${subtitle}</p>
      </div>
      ${action}
    </div>`;
}

function renderTransactions(rows) {
  if (!rows.length) return `<div class="empty-state">No matching transactions. Try another search or filter.</div>`;
  return rows.map((item) => {
    const meta = [item.category, item.paymentMethod, item.documentType].filter(Boolean).join(" · ");
    const attachment = item.attachmentData
      ? `<a class="attachment-link" href="${escapeHtml(item.attachmentData)}" download="${escapeHtml(item.attachmentName)}">${escapeHtml(item.attachmentName || "View attachment")}</a>`
      : item.attachmentName ? `<span class="attachment-link">${escapeHtml(item.attachmentName)}</span>` : "";
    return `
      <div class="transaction-row">
        <div class="transaction-main">
          <span class="transaction-symbol ${item.type === "expense" ? "expense" : ""}" aria-hidden="true">${item.type === "income" ? "↙" : "↗"}</span>
          <div class="transaction-copy">
            <div class="transaction-description">${escapeHtml(item.description)}</div>
            <div class="transaction-meta">${escapeHtml(meta)}</div>
            ${attachment}
          </div>
        </div>
        <span class="status-chip ${item.status === "Needs review" ? "pending" : ""}">${escapeHtml(item.status)}</span>
        <span class="transaction-amount ${item.type}">${item.type === "income" ? "+" : "−"}${money(item.amount)}</span>
      </div>`;
  }).join("");
}

function sumTransactions(type) {
  return transactions
    .filter((item) => item.type === type)
    .reduce((sum, item) => sum + Number(item.amount || 0), 0);
}

function latestWeekSales() {
  const today = new Date();
  const weekAgo = new Date(today);
  weekAgo.setDate(today.getDate() - 6);
  const start = weekAgo.toISOString().slice(0, 10);
  return transactions
    .filter((item) => item.type === "income" && (!item.isoDate || item.isoDate >= start))
    .reduce((sum, item) => sum + Number(item.amount || 0), 0);
}

function openTransactionDialog(preset = {}) {
  const paymentMethod = preset.paymentMethod || "";
  const documentType = preset.documentType || "";
  const isPayment = Boolean(paymentMethod);
  const heading = paymentMethod ? `Record ${paymentMethod.toLowerCase()} ${paymentMethod === "Cash" ? "takings" : "payment"}` :
    documentType ? `Add ${documentType.toLowerCase()}` : "Record a transaction";
  dialogContent.innerHTML = `
    <h2 class="dialog-heading" id="dialog-title">${heading}</h2>
    <p class="dialog-subtitle">Use fictional or anonymised trial data only; entries are stored in this browser, not secure production storage. Attachments are limited to 1.5 MB each.</p>
    <form class="dialog-form" id="transaction-form">
      <label class="form-label">Entry date<input class="form-field" name="date" type="date" required value="${new Date().toISOString().slice(0, 10)}"></label>
      <label class="form-label">Description<input class="form-field" name="description" maxlength="70" required placeholder="e.g. Weekly fruit and veg"></label>
      <label class="form-label">Category
        <select class="form-field" name="category">
          <option>Bar sales</option><option>Food sales</option><option>Stock</option><option>Utilities</option><option>Supplies</option><option>Other</option>
        </select>
      </label>
      ${isPayment ? `<input type="hidden" name="type" value="income"><input type="hidden" name="paymentMethod" value="${paymentMethod}"><p class="form-hint">${paymentMethod} entry · recorded separately from ${paymentMethod === "Cash" ? "card payments" : "cash takings"}.</p>` : `
      <label class="form-label">Type
        <select class="form-field" name="type"><option value="${documentType ? "expense" : "expense"}">Expense</option><option value="income">Income</option></select>
      </label>`}
      <label class="form-label">Amount (£)<input class="form-field" name="amount" type="number" min="0.01" max="9999999" step="0.01" required placeholder="0.00"></label>
      ${documentType ? `<input type="hidden" name="documentType" value="${documentType}"><label class="form-label">${documentType} file (PDF or image)<input class="form-field" name="attachment" type="file" accept="application/pdf,image/*" required></label>` : `
      <label class="form-label">Attach receipt or invoice (optional, PDF or image)<input class="form-field" name="attachment" type="file" accept="application/pdf,image/*"></label>
      <label class="form-label">Document type
        <select class="form-field" name="documentType"><option value="">No document</option><option>Receipt</option><option>Invoice</option></select>
      </label>`}
      <div class="dialog-actions">
        <button class="secondary-button" type="button" data-action="close-dialog">Cancel</button>
        <button class="primary-button" type="submit">Save entry</button>
      </div>
    </form>`;
  dialog.showModal();
}

function businessName() {
  return business.name || "The Copper Fox";
}

function openBusinessDialog() {
  dialogContent.innerHTML = `
    <h2 class="dialog-heading" id="dialog-title">Business details</h2>
    <p class="dialog-subtitle">Use test details only until secure sign-in and protected storage are deployed. Changes stay in this browser.</p>
    <form class="dialog-form" id="business-form">
      <label class="form-label">Business name<input class="form-field" name="name" maxlength="100" required value="${escapeHtml(business.name || "")}" placeholder="Your business name"></label>
      <label class="form-label">Business address<textarea class="form-field" name="address" maxlength="300" rows="3" placeholder="Street, town, postcode">${escapeHtml(business.address || "")}</textarea></label>
      <label class="form-label">Contact details<input class="form-field" name="contact" maxlength="120" value="${escapeHtml(business.contact || "")}" placeholder="Email or phone (optional)"></label>
      <label class="form-label">Employer reference (optional)<input class="form-field" name="employerReference" maxlength="50" value="${escapeHtml(business.employerReference || "")}"></label>
      <div class="dialog-actions"><button class="secondary-button" type="button" data-action="close-dialog">Cancel</button><button class="primary-button" type="submit">Save business details</button></div>
    </form>`;
  dialog.showModal();
}

function openEmployeeDialog(index = null) {
  const person = index === null ? {} : staff[index];
  dialogContent.innerHTML = `
    <h2 class="dialog-heading" id="dialog-title">${index === null ? "Add team member" : "Edit team member details"}</h2>
    <p class="dialog-subtitle">Use fictional or anonymised details only until secure sign-in and protected storage are deployed.</p>
    <form class="dialog-form" id="employee-form" data-index="${index === null ? "" : index}">
      <label class="form-label">Full name<input class="form-field" name="name" maxlength="100" required value="${escapeHtml(person.name || "")}"></label>
      <label class="form-label">Role<input class="form-field" name="role" maxlength="80" value="${escapeHtml(person.role || "")}"></label>
      <label class="form-label">Home address<textarea class="form-field" name="address" maxlength="300" rows="3">${escapeHtml(person.address || "")}</textarea></label>
      <label class="form-label">Employee reference (optional)<input class="form-field" name="employeeId" maxlength="50" value="${escapeHtml(person.employeeId || "")}"></label>
      <div class="dialog-actions"><button class="secondary-button" type="button" data-action="close-dialog">Cancel</button><button class="primary-button" type="submit">Save details</button></div>
    </form>`;
  dialog.showModal();
}

function openPayDetailsDialog(index) {
  const person = staff[index];
  dialogContent.innerHTML = `
    <h2 class="dialog-heading" id="dialog-title">Calculate payslip</h2>
    <p class="dialog-subtitle">Uses the local 2026/27 shadow calculation. Verify every result with the approved payroll system.</p>
    <form class="dialog-form" id="pay-details-form" data-index="${index}">
      <div class="dialog-actions" style="justify-content:flex-start"></div>
      <label class="form-label">Payment frequency
        <select class="form-field" name="frequency"><option value="monthly" ${person.frequency !== "weekly" ? "selected" : ""}>Monthly</option><option value="weekly" ${person.frequency === "weekly" ? "selected" : ""}>Weekly</option></select>
      </label>
      <label class="form-label">Period number<input class="form-field" name="periodNumber" type="number" min="1" max="52" required value="${Number(person.periodNumber) || 1}"></label>
      <label class="form-label">Period start<input class="form-field" name="startDate" type="date" required value="${person.startDate || "2026-12-01"}"></label>
      <label class="form-label">Period end<input class="form-field" name="endDate" type="date" required value="${person.endDate || "2026-12-31"}"></label>
      <label class="form-label">Pay date<input class="form-field" name="payDate" type="date" required value="${person.payDateIso || "2026-12-31"}"></label>
      <label class="form-label">Ordinary hours<input class="form-field" name="ordinaryHours" type="number" min="0" max="744" step="0.01" required value="${Number(person.ordinaryHours) || 0}"></label>
      <label class="form-label">Ordinary hourly rate (£)<input class="form-field" name="ordinaryRate" type="number" min="0" max="1000" step="0.01" required value="${Number(person.ordinaryRate) || 12.21}"></label>
      <label class="form-label">Overtime hours<input class="form-field" name="overtimeHours" type="number" min="0" max="744" step="0.01" value="${Number(person.overtimeHours) || 0}"></label>
      <label class="form-label">Overtime hourly rate (£)<input class="form-field" name="overtimeRate" type="number" min="0" max="1500" step="0.01" value="${Number(person.overtimeRate) || 18.32}"></label>
      <label class="form-label">Tax code<input class="form-field" name="taxCode" maxlength="12" required value="${escapeHtml(person.taxCode || "1257L")}"></label>
      <label class="form-label">Tax region<select class="form-field" name="taxRegion"><option value="england" ${person.taxRegion !== "scotland" && person.taxRegion !== "wales" && person.taxRegion !== "northern-ireland" ? "selected" : ""}>England</option><option value="wales" ${person.taxRegion === "wales" ? "selected" : ""}>Wales</option><option value="scotland" ${person.taxRegion === "scotland" ? "selected" : ""}>Scotland</option><option value="northern-ireland" ${person.taxRegion === "northern-ireland" ? "selected" : ""}>Northern Ireland</option></select></label>
      <label class="form-label">NI category<select class="form-field" name="niCategory"><option value="A" ${person.niCategory === "A" || !person.niCategory ? "selected" : ""}>A</option><option value="B" ${person.niCategory === "B" ? "selected" : ""}>B</option><option value="C" ${person.niCategory === "C" ? "selected" : ""}>C</option><option value="H" ${person.niCategory === "H" ? "selected" : ""}>H</option><option value="M" ${person.niCategory === "M" ? "selected" : ""}>M</option><option value="Z" ${person.niCategory === "Z" ? "selected" : ""}>Z</option></select></label>
      <label class="form-label">Pension enrolled<select class="form-field" name="pensionEnrolled"><option value="no" ${person.pensionEnrolled ? "" : "selected"}>No</option><option value="yes" ${person.pensionEnrolled ? "selected" : ""}>Yes</option></select></label>
      <label class="form-label">Tronc / tips (£)<input class="form-field" name="tronc" type="number" min="0" max="9999999" step="0.01" value="${Number(person.tronc) || 0}"></label>
      <div class="dialog-actions"><button class="secondary-button" type="button" data-action="close-dialog">Cancel</button><button class="primary-button" type="submit">Calculate payslip</button></div>
    </form>`;
  dialog.showModal();
}

function openPayslipDialog(person) {
  const deductions = Number(person.paye || 0) + Number(person.ni || 0) + Number(person.pension || 0) + Number(person.otherDeductions || 0);
  const net = Number(person.gross || 0) - deductions;
  const addressLines = [person.address, person.employeeId ? `Employee reference: ${person.employeeId}` : ""].filter(Boolean);
  const businessLines = [business.address, business.contact, business.employerReference ? `Employer reference: ${business.employerReference}` : ""].filter(Boolean);
  dialogContent.innerHTML = `
    <div class="payslip-print">
      <h2 class="dialog-heading" id="dialog-title">Payslip preview</h2>
      <div class="dialog-alert">Shadow calculation — not an approved payslip. Verify every amount before any real-world use.</div>
      <div class="payslip-header">
        <p class="payslip-person">${escapeHtml(businessName())}</p>
        ${businessLines.map((line) => `<p class="payslip-detail">${escapeHtml(line)}</p>`).join("")}
        <hr>
        <p class="payslip-person">${escapeHtml(person.name)}${person.role ? ` <span class="role-text">· ${escapeHtml(person.role)}</span>` : ""}</p>
        ${addressLines.map((line) => `<p class="payslip-detail">${escapeHtml(line)}</p>`).join("")}
        <p class="payslip-period">Pay period: ${escapeHtml(person.payPeriod || "Not set")} · Pay date: ${escapeHtml(person.payDate || "Not set")}</p>
      </div>
      <div class="payslip-lines">
        <div class="payslip-line"><span>Gross pay (calculated)</span><strong>${money(person.gross)}</strong></div>
        <div class="payslip-line"><span>PAYE tax (calculated)</span><span>−${money(person.paye)}</span></div>
        <div class="payslip-line"><span>National Insurance (calculated)</span><span>−${money(person.ni)}</span></div>
        <div class="payslip-line"><span>Pension (calculated)</span><span>−${money(person.pension)}</span></div>
        ${Number(person.otherDeductions) ? `<div class="payslip-line"><span>Other deductions (entered)</span><span>−${money(person.otherDeductions)}</span></div>` : ""}
        <div class="payslip-line total"><span>Net pay (gross less entered deductions)</span><span>${money(net)}</span></div>
      </div>
      <p class="dialog-disclaimer">Amounts use the local 2026/27 shadow engine. PAYE rounding, pension eligibility and other payroll rules have not been independently certified.</p>
    </div>
    <div class="dialog-actions no-print">
      <button class="secondary-button" type="button" data-action="close-dialog">Close</button>
      <button class="primary-button" type="button" data-action="print-payslip">Print payslip</button>
    </div>`;
  dialog.showModal();
}

function renderOverview() {
  const sales = sumTransactions("income");
  const expenses = sumTransactions("expense");
  const netPayroll = staff.reduce((sum, person) => sum + Number(person.net || 0), 0);
  const unreviewed = transactions.filter((item) => item.status === "Needs review").length;
  const chart = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => [day, 0]);
  transactions.forEach((item) => {
    if (item.type !== "income" || !item.isoDate) return;
    const date = new Date(`${item.isoDate}T12:00:00`);
    if (Number.isNaN(date.valueOf())) return;
    const index = (date.getDay() + 6) % 7;
    chart[index][1] += Number(item.amount || 0);
  });
  const chartMax = Math.max(...chart.map(([, value]) => value), 1);
  const action = `<div class="heading-actions"><span class="date-pill">◷ &nbsp; 30 Nov – 6 Dec 2026</span><button class="primary-button" data-action="add-transaction"><span class="button-plus">+</span> Add transaction</button></div>`;
  root.innerHTML = `
    ${renderHeading("Good morning, Jamie", `Here’s how ${escapeHtml(businessName())} is doing this week.`, action)}
    <div class="metric-grid">
      <article class="metric-card"><div class="metric-top">Income recorded <span class="metric-icon">↙</span></div><div class="metric-value">${money(sales)}</div><div class="metric-foot">Across recorded entries</div></article>
      <article class="metric-card"><div class="metric-top">Expenses recorded <span class="metric-icon">↗</span></div><div class="metric-value">${money(expenses)}</div><div class="metric-foot">Across recorded entries</div></article>
      <article class="metric-card"><div class="metric-top">Calculated net pay <span class="metric-icon">♙</span></div><div class="metric-value">${money(netPayroll)}</div><div class="metric-foot">${staff.length} team member${staff.length === 1 ? "" : "s"}</div></article>
      <article class="metric-card"><div class="metric-top">Unreviewed items <span class="metric-icon">⌕</span></div><div class="metric-value">${unreviewed}</div><div class="metric-foot">Entries needing review</div></article>
    </div>
    <div class="content-grid">
      <article class="panel">
        <div class="panel-heading"><div><h2>Sales overview</h2><p>Recorded sales by weekday</p></div><span class="chart-legend"><span class="legend-dot"></span> Sales</span></div>
        <div class="chart" role="img" aria-label="Recorded sales bars, Monday to Sunday">
          ${chart.map(([day, value]) => `<div class="chart-column"><div class="chart-bar-wrap"><div class="chart-bar ${day === "Sat" ? "highlight" : ""}" style="height:${value ? Math.max(8, Math.round((value / chartMax) * 100)) : 2}%"></div></div><span class="chart-day">${day}</span></div>`).join("")}
        </div>
        <div class="chart-footnote">Based on recorded entries; figures are not connected to a till or bank feed.</div>
      </article>
      <article class="cash-card">
        <div class="panel-heading"><div><h2>Cash position</h2><p>Example balance snapshot</p></div><span aria-hidden="true">↗</span></div>
        <div class="cash-amount">${money(sales - expenses)}</div>
        <div class="cash-change">Recorded income minus expenses</div>
        <button class="cash-link" data-view="finance">View finance →</button>
      </article>
    </div>
    <div class="lower-grid">
      <article class="panel">
        <div class="section-heading-row"><h2 class="panel-title">Recent transactions</h2><button class="section-link" data-view="finance">See all →</button></div>
        <div class="transaction-list">${renderTransactions(transactions.slice(0, 4))}</div>
      </article>
      <article class="panel">
        <div class="section-heading-row"><h2 class="panel-title">Latest payslips</h2><span class="status-chip pending">Calculated</span></div>
        <div class="mini-payroll"><div><div class="mini-payroll-label">Calculated net pay total</div><div class="mini-payroll-value">${money(netPayroll)}</div></div><span class="mini-payroll-date">${staff.length ? "Review" : "None"}</span></div>
        <p class="payroll-summary-note">${staff.length} team member${staff.length === 1 ? "" : "s"} · shadow calculations only</p>
        <div style="margin-top:14px"><button class="section-link" data-view="payslips">Open payslips →</button></div>
      </article>
    </div>`;
}

function renderFinance() {
  const action = `<div class="heading-actions finance-actions">
    <button class="secondary-button" data-action="record-cash">+ Record cash taken</button>
    <button class="secondary-button" data-action="record-card">+ Record card payment</button>
    <button class="secondary-button" data-action="add-receipt">+ Add receipt</button>
    <button class="primary-button" data-action="add-invoice">+ Add invoice</button>
    <button class="secondary-button" data-action="add-transaction">+ Other transaction</button>
  </div>`;
  const filtered = transactions.filter((item) => {
    const matchesType = transactionFilter === "all" || item.type === transactionFilter;
    const text = `${item.description} ${item.category} ${item.status} ${item.paymentMethod || ""} ${item.documentType || ""}`.toLowerCase();
    return matchesType && text.includes(transactionSearch.toLowerCase());
  });
  root.innerHTML = `
    ${renderHeading("Finance", "Record cash and card income separately, and keep receipts and invoices with entries.", action)}
    <div class="payroll-callout"><span class="banner-icon" aria-hidden="true">i</span><p><strong>Local finance workspace:</strong> entries and attachments are saved in this browser. Keep official figures and supporting records in your approved accounting system.</p></div>
    <article class="transaction-panel">
      <div class="section-heading-row"><h2 class="panel-title">Finance entries</h2><span class="subtitle">${transactions.length} entries, including examples</span></div>
      <div class="toolbar">
        <div class="filter-group" aria-label="Filter finance entries">
          <button class="filter-button ${transactionFilter === "all" ? "selected" : ""}" data-filter="all">All</button>
          <button class="filter-button ${transactionFilter === "income" ? "selected" : ""}" data-filter="income">Income</button>
          <button class="filter-button ${transactionFilter === "expense" ? "selected" : ""}" data-filter="expense">Expenses</button>
        </div>
        <input class="search-field" id="transaction-search" type="search" value="${escapeHtml(transactionSearch)}" placeholder="Search entries" aria-label="Search finance entries">
      </div>
      <div class="transaction-list">${renderTransactions(filtered)}</div>
    </article>
    <div class="payroll-callout"><span class="banner-icon" aria-hidden="true">i</span><p>Receipts and invoices are stored in this browser with a 1.5 MB per-file limit. This workspace does not submit accounts or replace an accounting system.</p></div>`;
}

function renderPayslips() {
  const action = `<div class="heading-actions"><button class="secondary-button" data-action="business-details">Business details</button><button class="primary-button" data-action="add-employee"><span class="button-plus">+</span> Add team member</button></div>`;
  root.innerHTML = `
    ${renderHeading("Payslips", "Add team members and calculate weekly or monthly shadow payslip amounts.", action)}
    <div class="payroll-callout"><span class="banner-icon" aria-hidden="true">!</span><p><strong>2026/27 shadow calculation:</strong> review PAYE, National Insurance and pension assumptions carefully. Independently verify all results before payroll use.</p></div>
    <div class="business-summary"><strong>${escapeHtml(businessName())}</strong><span>${business.address ? escapeHtml(business.address).replace(/\n/g, "<br>") : "Business address not entered"}</span></div>
    <article class="payroll-panel">
      <div class="section-heading-row"><h2 class="panel-title">Team members</h2><span class="status-chip pending">Local records</span></div>
      <p class="table-subtitle">Add team details, then calculate a 2026/27 shadow payslip. Records are saved only in this browser.</p>
      ${staff.length ? `<div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Team member</th><th>Role</th><th>Gross entered</th><th>Net preview</th><th>Actions</th></tr></thead>
          <tbody>${staff.map((person, index) => {
            const net = Number(person.gross || 0) - Number(person.paye || 0) - Number(person.ni || 0) - Number(person.pension || 0) - Number(person.otherDeductions || 0);
            const initials = person.name.split(/\s+/).map((part) => part[0] || "").slice(0, 2).join("").toUpperCase();
            return `<tr>
              <td><span class="employee-cell"><span class="employee-initials">${escapeHtml(initials)}</span><span class="employee-name">${escapeHtml(person.name)}</span></span></td>
              <td class="role-text">${escapeHtml(person.role || "—")}</td>
              <td>${money(person.gross)}</td>
              <td><strong>${money(net)}</strong></td>
              <td><div class="row-actions"><button class="payslip-button" data-employee="${index}">Edit details</button><button class="payslip-button" data-pay-details="${index}">Edit pay</button><button class="payslip-button" data-payslip="${index}">Preview / print</button></div></td>
            </tr>`;
          }).join("")}</tbody>
        </table>
      </div>` : `<div class="empty-state">No team members yet. Add one to start a payslip preview.</div>`}
    </article>
    <div class="payroll-callout"><span class="banner-icon" aria-hidden="true">i</span><p>Print opens your browser’s print dialog; you can choose a printer or save to PDF. Secure storage, payroll validation and compliance checks are not included.</p></div>`;
}

function render() {
  const labels = { overview: "Overview", finance: "Finance", payslips: "Payslips" };
  const initials = businessName().split(/\s+/).map((part) => part[0] || "").slice(0, 2).join("").toUpperCase();
  document.querySelector("#venue-name").textContent = businessName();
  document.querySelector("#breadcrumb-business").textContent = businessName();
  document.querySelector("#venue-avatar").textContent = initials;
  document.querySelector("#breadcrumb-current").textContent = labels[activeView];
  const financeCount = document.querySelector("#finance-count");
  if (financeCount) financeCount.textContent = String(transactions.length);
  document.querySelectorAll(".nav-link").forEach((button) => {
    const selected = button.dataset.view === activeView;
    button.classList.toggle("active", selected);
    if (selected) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  if (activeView === "finance") renderFinance();
  else if (activeView === "payslips") renderPayslips();
  else renderOverview();
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error || new Error("Could not read the selected attachment."));
    reader.readAsDataURL(file);
  });
}

document.addEventListener("click", (event) => {
  const target = event.target.closest("button, a");
  if (!target) return;
  if (target.dataset.view) {
    event.preventDefault();
    activeView = target.dataset.view;
    render();
  }
  if (target.dataset.action === "add-transaction") openTransactionDialog();
  if (target.dataset.action === "record-cash") openTransactionDialog({ paymentMethod: "Cash" });
  if (target.dataset.action === "record-card") openTransactionDialog({ paymentMethod: "Card" });
  if (target.dataset.action === "add-receipt") openTransactionDialog({ documentType: "Receipt" });
  if (target.dataset.action === "add-invoice") openTransactionDialog({ documentType: "Invoice" });
  if (target.dataset.action === "business-details") openBusinessDialog();
  if (target.dataset.action === "add-employee") openEmployeeDialog();
  if (target.dataset.action === "close-dialog") dialog.close();
  if (target.dataset.action === "print-payslip") window.print();
  if (target.dataset.filter) {
    transactionFilter = target.dataset.filter;
    renderFinance();
  }
  if (target.dataset.employee !== undefined) openEmployeeDialog(Number(target.dataset.employee));
  if (target.dataset.payDetails !== undefined) openPayDetailsDialog(Number(target.dataset.payDetails));
  if (target.dataset.payslip !== undefined) openPayslipDialog(staff[Number(target.dataset.payslip)]);
  if (target.classList.contains("banner-dismiss")) target.closest(".demo-banner").remove();
});

document.addEventListener("input", (event) => {
  if (event.target.id === "transaction-search") {
    const cursor = event.target.selectionStart;
    transactionSearch = event.target.value;
    renderFinance();
    const search = document.querySelector("#transaction-search");
    search.focus();
    search.setSelectionRange(cursor, cursor);
  }
});

document.addEventListener("submit", async (event) => {
  const formElement = event.target;
  if (!["transaction-form", "business-form", "employee-form", "pay-details-form"].includes(formElement.id)) return;
  event.preventDefault();
  const form = new FormData(formElement);

  if (formElement.id === "transaction-form") {
    const amount = Number(form.get("amount"));
    const description = String(form.get("description")).trim();
    const isoDate = String(form.get("date"));
    const file = form.get("attachment");
    const documentType = String(form.get("documentType") || "");
    if (!description || !Number.isFinite(amount) || amount <= 0) return;
    if (file && file.size > 1.5 * 1024 * 1024) {
      window.alert("Please choose an attachment smaller than 1.5 MB.");
      return;
    }
    if (file && file.size && !["application/pdf"].includes(file.type) && !file.type.startsWith("image/")) {
      window.alert("Attachments must be a PDF or image.");
      return;
    }
    if (documentType && (!file || !file.size)) {
      window.alert("Choose a file to add this receipt or invoice.");
      return;
    }
    let attachmentData = "";
    if (file && file.size) {
      try {
        attachmentData = await readFileAsDataUrl(file);
      } catch (error) {
        console.error("Could not read the selected attachment.", error);
        window.alert("The selected attachment could not be read. Please try another file.");
        return;
      }
    }
    const displayDate = isoDate
      ? new Date(`${isoDate}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
      : "No date";
    const transaction = {
      date: displayDate,
      isoDate,
      description,
      category: String(form.get("category")),
      type: String(form.get("type")),
      amount,
      status: "Recorded"
    };
    const paymentMethod = String(form.get("paymentMethod") || "");
    if (paymentMethod) transaction.paymentMethod = paymentMethod;
    if (documentType) transaction.documentType = documentType;
    if (file && file.size) {
      transaction.attachmentName = file.name;
      transaction.attachmentData = attachmentData;
    }
    transactions.unshift(transaction);
    if (!saveState()) {
      transactions.shift();
      return;
    }
    transactionFilter = "all";
    transactionSearch = "";
    activeView = "finance";
  } else if (formElement.id === "business-form") {
    const previousBusiness = business;
    business = {
      name: String(form.get("name")).trim(),
      address: String(form.get("address")).trim(),
      contact: String(form.get("contact")).trim(),
      employerReference: String(form.get("employerReference")).trim()
    };
    if (!saveState()) {
      business = previousBusiness;
      return;
    }
  } else if (formElement.id === "employee-form") {
    const index = formElement.dataset.index === "" ? null : Number(formElement.dataset.index);
    const name = String(form.get("name")).trim();
    const person = index === null ? {
      name, role: "", address: "", employeeId: "", employeeUuid: createUuid(),
      gross: 0, paye: 0, ni: 0, pension: 0, otherDeductions: 0, net: 0,
      payPeriod: "Not calculated", payDate: "Not calculated"
    } : staff[index];
    const previousPerson = index === null ? null : { ...person };
    person.name = name;
    person.role = String(form.get("role")).trim();
    person.address = String(form.get("address")).trim();
    person.employeeId = String(form.get("employeeId")).trim();
    if (index === null) staff.push(person);
    if (!saveState()) {
      if (index === null) staff.pop();
      else Object.assign(person, previousPerson);
      return;
    }
  } else if (formElement.id === "pay-details-form") {
    const person = staff[Number(formElement.dataset.index)];
    const previousPerson = { ...person };
    const pubId = "00000000-0000-4000-8000-000000000001";
    const employeeId = person.employeeUuid || createUuid();
    const frequency = String(form.get("frequency"));
    const periodNumber = Number(form.get("periodNumber"));
    const startDate = String(form.get("startDate"));
    const endDate = String(form.get("endDate"));
    const payDateIso = String(form.get("payDate"));
    const ordinaryHours = Number(form.get("ordinaryHours"));
    const ordinaryRate = Number(form.get("ordinaryRate"));
    const overtimeHours = Number(form.get("overtimeHours"));
    const overtimeRate = Number(form.get("overtimeRate"));
    const pensionEnrolled = String(form.get("pensionEnrolled")) === "yes";
    const troncPence = Math.round(Number(form.get("tronc")) * 100);
    try {
      const grossPayPence = Math.round((
        ordinaryHours * ordinaryRate +
        overtimeHours * overtimeRate +
        troncPence / 100
      ) * 100);
      const payroll = calculatePayrollShadow({
        pubContext: { userId: "local-preview", pubId, role: "owner" },
        employer: { pubId, legalName: businessName() },
        employee: {
          id: employeeId,
          pubId,
          fullName: person.name,
          reference: person.employeeId || `EMP-${String(Number(formElement.dataset.index) + 1).padStart(3, "0")}`,
          jobTitle: person.role || "Employee",
        },
        period: { frequency, periodNumber, startDate, endDate, payDate: payDateIso },
        workerType: "regular-hours",
        minimumWageCategory: "age21AndOver",
        ordinaryHours,
        ordinaryHourlyRatePence: Math.round(ordinaryRate * 100),
        overtimeHours,
        overtimeHourlyRatePence: Math.round(overtimeRate * 100),
        troncPence,
        troncNiTreatment: "qualifying-tronc",
        holidayHoursTaken: 0,
        otherPayments: [],
        manualDeductions: [],
        tax: {
          region: String(form.get("taxRegion")),
          taxCode: String(form.get("taxCode")).trim(),
          basis: "cumulative",
        },
        niCategory: String(form.get("niCategory")),
        pension: {
          pubId,
          employeeId,
          enrolled: pensionEnrolled,
          pensionablePayPence: grossPayPence,
          taxTreatment: "net-pay",
          employeeRateBasisPoints: pensionEnrolled ? 500 : 0,
          employerRateBasisPoints: pensionEnrolled ? 300 : 0,
        },
        studentLoans: { pubId, employeeId, plans: [] },
        yearToDateBeforePeriod: {
          pubId,
          employeeId,
          grossPayPence: 0,
          taxablePayPence: 0,
          incomeTaxPence: 0,
          employeeNiPence: 0,
          pensionPence: 0,
          netPayPence: 0,
        },
      });
      Object.assign(person, {
        employeeUuid: employeeId,
        frequency,
        periodNumber,
        startDate,
        endDate,
        payDateIso,
        ordinaryHours,
        ordinaryRate,
        overtimeHours,
        overtimeRate,
        taxCode: String(form.get("taxCode")).trim(),
        taxRegion: String(form.get("taxRegion")),
        niCategory: String(form.get("niCategory")),
        pensionEnrolled,
        tronc: troncPence / 100,
        payPeriod: `${startDate} – ${endDate}`,
        payDate: payDateIso,
        gross: payroll.earnings.grossPayPence / 100,
        paye: payroll.deductions.lines.find((line) => line.description === "PAYE Income Tax")?.amountPence / 100 || 0,
        ni: payroll.deductions.lines.find((line) => line.description === "Employee National Insurance")?.amountPence / 100 || 0,
        pension: payroll.pension.employeePayrollDeductionPence / 100,
        otherDeductions: Math.max(0, payroll.deductions.totalPence - payroll.deductions.lines.filter((line) =>
          ["PAYE Income Tax", "Employee National Insurance", "Employee pension"].includes(line.description)
        ).reduce((sum, line) => sum + line.amountPence, 0)) / 100,
        net: payroll.netPayPence / 100,
        payrollWarnings: payroll.warnings,
      });
    } catch (error) {
      Object.assign(person, previousPerson);
      window.alert(error instanceof Error ? error.message : "The payslip could not be calculated.");
      return;
    }
    if (!saveState()) {
      Object.assign(person, previousPerson);
      return;
    }
  }

  dialog.close();
  render();
});

render();
