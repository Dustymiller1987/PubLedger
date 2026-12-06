import { defineConfig } from "vite";

export default defineConfig({
  build: {
    rollupOptions: {
      input: [
        "index.html",
        "demo.html",
        "company-test.html",
        "login.html",
        "signup.html",
        "company-settings.html",
        "employee-portal.html",
      ],
    },
  },
});
