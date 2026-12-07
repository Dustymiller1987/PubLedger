import type { User } from "@supabase/supabase-js";
import type {
  PortalEmployeeRow,
  PortalPayslipRow,
  PortalShiftRow,
} from "../supabase/database.types.js";
import { getSupabaseClient, isSupabaseConfigured } from "../supabase/client.js";
import { listUserPubs, type PubChoice } from "../supabase/trial-store.js";

const authPanel = requiredElement<HTMLElement>("#portal-auth");
const portalApp = requiredElement<HTMLElement>("#portal-app");
const status = requiredElement<HTMLElement>("#portal-status");
const signOutButton = requiredElement<HTMLButtonElement>("#portal-sign-out");
const supabase = isSupabaseConfigured ? getSupabaseClient() : null;
let currentUser: User | null = null;
let employee: PortalEmployeeRow | null = null;
let managerPubs: PubChoice[] = [];
let selectedPubId: string | null = null;
let team: PortalEmployeeRow[] = [];
let companyShifts: PortalShiftRow[] = [];
let companyPayslips: PortalPayslipRow[] = [];
let employeeShifts: PortalShiftRow[] = [];
let employeePayslips: PortalPayslipRow[] = [];

function requiredElement<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`The employee portal is missing ${selector}.`);
  return element;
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

function setStatus(message: string, isError = false): void {
  status.textContent = message;
  status.classList.toggle("error", isError);
}

function displayDate(date: string): string {
  return new Date(`${date}T12:00:00`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function localIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function mondayOfWeek(date: string): string {
  const parsed = new Date(`${date}T12:00:00`);
  parsed.setDate(parsed.getDate() - ((parsed.getDay() + 6) % 7));
  return localIsoDate(parsed);
}

function addDays(date: string, days: number): string {
  const parsed = new Date(`${date}T12:00:00`);
  parsed.setDate(parsed.getDate() + days);
  return localIsoDate(parsed);
}

function currency(pence: number): string {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "GBP",
  }).format(pence / 100);
}

function formatHours(hours: number): string {
  return `${hours.toFixed(2)} hours`;
}

function canManage(role: PubChoice["role"]): boolean {
  return role === "owner" || role === "admin" || role === "manager" || role === "payroll";
}

