(() => {
  const $ = id => document.getElementById(id);
  const setText = (id, value) => { const node = $(id); if (node) node.textContent = value; };
  const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
  async function load() {
    try {
      const response = await fetch("/api/referrals/me", { credentials: "same-origin", headers: { Accept: "application/json" } });
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) { const target=new URL("/account.html",location.origin);target.searchParams.set("return",location.pathname+location.search);location.replace(target.pathname+target.search);return; }
      if (!response.ok) throw new Error(data.error || "Could not load invitations.");

      // Daily-reward UI is optional on this page. Do not fail the entire referral
      // screen when the campaign is enabled but its optional card is not present.
      const dailyResponse = await fetch("/api/referrals/daily-reward", { credentials: "same-origin", headers: { Accept: "application/json" } });
      const daily = await dailyResponse.json().catch(() => ({}));
      if (dailyResponse.ok && daily.available && daily.campaign && $("dailyRewardCard")) {
        $("dailyRewardCard").hidden = false;
        setText("dailyRewardTitle", daily.campaign.title || "Daily reward");
        setText("dailyRewardDescription", daily.campaign.description || "");
        setText("dailyRewardAmount", Number(daily.campaign.amountVC || 0).toLocaleString("en-IN") + " VC");
        const claimButton = $("claimDailyReward");
        if (claimButton) {
          claimButton.disabled = !!daily.campaign.claimed;
          claimButton.textContent = daily.campaign.claimed ? "Already claimed today" : "Claim daily reward";
        }
      }

      setText("referralCode", data.referralCode || "—");
      const referralLink = $("referralLink");
      if (referralLink) referralLink.value = data.referralLink || "";
      ["copyCode","copyLink","shareLink"].forEach(id => { const button = $(id); if (button) button.disabled = false; });
      setText("totalInvited", data.summary?.total ?? 0);
      setText("qualifiedInvited", data.summary?.qualified ?? 0);
      setText("rewardedInvited", data.summary?.rewarded ?? 0);
      setText("rewardNotice", data.rewardNotice || "");

      // Reward total/history are optional legacy slots. The current page markup
      // does not include them, so update them only when a matching element exists.
      setText("referralRewardTotal", Number(data.rewardTotalVC || 0).toLocaleString("en-IN") + " VC");
      const rewardHistory = $("referralRewardHistory");
      if (rewardHistory) {
        const rewards = Array.isArray(data.rewards) ? data.rewards : [];
        rewardHistory.innerHTML = rewards.length ? rewards.map(item => `<div class="referral-row"><div><strong>${Number(item.rewardVC).toLocaleString("en-IN")} VC · ${item.recipientRole==='referee'?'Invited player reward':'Inviter reward'} · Deposit ${item.depositNumber}</strong><small>${Number(item.percentage)}% of ${Number(item.depositAmountVC).toLocaleString("en-IN")} VC · ${new Date(item.createdAt).toLocaleDateString()}</small></div><span class="referral-status">Credited</span></div>`).join("") : '<div class="page-empty">No rewards credited yet.</div>';
      }

      const referrals = Array.isArray(data.referrals) ? data.referrals : [];
      const referralList = $("referralList");
      if (referralList) referralList.innerHTML = referrals.length ? referrals.map(item => `<div class="referral-row"><div><strong>${escapeHTML(item.phoneNumber)}</strong><small>${new Date(item.createdAt).toLocaleDateString()}</small></div><span class="referral-status">${escapeHTML(item.status)}</span></div>`).join("") : '<div class="page-empty">No one has joined through your code yet.</div>';
    } catch (error) {
      const referralList = $("referralList");
      if (referralList) referralList.textContent = error.message || "Could not load invitations.";
    }
  }
  $("claimDailyReward")?.addEventListener("click", async () => {
    const button = $("claimDailyReward"); button.disabled = true;
    try { const response = await fetch("/api/referrals/daily-reward/claim", { method:"POST", credentials:"same-origin", headers:{"Content-Type":"application/json",Accept:"application/json"}, body:"{}" }); const data=await response.json().catch(()=>({})); if(!response.ok) throw new Error(data.error||"Could not claim reward."); setText("dailyRewardStatus", (data.message || "Reward claimed.") + " Balance: " + Number(data.balanceVC || 0).toLocaleString("en-IN") + " VC"); button.textContent="Already claimed today"; }
    catch(error){ setText("dailyRewardStatus", error.message); button.disabled=false; }
  });
  async function copy(value, button) { try { await navigator.clipboard.writeText(value); const old=button.textContent; button.textContent="Copied"; setTimeout(()=>button.textContent=old,1400); } catch { window.prompt("Copy this invitation:", value); } }
  $("copyCode")?.addEventListener("click", () => copy($("referralCode")?.textContent || "", $("copyCode")));
  $("copyLink")?.addEventListener("click", () => copy($("referralLink")?.value || "", $("copyLink")));
  $("shareLink")?.addEventListener("click", async () => { const url=$("referralLink")?.value || ""; if (navigator.share) { try { await navigator.share({ title:"Join me on WinGo", text:"Create your WinGo account using my invitation link.", url }); } catch {} } else copy(url, $("shareLink")); });
  load();
})();
