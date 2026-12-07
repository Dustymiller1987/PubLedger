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
    await loadManagerData();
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
  const [shiftsResult, payslipsResult] = await Promise.all([
    supabase
      .from("portal_shifts")
      .select("*")
      .eq("employee_id", employee.id)
      .eq("published", true)
      .order("shift_date", { ascending: true }),
    supabase
      .from("portal_payslips")
      .select("*")
      .eq("employee_id", employee.id)
      .eq("published", true)
      .order("pay_date", { ascending: false }),
  ]);
  if (shiftsResult.error) throw shiftsResult.error;
  if (payslipsResult.error) throw payslipsResult.error;
  renderEmployeeData(shiftsResult.data ?? [], payslipsResult.data ?? []);
}

function renderEmployeeData(shifts: PortalShiftRow[], payslips: PortalPayslipRow[]): void {
  const now = new Date();
  const today = localIsoDate(now);
  const cutoffDate = new Date(now);
  cutoffDate.setDate(cutoffDate.getDate() - 28);
  const cutoff = localIsoDate(cutoffDate);
  const upcoming = shifts.filter((shift) => shift.shift_date >= today);
  const completed = shifts.filter(
    (shift) => shift.shift_date <= today && shift.actual_hours !== null && shift.shift_date >= cutoff,
  );
  const recordedHours = completed.reduce((sum, shift) => sum + Number(shift.actual_hours), 0);

  requiredElement<HTMLElement>("#portal-hours-total").textContent = recordedHours.toFixed(2);
  requiredElement<HTMLElement>("#portal-upcoming-count").textContent = String(upcoming.length);
  requiredElement<HTMLElement>("#portal-payslip-count").textContent = String(payslips.length);
  requiredElement<HTMLElement>("#portal-rota-list").innerHTML = upcoming.length
    ? upcoming.map((shift) => `
        <article class="portal-list-item">
          <strong>${displayDate(shift.shift_date)}</strong>
          <span>${shift.starts_at.slice(0, 5)}–${shift.ends_at.slice(0, 5)}</span>
          <small>${shift.break_minutes ? `${shift.break_minutes} min break` : "No unpaid break recorded"}</small>
        </article>`).join("")
    : `<p class="portal-empty">No upcoming shifts have been published.</p>`;
  requiredElement<HTMLElement>("#portal-hours-list").innerHTML = completed.length
    ? completed.map((shift) => `
        <article class="portal-list-item">
          <strong>${displayDate(shift.shift_date)}</strong>
          <span>${formatHours(Number(shift.actual_hours))}</span>
          <small>Shift ${shift.starts_at.slice(0, 5)}–${shift.ends_at.slice(0, 5)}</small>
        </article>`).join("")
    : `<p class="portal-empty">No worked hours have been recorded in the last four weeks.</p>`;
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

function configurePubPicker(): void {
  const label = requiredElement<HTMLElement>("#portal-pub-label");
  const select = requiredElement<HTMLSelectElement>("#portal-pub-select");
  label.hidden = managerPubs.length < 2;
  select.innerHTML = managerPubs.map((pub) =>
    `<option value="${escapeHtml(pub.id)}">${escapeHtml(pub.name)}</option>`
  ).join("");
  selectedPubId = managerPubs[0]?.id ?? null;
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

async function loadManagerData(): Promise<void> {
  if (!selectedPubId || !supabase || !managerPubs.length) return;
  const { data, error } = await supabase
    .from("portal_employees")
    .select("*")
    .eq("pub_id", selectedPubId)
    .order("full_name", { ascending: true });
  if (error) {
    setStatus(error.message, true);
    return;
  }
  team = data ?? [];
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
}

function updateEmployeeSelects(): void {
  const activeEmployees = team.filter((person) => person.is_active);
  const options = activeEmployees.map((person) =>
    `<option value="${escapeHtml(person.id)}">${escapeHtml(person.full_name)}</option>`
  ).join("");
  document.querySelectorAll<HTMLSelectElement>(
    "#portal-shift-form select[name=employeeId], #portal-payslip-form select[name=employeeId]",
  ).forEach((select) => {
    select.innerHTML = options || `<option value="">Add or restore an employee first</option>`;
    select.disabled = !activeEmployees.length;
  });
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

async function handleSubmit(event: SubmitEvent): Promise<void> {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  if (!["portal-login-form", "portal-signup-form", "portal-employee-form", "portal-shift-form", "portal-payslip-form"].includes(form.id)) return;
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
      const { error } = await supabase.from("portal_shifts").insert({
        pub_id: selectedPubId,
        employee_id: text(data, "employeeId"),
        shift_date: text(data, "shiftDate"),
        starts_at: text(data, "startsAt"),
        ends_at: text(data, "endsAt"),
        break_minutes: Number(text(data, "breakMinutes")),
        actual_hours: hoursValue ? Number(hoursValue) : null,
        published: true,
        created_by: currentUser.id,
      });
      if (error) throw error;
      form.reset();
      await loadManagerData();
      if (employee) await loadEmployeeData();
      setStatus("Shift published.");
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
    const { error } = await supabase.from("portal_payslips").insert({
      pub_id: selectedPubId,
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
      created_by: currentUser.id,
    });
    if (error) throw error;
    form.reset();
    await loadManagerData();
    if (employee) await loadEmployeeData();
    setStatus("Payslip summary published to the employee portal.");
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
  requiredElement<HTMLButtonElement>("#portal-employee-cancel").addEventListener("click", resetEmployeeForm);
  requiredElement<HTMLSelectElement>("#portal-pub-select").addEventListener("change", async (event) => {
    selectedPubId = (event.currentTarget as HTMLSelectElement).value;
    resetEmployeeForm();
    await loadManagerData();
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
