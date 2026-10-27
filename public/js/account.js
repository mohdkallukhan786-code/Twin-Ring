(()=> {
  const form = document.getElementById("accountForm");
  const loginTab = document.getElementById("loginTab");
  const registerTab = document.getElementById("registerTab");
  const confirmWrap = document.getElementById("confirmWrap");
  const confirmInput = document.getElementById("confirmPassword");
  const passwordInput = document.getElementById("password");
  const phoneInput = document.getElementById("phoneNumber");
  const submitButton = document.getElementById("submitButton");
  const formMessage = document.getElementById("formMessage");
  const accountPanel = document.getElementById("accountPanel");
  const signedInPanel = document.getElementById("signedInPanel");
  let mode = "login";

  function message(text, type = "") {
    formMessage.textContent = text;
    formMessage.className = `form-message ${type}`.trim();
  }
  function setMode(next) {
    mode = next;
    const registering = mode === "register";
    loginTab.classList.toggle("active", !registering);
    registerTab.classList.toggle("active", registering);
    loginTab.setAttribute("aria-selected", String(!registering));
    registerTab.setAttribute("aria-selected", String(registering));
    confirmWrap.hidden = !registering;
    confirmInput.required = registering;
    passwordInput.autocomplete = registering ? "new-password" : "current-password";
    document.getElementById("heading").textContent = registering ? "Create your account" : "Welcome to WinGo";
    document.getElementById("subtitle").textContent = registering
      ? "Register with your phone number to create a virtual-coin account."
      : "Sign in to view your account and virtual coin balance.";
    submitButton.textContent = registering ? "Create account" : "Log in";
    message("");
  }
  function showPlayer(player) {
    accountPanel.hidden = true;
    signedInPanel.hidden = false;
    document.getElementById("heading").textContent = "You're signed in";
    document.getElementById("subtitle").textContent = "Your player account is ready.";
    document.getElementById("signedPhone").textContent = player.phoneNumber;
    document.getElementById("signedBalance").textContent = Number(player.balanceVC).toLocaleString("en-IN");
  }
  loginTab.addEventListener("click", () => setMode("login"));
  registerTab.addEventListener("click", () => setMode("register"));

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const phoneNumber = phoneInput.value.trim();
    const password = passwordInput.value;
    if (mode === "register" && password !== confirmInput.value) {
      message("The passwords do not match.", "error");
      return;
    }
    submitButton.disabled = true;
    message(mode === "register" ? "Creating your account…" : "Signing in…");
    try {
      const response = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ phoneNumber, password })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        message(data.error || "Request failed. Please try again.", "error");
        return;
      }
      showPlayer(data.player);
    } catch {
      message("Could not reach the server. Check your connection and try again.", "error");
    } finally {
      submitButton.disabled = false;
    }
  });

  document.getElementById("logoutButton").addEventListener("click", async () => {
    const button = document.getElementById("logoutButton");
    button.disabled = true;
    const signedMessage = document.getElementById("signedMessage");
    signedMessage.textContent = "";
    try {
      const response = await fetch("/api/auth/logout", {
        method: "POST", headers: { "Accept": "application/json" }, credentials: "same-origin"
      });
      if (!response.ok) throw new Error("logout");
      signedInPanel.hidden = true;
      accountPanel.hidden = false;
      form.reset();
      setMode("login");
      document.getElementById("heading").textContent = "Welcome to WinGo";
      document.getElementById("subtitle").textContent = "Sign in or create an account to save your virtual coin balance.";
      message("You have been logged out.", "success");
    } catch {
      signedMessage.textContent = "Could not sign out. Please try again.";
      signedMessage.className = "form-message error";
    } finally {
      button.disabled = false;
    }
  });

  (async () => {
    try {
      const response = await fetch("/api/auth/me", { headers: { "Accept": "application/json" }, credentials: "same-origin" });
      const data = await response.json();
      if (response.ok && data.authenticated && data.player) showPlayer(data.player);
      else if (!response.ok) message(data.error || "Accounts need a database connection before you can sign in.", "error");
    } catch {
      message("Could not check your session. Please refresh this page.", "error");
    }
  })();
})();
