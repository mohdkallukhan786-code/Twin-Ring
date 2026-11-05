(()=> {
  const form = document.getElementById("accountForm");
  const loginTab = document.getElementById("loginTab");
  const registerTab = document.getElementById("registerTab");
  const confirmWrap = document.getElementById("confirmWrap");
  const confirmInput = document.getElementById("confirmPassword");
  const passwordInput = document.getElementById("password");
  const phoneInput = document.getElementById("phoneNumber");
  const referralWrap = document.getElementById("referralCodeWrap");
  const referralInput = document.getElementById("referralCode");
  const invitedCode = new URLSearchParams(window.location.search).get("ref");
  if (invitedCode && /^[A-Z0-9]{4,12}$/i.test(invitedCode)) { referralInput.value = invitedCode.toUpperCase(); referralWrap.hidden = false; }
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
    referralWrap.hidden = !registering;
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
    // Wallet home links to dedicated deposit and withdrawal pages.
  }

  const depositForm = document.getElementById("depositForm");
  const depositMessage = document.getElementById("depositMessage");
  async function loadDepositInfo() {
    const target=document.getElementById("depositInstructions");
    try {
      const response=await fetch("/api/wallet/deposit-info",{credentials:"same-origin",headers:{Accept:"application/json"}});
      const data=await response.json().catch(()=>({}));
      target.textContent=response.ok?(data.instructions||"Deposit instructions have not been configured yet."):(data.error||"Could not load deposit instructions.");
    } catch { target.textContent="Could not load deposit instructions. Please refresh."; }
  }
  async function loadDepositHistory() {
    const box=document.getElementById("depositHistory");
    try {
      const response=await fetch("/api/wallet/history",{credentials:"same-origin",headers:{Accept:"application/json"}});
      const data=await response.json().catch(()=>({}));
      if(!response.ok){box.textContent=data.error||"Could not load deposit history.";return;}
      if(!data.requests?.length){box.textContent="No deposit requests yet.";return;}
      box.replaceChildren();
      data.requests.forEach(item=>{
        const row=document.createElement("div");row.className="request-row";
        const details=document.createElement("strong");details.textContent=`${Number(item.amountVC).toLocaleString("en-IN")} VC · UTR ${item.utr}`;
        const status=document.createElement("span");status.className=`request-status ${item.status}`;status.textContent=item.status.toUpperCase();
        const date=document.createElement("small");date.textContent=new Date(item.created_at).toLocaleString();
        row.append(details,status,date);if(item.hasScreenshot){const image=document.createElement("small");image.textContent="Screenshot attached";row.append(image);}if(item.admin_note){const note=document.createElement("small");note.textContent=`Admin note: ${item.admin_note}`;row.append(note);}box.append(row);
      });
    } catch { box.textContent="Could not load deposit history. Please refresh."; }
  }
  async function loadWalletSections(){await Promise.all([loadDepositInfo(),loadDepositHistory(),loadWithdrawalSummary(),loadWithdrawalHistory()]);}
  const withdrawalForm=document.getElementById("withdrawalForm");
  async function loadWithdrawalSummary(){
    try{
      const response=await fetch("/api/wallet/withdrawal-summary",{credentials:"same-origin",headers:{Accept:"application/json"}});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.error||"Could not load eligibility.");
      const x=data.summary||{};
      const fmt=n=>`${Number(n||0).toLocaleString("en-IN")} VC`;
      document.getElementById("withdrawEligible").textContent=fmt(x.eligibleVC);
      document.getElementById("withdrawLocked").textContent=fmt(x.lockedBonusVC);
      document.getElementById("withdrawWagerRemaining").textContent=fmt(x.wageringRemainingVC);
      document.getElementById("withdrawPlaying").textContent=fmt(x.playingBalanceVC);
      const input=document.getElementById("withdrawalAmount");
      input.max=Math.min(50000,Number(x.eligibleVC||0));
      input.placeholder=`Minimum 110 · Available ${Number(x.eligibleVC||0).toLocaleString("en-IN")} VC`;
    }catch(err){
      document.getElementById("withdrawalMessage").textContent=err.message||"Could not load eligibility.";
    }
  }
  async function loadWithdrawalHistory(){
    const box=document.getElementById("withdrawalHistory");
    try{
      const response=await fetch("/api/wallet/withdrawals",{credentials:"same-origin",headers:{Accept:"application/json"}});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.error||"Could not load withdrawal history.");
      if(!data.requests?.length){box.textContent="No withdrawal requests yet.";return;}
      box.replaceChildren();
      data.requests.forEach(item=>{
        const row=document.createElement("div");row.className="request-row";
        const details=document.createElement("strong");details.textContent=`Request #${item.id} · ${Number(item.amountVC).toLocaleString("en-IN")} VC`;
        const status=document.createElement("span");status.className=`request-status ${item.status}`;status.textContent=item.status.toUpperCase();
        const date=document.createElement("small");date.textContent=`Requested ${new Date(item.createdAt).toLocaleString()}`;
        row.append(details,status,date);
        if(item.reviewedAt){const reviewed=document.createElement("small");reviewed.textContent=`Reviewed ${new Date(item.reviewedAt).toLocaleString()}`;row.append(reviewed);}
        if(item.adminNote){const note=document.createElement("small");note.textContent=`Admin remark: ${item.adminNote}`;row.append(note);}
        box.append(row);
      });
    }catch(err){box.textContent=err.message||"Could not load withdrawal history.";}
  }
  withdrawalForm?.addEventListener("submit",async event=>{
    event.preventDefault();
    const button=document.getElementById("withdrawalButton"),messageBox=document.getElementById("withdrawalMessage");
    button.disabled=true;messageBox.className="form-message";messageBox.textContent="Submitting virtual-coin request…";
    try{
      const response=await fetch("/api/wallet/withdrawals",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify({amountVC:Number(document.getElementById("withdrawalAmount").value)})});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.error||"Could not submit request.");
      messageBox.className="form-message success";
      messageBox.textContent=`Virtual-coin request #${data.request.id} submitted. ${Number(data.request.amountVC).toLocaleString("en-IN")} VC deducted from your wallet and is pending admin review.`;
      withdrawalForm.reset();await Promise.all([loadWithdrawalSummary(),loadWithdrawalHistory()]);
      document.getElementById("signedBalance").textContent=Number(data.balanceVC).toLocaleString("en-IN");
    }catch(err){messageBox.className="form-message error";messageBox.textContent=err.message||"Network error. Please try again.";}
    finally{button.disabled=false;}
  });
  depositForm?.addEventListener("submit",async event=>{
    event.preventDefault();
    const button=document.getElementById("depositButton");button.disabled=true;depositMessage.className="form-message";depositMessage.textContent="Submitting deposit request…";
    try {
      const file=document.getElementById("depositScreenshot").files[0];let screenshot="";
      if(file){
        if(!["image/jpeg","image/png"].includes(file.type))throw new Error("Screenshot must be a JPG or PNG image.");
        if(file.size>2*1024*1024)throw new Error("Screenshot must be 2 MB or smaller.");
        screenshot=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error("Could not read screenshot."));reader.readAsDataURL(file);});
      }
      const response=await fetch("/api/wallet/deposits",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify({amountVC:Number(document.getElementById("depositAmount").value),utr:document.getElementById("depositUtr").value,screenshot})});
      const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||"Could not submit deposit request.");
      depositMessage.className="form-message success";depositMessage.textContent=`Deposit request #${data.request.id} submitted. Coins will be credited only after approval.`;depositForm.reset();await loadDepositHistory();
    } catch(err){depositMessage.className="form-message error";depositMessage.textContent=err.message||"Network error. Please try again.";}
    finally{button.disabled=false;}
  });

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
        body: JSON.stringify({ phoneNumber, password, referralCode: mode === "register" ? referralInput.value.trim() : "" })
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
