import { getSupabaseClient, isSupabaseConfigured } from "../supabase/client.js";

const form = document.querySelector<HTMLFormElement>("#login-form");
const status = document.querySelector<HTMLElement>("#login-status");

if (!form || !status) {
  throw new Error("The login page is missing required form elements.");
}

if (!isSupabaseConfigured) {
  status.textContent =
    "Supabase is not configured. Sign-in is unavailable; the public demo remains accessible.";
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
    window.location.replace("company-test.html");
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const formData = new FormData(form);
    const email = String(formData.get("email") ?? "").trim();
    const password = String(formData.get("password") ?? "");
    const button = form.querySelector<HTMLButtonElement>("button[type=submit]");
    if (button) button.disabled = true;
    status.textContent = "Signing in…";

    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      window.location.assign("company-test.html");
    } catch (error) {
      status.textContent =
        error instanceof Error ? `Sign-in failed: ${error.message}` : "Sign-in failed.";
    } finally {
      if (button) button.disabled = false;
    }
  });
}
