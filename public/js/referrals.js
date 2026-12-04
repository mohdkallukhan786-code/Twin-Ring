(() => {
  const $ = id => document.getElementById(id);
  const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
  async function load() {
    try {
      const response = await fetch("/api/referrals/me", { credentials: "same-origin", headers: { Accept: "application/json" } });
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) { const target=new URL("/account.html",location.origin);target.searchParams.set("return",location.pathname+location.search);location.replace(target.pathname+target.search);return; }
      if (!response.ok) throw new Error(data.error || "Could not load invitations.");
      const dailyResponse = await fetch("/api/referrals/daily-reward", { credentials: "same-origin", headers: { Accept: "application/json" } });
      const daily = await dailyResponse.json().catch(() => ({}));
      if (dailyResponse.ok && daily.available && daily.campaign) {
        $("dailyRewardCard").hidden = false;
        $("dailyRewardTitle").textContent = daily.campaign.title;
        $("dailyRewardDescription").textContent = daily.campaign.description;
        $("dailyRewardAmount").textContent = Number(daily.campaign.amountVC).toLocaleString("en-IN") + " VC";
        $("claimDailyReward").disabled = !daily.campaign.claimed;
        $("claimDailyReward").textContent = daily.campaign.claimed ? "Already claimed today" : "Claim daily reward";
      }
      $("referralCode").textContent = data.referralCode;
      $("referralLink").value = data.referralLink;
      ["copyCode","copyLink","shareLink"].forEach(id => $(id).disabled = false);
      $("totalInvited").textContent = data.summary.total;
      $("qualifiedInvited").textContent = data.summary.qualified;
      $("rewardedInvited").textContent = data.summary.rewarded;
      $("rewardNotice").textContent = data.rewardNotice;
      $("referralRewardTotal").textContent = Number(data.rewardTotalVC||0).toLocaleString("en-IN") + " VC";
      $("referralRewardHistory").innerHTML = data.rewards.length ? data.rewards.map(item => `<div class="referral-row"><div><strong>${Number(item.rewardVC).toLocaleString("en-IN")} VC · ${item.recipientRole==='referee'?'Invited player reward':'Inviter reward'} · Deposit ${item.depositNumber}</strong><small>${Number(item.percentage)}% of ${Number(item.depositAmountVC).toLocaleString("en-IN")} VC · ${new Date(item.createdAt).toLocaleDateString()}</small></div><span class="referral-status">Credited</span></div>`).join("") : '<div class="page-empty">No rewards credited yet.</div>';
      $("referralList").innerHTML = data.referrals.length ? data.referrals.map(item => `<div class="referral-row"><div><strong>${escapeHTML(item.phoneNumber)}</strong><small>${new Date(item.createdAt).toLocaleDateString()}</small></div><span class="referral-status">${escapeHTML(item.status)}</span></div>`).join("") : '<div class="page-empty">No one has joined through your code yet.</div>';
    } catch (error) { $("referralList").textContent = error.message || "Could not load invitations."; }
  }
  $("claimDailyReward")?.addEventListener("click", async () => {
    const button = $("claimDailyReward"); button.disabled = true;
    try { const response = await fetch("/api/referrals/daily-reward/claim", { method:"POST", credentials:"same-origin", headers:{"Content-Type":"application/json",Accept:"application/json"}, body:"{}" }); const data=await response.json().catch(()=>({})); if(!response.ok) throw new Error(data.error||"Could not claim reward."); $("dailyRewardStatus").textContent = data.message + " Balance: " + Number(data.balanceVC).toLocaleString("en-IN") + " VC"; button.textContent="Already claimed today"; }
    catch(error){ $("dailyRewardStatus").textContent=error.message; button.disabled=false; }
  });
  async function copy(value, button) { try { await navigator.clipboard.writeText(value); const old=button.textContent; button.textContent="Copied"; setTimeout(()=>button.textContent=old,1400); } catch { window.prompt("Copy this invitation:", value); } }
  $("copyCode").addEventListener("click", () => copy($("referralCode").textContent, $("copyCode")));
  $("copyLink").addEventListener("click", () => copy($("referralLink").value, $("copyLink")));
  $("shareLink").addEventListener("click", async () => { const url=$("referralLink").value; if (navigator.share) { try { await navigator.share({ title:"Join me on WinGo", text:"Create your WinGo account using my invitation link.", url }); } catch {} } else copy(url, $("shareLink")); });
  load();
})();