async function fetchAllPages<T>(
  readPage: (from: number, to: number) => Promise<{
    data: T[] | null;
    error: { message: string } | null;
  }>,
): Promise<T[]> {
  const pageSize = 1000;
  const rows: T[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await readPage(offset, offset + pageSize - 1);
    if (error) throw error;
    const page = data ?? [];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

async function loadSession(user: User): Promise<void> {
  currentUser = user;
  authPanel.hidden = true;
  portalApp.hidden = false;
  signOutButton.hidden = false;

  const name = requiredElement<HTMLElement>("#portal-employee-name");
  name.textContent = "there";
  const detail = requiredElement<HTMLElement>("#portal-employee-detail");
  detail.textContent = user.email ?? "Employee account";
  const managerSection = requiredElement<HTMLElement>("#portal-manager");
  managerSection.hidden = true;

  try {
    managerPubs = (await listUserPubs(supabase!, user)).filter((pub) => canManage(pub.role));
  } catch (error) {
    setStatus(errorMessage(error, "Could not check your company access."), true);
    return;
  }

  try {
    const { error: claimError } = await supabase!.rpc("claim_employee_portal_access");
    if (claimError) throw claimError;
    const { data, error } = await supabase!
      .from("portal_employees")
      .select("*")
      .eq("auth_user_id", user.id)
      .maybeSingle();
    if (error) throw error;
    employee = data;
    if (employee) {
      name.textContent = employee.full_name;
      detail.textContent = [employee.job_title, employee.employee_reference]
        .filter(Boolean)
        .join(" · ") || "Employee account";
      await loadEmployeeData();
    }
  } catch (error) {
    employee = null;
    if (!managerPubs.length) {
      setStatus(errorMessage(error, "Your employee record could not be linked."), true);
    }
  }

  if (managerPubs.length) {
    managerSection.hidden = false;
    configurePubPicker();
    try {
      await loadManagerData();
    } catch (error) {
      setStatus(errorMessage(error, "Could not load the company rota and team."), true);
    }
  }
  if (!employee && !managerPubs.length) {
    setStatus(
      "Your account is signed in, but no employee record matches its verified email. Ask your manager to check the work email address on your profile.",
      true,
    );
  } else if (employee && managerPubs.length && !status.textContent) {
    setStatus("You have employee and manager access.");
  }
}

async function loadEmployeeData(): Promise<void> {
  if (!employee || !supabase) return;
  const employeeId = employee.id;
  const [shiftsResult, payslipsResult] = await Promise.all([
    fetchAllPages<PortalShiftRow>(async (from, to) => await supabase
      .from("portal_shifts")
      .select("*")
      .eq("employee_id", employeeId)
      .eq("published", true)
      .order("shift_date", { ascending: true })
      .order("starts_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to)),
    fetchAllPages<PortalPayslipRow>(async (from, to) => await supabase
      .from("portal_payslips")
      .select("*")
      .eq("employee_id", employeeId)
      .eq("published", true)
      .order("pay_date", { ascending: false })
      .order("id", { ascending: true })
      .range(from, to)),
  ]);
  employeeShifts = shiftsResult;
  employeePayslips = payslipsResult;
  renderEmployeeData(employeeShifts, employeePayslips);
}

function renderEmployeeData(shifts: PortalShiftRow[], payslips: PortalPayslipRow[]): void {
  const now = new Date();
  const today = localIsoDate(now);
  const cutoffDate = new Date(now);
  cutoffDate.setDate(cutoffDate.getDate() - 28);
  const cutoff = localIsoDate(cutoffDate);
  const upcoming = shifts.filter((shift) => shift.shift_date >= today);
  const weekInput = requiredElement<HTMLInputElement>("#portal-employee-rota-week");
  if (!weekInput.value) weekInput.value = today;
  const weekStart = mondayOfWeek(weekInput.value);
  const weekEnd = addDays(weekStart, 6);
  const thisWeek = shifts.filter((shift) => shift.shift_date >= weekStart && shift.shift_date <= weekEnd);
  const completed = shifts.filter(
    (shift) => shift.shift_date <= today && shift.actual_hours !== null && shift.shift_date >= cutoff,
  );
  const recordedHours = completed.reduce((sum, shift) => sum + Number(shift.actual_hours), 0);
  const past = shifts.filter((shift) => shift.shift_date < today);

  requiredElement<HTMLElement>("#portal-hours-total").textContent = recordedHours.toFixed(2);
  requiredElement<HTMLElement>("#portal-upcoming-count").textContent = String(upcoming.length);
  requiredElement<HTMLElement>("#portal-payslip-count").textContent = String(payslips.length);
  requiredElement<HTMLElement>("#portal-employee-rota-week-label").textContent =
    `${displayDate(weekStart)} – ${displayDate(weekEnd)} · Your shifts only`;
  requiredElement<HTMLElement>("#portal-rota-list").innerHTML = thisWeek.length
    ? thisWeek.map((shift) => renderEmployeeShift(shift, shift.shift_date <= today)).join("")
    : `<p class="portal-empty">No shifts have been published for this week.</p>`;
  requiredElement<HTMLElement>("#portal-past-rota-list").innerHTML = past.length
    ? past.map((shift) => renderEmployeeShift(shift, true)).join("")
    : `<p class="portal-empty">Your past shifts will appear here after they have taken place.</p>`;
  requiredElement<HTMLElement>("#portal-hours-list").innerHTML = completed.length
    ? completed.map((shift) => `
        <article class="portal-list-item">
          <strong>${displayDate(shift.shift_date)}</strong>
          <span>${formatHours(Number(shift.actual_hours))}</span>
          <small>Company-approved · Shift ${shift.starts_at.slice(0, 5)}–${shift.ends_at.slice(0, 5)}</small>
        </article>`).join("")
    : `<p class="portal-empty">No company-approved worked hours have been recorded in the last four weeks.</p>`;
  requiredElement<HTMLElement>("#portal-payslip-list").innerHTML = payslips.length
    ? payslips.map((payslip) => `
        <article class="portal-payslip">
          <div class="portal-payslip-heading">
            <div><strong>Pay period ${displayDate(payslip.period_start)} – ${displayDate(payslip.period_end)}</strong><small>Pay date ${displayDate(payslip.pay_date)}</small></div>
            <strong>${currency(payslip.net_pay_pence)} net pay</strong>
          </div>
          <dl class="portal-pay-breakdown">
            <div><dt>Gross pay</dt><dd>${currency(payslip.gross_pay_pence)}</dd></div>
            <div><dt>PAYE tax</dt><dd>−${currency(payslip.tax_deducted_pence)}</dd></div>
            <div><dt>National Insurance</dt><dd>−${currency(payslip.ni_deducted_pence)}</dd></div>
            <div><dt>Pension</dt><dd>−${currency(payslip.pension_deducted_pence)}</dd></div>
            <div><dt>Other deductions</dt><dd>−${currency(payslip.other_deductions_pence)}</dd></div>
          </dl>
        </article>`).join("")
    : `<p class="portal-empty">No payslips have been published yet.</p>`;
}

function renderEmployeeShift(shift: PortalShiftRow, allowHoursRequest: boolean): string {
  const approvedHours = shift.actual_hours === null
    ? "Hours awaiting company confirmation"
    : `Company-approved: ${formatHours(Number(shift.actual_hours))}`;
  const reportedHours = shift.employee_reported_hours === null
    ? ""
    : `<small>Hours you submitted: ${formatHours(Number(shift.employee_reported_hours))} · awaiting company review</small>`;
  const requestForm = allowHoursRequest
    ? `<form class="portal-hours-request portal-team-actions" data-shift-id="${escapeHtml(shift.id)}">
        <label class="form-label">Hours actually worked
          <input class="form-field" name="reportedHours" type="number" min="0" max="24" step="0.25" value="${shift.employee_reported_hours ?? shift.actual_hours ?? ""}" required>
        </label>
        <button class="secondary-button" type="submit">Submit hours for approval</button>
      </form>`
    : "";
  return `
    <article class="portal-list-item">
      <strong>${displayDate(shift.shift_date)}</strong>
      <span>${shift.starts_at.slice(0, 5)}–${shift.ends_at.slice(0, 5)}</span>
      <small>${shift.break_minutes ? `${shift.break_minutes} min unpaid break` : "No unpaid break recorded"} · ${approvedHours}</small>
      ${reportedHours}
      ${requestForm}
    </article>`;
}

function configurePubPicker(): void {
  const label = requiredElement<HTMLElement>("#portal-pub-label");
  const select = requiredElement<HTMLSelectElement>("#portal-pub-select");
  label.hidden = managerPubs.length < 2;
  select.innerHTML = managerPubs.map((pub) =>
    `<option value="${escapeHtml(pub.id)}">${escapeHtml(pub.name)}</option>`
  ).join("");
  selectedPubId = managerPubs[0]?.id ?? null;
  const weekInput = requiredElement<HTMLInputElement>("#portal-rota-week");
  if (!weekInput.value) weekInput.value = localIsoDate(new Date());
}

function resetEmployeeForm(): void {
  const form = requiredElement<HTMLFormElement>("#portal-employee-form");
  form.reset();
  requiredElement<HTMLInputElement>("#portal-employee-id").value = "";
  requiredElement<HTMLElement>("#portal-employee-form-heading").textContent = "Add employee";
  requiredElement<HTMLButtonElement>("#portal-employee-submit").textContent = "Add employee";
  requiredElement<HTMLButtonElement>("#portal-employee-cancel").hidden = true;
}

function editEmployee(person: PortalEmployeeRow): void {
  requiredElement<HTMLInputElement>("#portal-employee-id").value = person.id;
  requiredElement<HTMLInputElement>('#portal-employee-form input[name="fullName"]').value = person.full_name;
  requiredElement<HTMLInputElement>('#portal-employee-form input[name="workEmail"]').value = person.work_email;
  requiredElement<HTMLInputElement>('#portal-employee-form input[name="jobTitle"]').value = person.job_title;
  requiredElement<HTMLInputElement>('#portal-employee-form input[name="employeeReference"]').value =
    person.employee_reference;
  requiredElement<HTMLElement>("#portal-employee-form-heading").textContent = "Edit employee";
  requiredElement<HTMLButtonElement>("#portal-employee-submit").textContent = "Save changes";
  requiredElement<HTMLButtonElement>("#portal-employee-cancel").hidden = false;
  requiredElement<HTMLFormElement>("#portal-employee-form").scrollIntoView({ behavior: "smooth" });
}

function resetShiftForm(): void {
  const form = requiredElement<HTMLFormElement>("#portal-shift-form");
  form.reset();
  requiredElement<HTMLInputElement>("#portal-shift-id").value = "";
  requiredElement<HTMLElement>("#portal-shift-form-heading").textContent = "Publish shift / record hours";
  requiredElement<HTMLButtonElement>("#portal-shift-submit").textContent = "Publish shift";
  requiredElement<HTMLButtonElement>("#portal-shift-cancel").hidden = true;
}

function editShift(shift: PortalShiftRow): void {
  const form = requiredElement<HTMLFormElement>("#portal-shift-form");
  requiredElement<HTMLInputElement>("#portal-shift-id").value = shift.id;
  const employeeSelect = requiredElement<HTMLSelectElement>('#portal-shift-form select[name="employeeId"]');
  if (![...employeeSelect.options].some((option) => option.value === shift.employee_id)) {
    const person = team.find((member) => member.id === shift.employee_id);
    if (person) {
      employeeSelect.add(new Option(`${person.full_name} (archived)`, person.id));
    }
  }
  employeeSelect.value = shift.employee_id;
  requiredElement<HTMLInputElement>('#portal-shift-form input[name="shiftDate"]').value = shift.shift_date;
  requiredElement<HTMLInputElement>('#portal-shift-form input[name="startsAt"]').value = shift.starts_at.slice(0, 5);
  requiredElement<HTMLInputElement>('#portal-shift-form input[name="endsAt"]').value = shift.ends_at.slice(0, 5);
  requiredElement<HTMLInputElement>('#portal-shift-form input[name="breakMinutes"]').value = String(shift.break_minutes);
  requiredElement<HTMLInputElement>('#portal-shift-form input[name="actualHours"]').value =
    shift.actual_hours === null ? "" : String(shift.actual_hours);
  requiredElement<HTMLElement>("#portal-shift-form-heading").textContent = "Edit company rota shift";
  requiredElement<HTMLButtonElement>("#portal-shift-submit").textContent = "Save shift";
  requiredElement<HTMLButtonElement>("#portal-shift-cancel").hidden = false;
  form.scrollIntoView({ behavior: "smooth" });
}

function resetPayslipForm(): void {
  const form = requiredElement<HTMLFormElement>("#portal-payslip-form");
  form.reset();
  requiredElement<HTMLInputElement>("#portal-payslip-id").value = "";
  requiredElement<HTMLElement>("#portal-payslip-form-heading").textContent = "Publish payslip summary";
  requiredElement<HTMLButtonElement>("#portal-payslip-submit").textContent = "Publish payslip";
  requiredElement<HTMLButtonElement>("#portal-payslip-cancel").hidden = true;
}

function editPayslip(payslip: PortalPayslipRow): void {
  const form = requiredElement<HTMLFormElement>("#portal-payslip-form");
  requiredElement<HTMLInputElement>("#portal-payslip-id").value = payslip.id;
  const employeeSelect = requiredElement<HTMLSelectElement>('#portal-payslip-form select[name="employeeId"]');
  if (![...employeeSelect.options].some((option) => option.value === payslip.employee_id)) {
    const person = team.find((member) => member.id === payslip.employee_id);
    if (person) employeeSelect.add(new Option(`${person.full_name} (archived)`, person.id));
  }
  employeeSelect.value = payslip.employee_id;
  requiredElement<HTMLInputElement>('#portal-payslip-form input[name="periodStart"]').value = payslip.period_start;
  requiredElement<HTMLInputElement>('#portal-payslip-form input[name="periodEnd"]').value = payslip.period_end;
  requiredElement<HTMLInputElement>('#portal-payslip-form input[name="payDate"]').value = payslip.pay_date;
  requiredElement<HTMLInputElement>('#portal-payslip-form input[name="gross"]').value =
    (payslip.gross_pay_pence / 100).toFixed(2);
  requiredElement<HTMLInputElement>('#portal-payslip-form input[name="tax"]').value =
    (payslip.tax_deducted_pence / 100).toFixed(2);
  requiredElement<HTMLInputElement>('#portal-payslip-form input[name="ni"]').value =
    (payslip.ni_deducted_pence / 100).toFixed(2);
  requiredElement<HTMLInputElement>('#portal-payslip-form input[name="pension"]').value =
    (payslip.pension_deducted_pence / 100).toFixed(2);
  requiredElement<HTMLInputElement>('#portal-payslip-form input[name="other"]').value =
    (payslip.other_deductions_pence / 100).toFixed(2);
  requiredElement<HTMLElement>("#portal-payslip-form-heading").textContent = "Edit published payslip";
  requiredElement<HTMLButtonElement>("#portal-payslip-submit").textContent = "Save payslip";
  requiredElement<HTMLButtonElement>("#portal-payslip-cancel").hidden = false;
  form.scrollIntoView({ behavior: "smooth" });
}

async function loadManagerData(): Promise<void> {
  if (!selectedPubId || !supabase || !managerPubs.length) return;
  const pubId = selectedPubId;
  const weekInput = requiredElement<HTMLInputElement>("#portal-rota-week");
  if (!weekInput.value) weekInput.value = localIsoDate(new Date());
  const weekStart = mondayOfWeek(weekInput.value);
  const weekEnd = addDays(weekStart, 6);
  const [teamResult, shiftsResult, payslipsResult] = await Promise.all([
    fetchAllPages<PortalEmployeeRow>(async (from, to) => await supabase
      .from("portal_employees").select("*").eq("pub_id", pubId)
      .order("full_name").order("id").range(from, to)),
    fetchAllPages<PortalShiftRow>(async (from, to) => await supabase
      .from("portal_shifts").select("*").eq("pub_id", pubId)
      .gte("shift_date", weekStart).lte("shift_date", weekEnd)
      .order("shift_date", { ascending: true }).order("starts_at", { ascending: true })
      .order("id", { ascending: true }).range(from, to)),
    fetchAllPages<PortalPayslipRow>(async (from, to) => await supabase
      .from("portal_payslips").select("*").eq("pub_id", pubId)
      .eq("published", true).order("pay_date", { ascending: false })
      .order("id", { ascending: true }).range(from, to)),
  ]);
  team = teamResult;
  companyShifts = shiftsResult;
  companyPayslips = payslipsResult;
  updateEmployeeSelects();
  requiredElement<HTMLElement>("#portal-manager-employees-panel").hidden = false;
  requiredElement<HTMLElement>("#portal-manager-employees").innerHTML = team.length
    ? team.map((person) => `
        <article class="portal-list-item">
          <strong>${escapeHtml(person.full_name)}</strong>
          <span>${escapeHtml(person.job_title || "Team member")} · ${escapeHtml(person.work_email)}</span>
          <small>${person.is_active
            ? person.auth_user_id ? "Active · account linked" : "Active · waiting for verified account signup"
            : "Archived · portal access disabled"}${person.employee_reference
              ? ` · Ref ${escapeHtml(person.employee_reference)}`
              : ""}</small>
          <div class="portal-team-actions">
            <button class="secondary-button" type="button" data-employee-action="edit" data-employee-id="${escapeHtml(person.id)}">Edit</button>
            <button class="secondary-button" type="button" data-employee-action="${person.is_active ? "archive" : "restore"}" data-employee-id="${escapeHtml(person.id)}">${person.is_active ? "Archive" : "Restore access"}</button>
          </div>
        </article>`).join("")
    : `<p class="portal-empty">Add an employee to start publishing shifts and payslips.</p>`;
  renderCompanyRota();
  renderManagerPayslips();
}

function updateEmployeeSelects(): void {
  const activeEmployees = team.filter((person) => person.is_active);
  const options = activeEmployees.map((person) =>
    `<option value="${escapeHtml(person.id)}">${escapeHtml(person.full_name)}</option>`
  ).join("");
  const emptyOption = `<option value="">Add or restore an employee first</option>`;
  requiredElement<HTMLSelectElement>('#portal-shift-form select[name="employeeId"]').innerHTML =
    options || emptyOption;
  requiredElement<HTMLSelectElement>('#portal-shift-form select[name="employeeId"]').disabled =
    !activeEmployees.length;
  requiredElement<HTMLSelectElement>('#portal-payslip-form select[name="employeeId"]').innerHTML =
    options || emptyOption;
  requiredElement<HTMLSelectElement>('#portal-payslip-form select[name="employeeId"]').disabled =
    !activeEmployees.length;
}

function renderCompanyRota(): void {
  const weekInput = requiredElement<HTMLInputElement>("#portal-rota-week");
  if (!weekInput.value) weekInput.value = localIsoDate(new Date());
  const weekStart = mondayOfWeek(weekInput.value);
  const weekEnd = addDays(weekStart, 6);
  requiredElement<HTMLElement>("#portal-rota-week-label").textContent =
    `${displayDate(weekStart)} – ${displayDate(weekEnd)}`;

  const shiftsThisWeek = companyShifts.filter(
    (shift) => shift.shift_date >= weekStart && shift.shift_date <= weekEnd,
  );
  const scheduledPeople = team.filter((person) =>
    person.is_active || shiftsThisWeek.some((shift) => shift.employee_id === person.id)
  );
  const rendered = scheduledPeople.map((person) => {
    const shifts = shiftsThisWeek.filter((shift) => shift.employee_id === person.id);
    return `
      <section class="portal-rota-person">
        <h4>${escapeHtml(person.full_name)}${person.is_active ? "" : " · archived"}</h4>
        ${shifts.length
          ? shifts.map((shift) => renderCompanyShift(shift)).join("")
          : `<p class="portal-empty">No shifts scheduled this week.</p>`}
      </section>`;
  });
  requiredElement<HTMLElement>("#portal-manager-rota").innerHTML = rendered.length
    ? rendered.join("")
    : `<p class="portal-empty">Add an employee before building the company rota.</p>`;
}

function renderCompanyShift(shift: PortalShiftRow): string {
  const approved = shift.actual_hours === null
    ? "Hours not approved"
    : `Approved hours: ${formatHours(Number(shift.actual_hours))}`;
  const hoursReview = shift.employee_reported_hours === null
    ? ""
    : `<small class="portal-hours-pending">Employee reported ${formatHours(Number(shift.employee_reported_hours))} · awaiting your approval</small>
       <div class="portal-team-actions">
         <button class="secondary-button" type="button" data-rota-action="approve-hours" data-shift-id="${escapeHtml(shift.id)}">Approve reported hours</button>
         <button class="secondary-button" type="button" data-rota-action="reject-hours" data-shift-id="${escapeHtml(shift.id)}">Reject report</button>
       </div>`;
  return `
    <article class="portal-list-item">
      <strong>${displayDate(shift.shift_date)} · ${shift.starts_at.slice(0, 5)}–${shift.ends_at.slice(0, 5)}</strong>
      <span>${shift.break_minutes} min unpaid break</span>
      <small>${approved}${shift.published ? " · Published" : " · Draft"}</small>
      ${hoursReview}
      <div class="portal-team-actions">
        <button class="secondary-button" type="button" data-rota-action="edit-shift" data-shift-id="${escapeHtml(shift.id)}">Edit shift</button>
      </div>
    </article>`;
}

function renderManagerPayslips(): void {
  const list = requiredElement<HTMLElement>("#portal-manager-payslips");
  list.innerHTML = companyPayslips.length
    ? companyPayslips.map((payslip) => {
        const person = team.find((member) => member.id === payslip.employee_id);
        return `
          <article class="portal-list-item">
            <strong>${escapeHtml(person?.full_name ?? "Employee")} · ${displayDate(payslip.period_start)} – ${displayDate(payslip.period_end)}</strong>
            <span>Pay date ${displayDate(payslip.pay_date)} · ${currency(payslip.net_pay_pence)} net</span>
            <small>Published to the employee portal</small>
            <div class="portal-team-actions">
              <button class="secondary-button" type="button" data-payslip-action="edit" data-payslip-id="${escapeHtml(payslip.id)}">Edit payslip</button>
            </div>
          </article>`;
      }).join("")
    : `<p class="portal-empty">No payslip summaries have been published.</p>`;
}

async function handleCompanyRotaAction(event: MouseEvent): Promise<void> {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const button = target.closest<HTMLButtonElement>("button[data-rota-action]");
  const shiftId = button?.dataset.shiftId;
  const action = button?.dataset.rotaAction;
  if (!button || !shiftId || !selectedPubId || !supabase) return;
  const shift = companyShifts.find((item) => item.id === shiftId);
  if (!shift) {
    setStatus("That shift is no longer available. Reload the company rota and try again.", true);
    return;
  }
  if (action === "edit-shift") {
    editShift(shift);
    return;
  }
  if (action !== "approve-hours" && action !== "reject-hours") return;
  if (shift.employee_reported_hours === null) {
    setStatus("There are no employee-reported hours awaiting review.", true);
    return;
  }
  button.disabled = true;
  try {
    const approvedHours = action === "approve-hours"
      ? Number(shift.employee_reported_hours)
      : shift.actual_hours;
    const { error } = await supabase
      .from("portal_shifts")
      .update({
        actual_hours: approvedHours,
        employee_reported_hours: null,
        hours_submitted_at: null,
      })
      .eq("pub_id", selectedPubId)
      .eq("id", shift.id);
    if (error) throw error;
    await loadManagerData();
    if (employee?.id === shift.employee_id) await loadEmployeeData();
    setStatus(action === "approve-hours"
      ? "Employee-reported hours approved and saved as the official hours."
      : "Employee hours report rejected. Approved hours were not changed.");
  } catch (error) {
    setStatus(errorMessage(error, "The employee hours report could not be reviewed."), true);
  } finally {
    button.disabled = false;
  }
}

async function handleManagerPayslipAction(event: MouseEvent): Promise<void> {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const button = target.closest<HTMLButtonElement>('button[data-payslip-action="edit"]');
  const payslipId = button?.dataset.payslipId;
  if (!button || !payslipId) return;
  const payslip = companyPayslips.find((item) => item.id === payslipId);
  if (!payslip) {
    setStatus("That payslip is no longer available. Reload the list and try again.", true);
    return;
  }
  editPayslip(payslip);
}

async function handleTeamAction(event: MouseEvent): Promise<void> {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const button = target.closest<HTMLButtonElement>("button[data-employee-action]");
  const employeeId = button?.dataset.employeeId;
  const action = button?.dataset.employeeAction;
  if (!button || !employeeId || !selectedPubId || !supabase) return;
  const person = team.find((member) => member.id === employeeId);
  if (!person) {
    setStatus("That employee is no longer in the selected company. Refresh the team list and try again.", true);
    return;
  }
  if (action === "edit") {
    editEmployee(person);
    return;
  }
  if (action !== "archive" && action !== "restore") return;
  if (action === "archive" && !window.confirm(
    `Archive ${person.full_name}? They will lose portal access, but their shift and payslip history will be kept.`,
  )) return;

  button.disabled = true;
  try {
    const isActive = action === "restore";
    const { error } = await supabase
      .from("portal_employees")
      .update({ is_active: isActive })
      .eq("pub_id", selectedPubId)
      .eq("id", person.id);
    if (error) throw error;
    await loadManagerData();
    setStatus(isActive
      ? "Employee restored. Their portal access is active again."
      : "Employee archived. Portal access is disabled and their history has been kept.");
  } catch (error) {
    setStatus(errorMessage(error, "The employee status could not be changed."), true);
  } finally {
    button.disabled = false;
  }
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function formData(form: HTMLFormElement): FormData {
  return new FormData(form);
}

function text(data: FormData, key: string): string {
  return String(data.get(key) ?? "").trim();
}

function toPence(value: string): number {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) {
    throw new RangeError("Pay amounts must be zero or more.");
  }
  return Math.round(amount * 100);
}

function workedHours(value: string): number {
  const hours = Number(value);
  if (!Number.isFinite(hours) || hours < 0 || hours > 24) {
    throw new RangeError("Worked hours must be between 0 and 24.");
  }
  return hours;
}

async function handleSubmit(event: SubmitEvent): Promise<void> {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  if (
    !["portal-login-form", "portal-signup-form", "portal-employee-form", "portal-shift-form", "portal-payslip-form"].includes(form.id)
    && !form.classList.contains("portal-hours-request")
  ) return;
  event.preventDefault();
  if (!supabase) return;

  const data = formData(form);
  try {
    if (form.id === "portal-login-form") {
      const { error } = await supabase.auth.signInWithPassword({
        email: text(data, "email"),
        password: String(data.get("password") ?? ""),
      });
      if (error) throw error;
      const { data: userData, error: userError } = await supabase.auth.getUser();
      if (userError) throw userError;
      await loadSession(userData.user);
      return;
    }
    if (form.id === "portal-signup-form") {
      const email = text(data, "email");
      const { data: signup, error } = await supabase.auth.signUp({
        email,
        password: String(data.get("password") ?? ""),
        options: {
          emailRedirectTo: new URL("employee-portal.html", window.location.href).toString(),
        },
      });
      if (error) throw error;
      if (signup.session && signup.user) {
        await loadSession(signup.user);
      } else {
        setStatus("Account created. Confirm the email, then sign in here to access your portal.");
        form.reset();
      }
      return;
    }
    if (form.classList.contains("portal-hours-request")) {
      if (!employee) throw new Error("An active employee account is required to submit worked hours.");
      const shiftId = form.dataset.shiftId;
      if (!shiftId) throw new Error("The shift for this hours report could not be identified.");
      const reportedHours = workedHours(text(data, "reportedHours"));
      const { error } = await supabase.rpc("submit_employee_hours", {
        p_shift_id: shiftId,
        p_actual_hours: reportedHours,
      });
      if (error) throw error;
      await loadEmployeeData();
      setStatus("Hours submitted to your company for review. They will count as approved hours only after the company confirms them.");
      return;
    }
    if (!currentUser || !selectedPubId) throw new Error("Manager access to a company is required.");
    if (form.id === "portal-employee-form") {
      const employeeId = text(data, "employeeId");
      const workEmail = text(data, "workEmail").toLowerCase();
      const employeeDetails = {
        full_name: text(data, "fullName"),
        work_email: workEmail,
        job_title: text(data, "jobTitle"),
        employee_reference: text(data, "employeeReference"),
      };
      if (employeeId) {
        const person = team.find((member) => member.id === employeeId);
        if (!person || person.pub_id !== selectedPubId) {
          throw new Error("That employee is no longer in the selected company. Refresh the team list and try again.");
        }
        const emailChanged = person.work_email.trim().toLowerCase() !== workEmail;
        const { error } = await supabase
          .from("portal_employees")
          .update({
            ...employeeDetails,
            ...(emailChanged ? { auth_user_id: null } : {}),
          })
          .eq("pub_id", selectedPubId)
          .eq("id", employeeId);
        if (error) throw error;
        resetEmployeeForm();
        await loadManagerData();
        setStatus(emailChanged
          ? "Employee details updated. Their account was unlinked because the work email changed; they must confirm the new address to regain access."
          : "Employee details updated.");
        return;
      }
      const { error } = await supabase.from("portal_employees").insert({
        pub_id: selectedPubId,
        ...employeeDetails,
        created_by: currentUser.id,
      });
      if (error) throw error;
      resetEmployeeForm();
      await loadManagerData();
      setStatus("Employee added. Ask them to create an account using that verified work email.");
      return;
    }
    if (form.id === "portal-shift-form") {
      const hoursValue = text(data, "actualHours");
      const shiftId = text(data, "shiftId");
      const shiftDetails = {
        employee_id: text(data, "employeeId"),
        shift_date: text(data, "shiftDate"),
        starts_at: text(data, "startsAt"),
        ends_at: text(data, "endsAt"),
        break_minutes: Number(text(data, "breakMinutes")),
        actual_hours: hoursValue ? workedHours(hoursValue) : null,
        employee_reported_hours: null,
        hours_submitted_at: null,
        published: true,
      };
      const result = shiftId
        ? await supabase.from("portal_shifts")
          .update(shiftDetails).eq("pub_id", selectedPubId).eq("id", shiftId)
        : await supabase.from("portal_shifts").insert({
          pub_id: selectedPubId,
          ...shiftDetails,
        created_by: currentUser.id,
      });
      if (result.error) throw result.error;
      resetShiftForm();
      await loadManagerData();
      if (employee) await loadEmployeeData();
      setStatus(shiftId
        ? "Company rota shift updated. The hours entered are the company-approved hours."
        : "Shift published.");
      return;
    }
    const gross = toPence(text(data, "gross"));
    const tax = toPence(text(data, "tax"));
    const ni = toPence(text(data, "ni"));
    const pension = toPence(text(data, "pension"));
    const other = toPence(text(data, "other"));
    if (tax + ni + pension + other > gross) {
      throw new RangeError("Total deductions cannot exceed gross pay.");
    }
    const payslipId = text(data, "payslipId");
    const payslipDetails = {
      employee_id: text(data, "employeeId"),
      period_start: text(data, "periodStart"),
      period_end: text(data, "periodEnd"),
      pay_date: text(data, "payDate"),
      gross_pay_pence: gross,
      tax_deducted_pence: tax,
      ni_deducted_pence: ni,
      pension_deducted_pence: pension,
      other_deductions_pence: other,
      published: true,
    };
    const payslipResult = payslipId
      ? await supabase.from("portal_payslips")
        .update(payslipDetails).eq("pub_id", selectedPubId).eq("id", payslipId)
      : await supabase.from("portal_payslips").insert({
        pub_id: selectedPubId,
        ...payslipDetails,
      created_by: currentUser.id,
    });
    if (payslipResult.error) throw payslipResult.error;
    resetPayslipForm();
    await loadManagerData();
    if (employee) await loadEmployeeData();
    setStatus(payslipId
      ? "Published payslip summary updated in the employee portal."
      : "Payslip summary published to the employee portal.");
  } catch (error) {
    setStatus(errorMessage(error, "The request could not be completed."), true);
  }
}

if (!supabase) {
  setStatus("Employee sign-in requires Supabase configuration. Ask your administrator to configure the portal.", true);
  document.querySelectorAll<HTMLFormElement>("#portal-auth form").forEach((form) => {
    form.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, button").forEach((control) => {
      control.disabled = true;
    });
  });
} else {
  document.addEventListener("submit", (event) => void handleSubmit(event));
  requiredElement<HTMLElement>("#portal-manager-employees").addEventListener(
    "click",
    (event) => void handleTeamAction(event),
  );
  requiredElement<HTMLElement>("#portal-manager-rota").addEventListener(
    "click",
    (event) => void handleCompanyRotaAction(event),
  );
  requiredElement<HTMLElement>("#portal-manager-payslips").addEventListener(
    "click",
    (event) => void handleManagerPayslipAction(event),
  );
  requiredElement<HTMLButtonElement>("#portal-employee-cancel").addEventListener("click", resetEmployeeForm);
  requiredElement<HTMLButtonElement>("#portal-shift-cancel").addEventListener("click", resetShiftForm);
  requiredElement<HTMLButtonElement>("#portal-payslip-cancel").addEventListener("click", resetPayslipForm);
  requiredElement<HTMLInputElement>("#portal-rota-week").addEventListener("change", async () => {
    try {
      await loadManagerData();
    } catch (error) {
      setStatus(errorMessage(error, "Could not load the rota for that week."), true);
    }
  });
  requiredElement<HTMLInputElement>("#portal-employee-rota-week").addEventListener(
    "change",
    () => renderEmployeeData(employeeShifts, employeePayslips),
  );
  requiredElement<HTMLSelectElement>("#portal-pub-select").addEventListener("change", async (event) => {
    selectedPubId = (event.currentTarget as HTMLSelectElement).value;
    resetEmployeeForm();
    resetShiftForm();
    resetPayslipForm();
    try {
      await loadManagerData();
    } catch (error) {
      setStatus(errorMessage(error, "Could not load the selected company's rota and team."), true);
    }
  });
  signOutButton.addEventListener("click", async () => {
    const { error } = await supabase.auth.signOut();
    if (error) {
      setStatus(`Could not sign out: ${error.message}`, true);
      return;
    }
    window.location.reload();
  });
  const { data, error } = await supabase.auth.getSession();
  if (error) {
    setStatus(`Could not check your sign-in: ${error.message}`, true);
  } else if (data.session) {
    await loadSession(data.session.user);
  }
}
