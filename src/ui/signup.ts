import { getSupabaseClient, isSupabaseConfigured } from "../supabase/client.js";

const form = document.querySelector<HTMLFormElement>("#signup-form");
const status = document.querySelector<HTMLElement>("#signup-status");

if (!form || !status) {
  throw new Error("The sign-up page is missing required form elements.");
}

if (!isSupabaseConfigured) {
  status.textContent =
    "Supabase is not configured. Account creation is unavailable; the public demo remains accessible.";
  form.querySelectorAll<HTMLInputElement>("input").forEach((control) => {
    control.disabled = true;
  });
  form.querySelectorAll<HTMLButtonElement>("button").forEach((control) => {
    control.disabled = true;
  });
} else {
  const supabase = getSupabaseClient();
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) {
    status.textContent = `Could not check the current sign-in: ${sessionError.message}`;
  } else if (sessionData.session) {
    window.location.replace("company-settings.html");
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const formData = new FormData(form);
    const email = String(formData.get("email") ?? "").trim();
    const password = String(formData.get("password") ?? "");
    const confirmPassword = String(formData.get("confirmPassword") ?? "");
    const button = form.querySelector<HTMLButtonElement>("button[type=submit]");
    if (password !== confirmPassword) {
      status.textContent = "The passwords do not match.";
      return;
    }

    if (button) button.disabled = true;
    status.textContent = "Creating your account…";
    try {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: new URL("company-settings.html", window.location.href).toString(),
        },
      });
      if (error) throw error;
      if (data.session) {
        window.location.assign("company-settings.html");
        return;
      }
      status.textContent =
        "Account created. Check your email to confirm the address, then log in to set up your company workspace.";
    } catch (error) {
      status.textContent =
        error instanceof Error ? `Sign-up failed: ${error.message}` : "Sign-up failed.";
    } finally {
      if (button) button.disabled = false;
    }
  });
}
