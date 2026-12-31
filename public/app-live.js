(function () {
  function $(id) { return document.getElementById(id); }
  var campaign = null;
  var filter = "all";
  function money(n) { return "$" + Number(n || 0).toLocaleString("en-US"); }
  // Escape for HTML text AND attribute contexts (quotes included).
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  // Owner tokens: returned once at campaign creation, kept per campaign in
  // this browser only. Approve/payout/status send it as x-owner-token.
  function ownerTokens() {
    try { return JSON.parse(localStorage.getItem("launchpay-owner-tokens") || "{}"); } catch (e) { return {}; }
  }
  function ownerToken(id) { return id ? ownerTokens()[id] || null : null; }
  function saveOwnerToken(id, token) {
    if (!id || !token) return;
    var all = ownerTokens(); all[id] = token;
    localStorage.setItem("launchpay-owner-tokens", JSON.stringify(all));
  }
  function ownerHeaders(id) {
    var t = ownerToken(id);
    return t ? { "x-owner-token": t } : {};
  }
  function setPayoutMsg(text, kind) {
    var out = $("payout-msg");
    if (!out) return;
    var msg = String(text || "").trim();
    if (!msg) { out.textContent = ""; out.style.display = "none"; return; }
    msg = msg.charAt(0).toUpperCase() + msg.slice(1);
    if (!/[.!?]$/.test(msg) && msg.indexOf("http") === -1) msg += ".";
    out.textContent = msg;
    out.style.display = "block";
    out.style.margin = "16px 24px 20px";
    out.style.padding = "12px 14px";
    out.style.borderRadius = "8px";
    out.style.font = "14px/1.5 system-ui";
    out.style.overflowWrap = "anywhere";
    if (kind === "error") {
      out.style.background = "#fef3f2"; out.style.border = "1px solid #fecdca"; out.style.color = "#b42318";
    } else if (kind === "success") {
      out.style.background = "#ecfdf3"; out.style.border = "1px solid #abefc6"; out.style.color = "#067647";
    } else {
      out.style.background = "#fafafa"; out.style.border = "1px solid #e4e4e7"; out.style.color = "#09090b";
    }
  }
  function render() {
    var kols = campaign ? (campaign.kols || []) : [];
    var approved = kols.filter(function (k) { return k.status === "approved"; });
    var paid = kols.filter(function (k) { return k.status === "paid"; });
    var sum = function (arr) { return arr.reduce(function (a, k) { return a + Number(k.amount || 0); }, 0); };
    $("campaign-id-label").textContent = "Campaign ID: " + (campaign ? campaign.id : "—");
    $("campaign-status-text").textContent = campaign
      ? campaign.name + " · " + campaign.token + " · " + kols.length + " creator(s) submitted"
      : "No campaign yet — create one to begin";
    $("kpi-budget").textContent = campaign ? money(campaign.budget) : "$0";
    $("kpi-approved").textContent = money(sum(approved));
    $("kpi-paid").textContent = money(sum(paid));
    $("kpi-creators").textContent = String(kols.length);
    var budget = campaign ? Number(campaign.budget || 0) : 0;
    var committed = sum(approved) + sum(paid);
    var pct = budget > 0 ? Math.min(100, Math.round(committed / budget * 100)) : 0;
    $("budget-progress-text").textContent = money(committed) + " / " + money(budget) + " " + (campaign ? campaign.token : "USDC");
    $("budget-progressbar").setAttribute("aria-valuenow", String(pct));
    $("budget-progress-fill").style.width = pct + "%";
    var counts = { all: kols.length, paid: paid.length, verified: approved.length, awaiting: kols.filter(function (k) { return k.status === "submitted"; }).length };
    document.querySelectorAll(".filter-tab").forEach(function (b) {
      var f = b.getAttribute("data-filter");
      var on = f === filter;
      b.querySelector("span").textContent = f.charAt(0).toUpperCase() + f.slice(1) + " (" + counts[f] + ")";
      b.classList.toggle("bg-light-surface-container", on);
      b.classList.toggle("text-light-on-surface", on);
      b.classList.toggle("bg-light-surface", !on);
      b.classList.toggle("text-light-on-surface-variant", !on);
      b.style.backgroundColor = on ? "#e9e9ec" : "#ffffff";
      b.style.color = on ? "#09090b" : "#52525b";
      b.style.fontWeight = on ? "600" : "400";
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    var payoutMsg = $("payout-msg");
    if (approved.length && payoutMsg && /^No approved creators/i.test(payoutMsg.textContent.trim())) {
      setPayoutMsg(approved.length + " creator(s) approved — ready to sign the batch.", "success");
    }
    var rows = kols.filter(function (k) {
      return filter === "all" || (filter === "verified" && k.status === "approved") ||
        (filter === "awaiting" && k.status === "submitted") || (filter === "paid" && k.status === "paid");
    });
    $("creator-tbody").innerHTML = rows.length ? rows.map(function (k) {
      var action = k.status === "submitted"
        ? ' <button type="button" data-approve="' + esc(k.id) + '" style="border:1px solid #d4d4d8;border-radius:6px;padding:2px 10px">Approve</button>' : "";
      return "<tr><td style='padding:12px 24px'>" + esc(k.handle) + "</td><td style='padding:12px 24px'><a href='" + esc(k.postUrl) + "' target='_blank' rel='noopener' style='text-decoration:underline'>Post</a></td><td style='padding:12px 24px;font-family:monospace'>" +
        esc(k.wallet.slice(0, 4) + "..." + k.wallet.slice(-4)) + "</td><td style='padding:12px 24px;text-align:right'>" + esc(k.amount) +
        "</td><td style='padding:12px 24px;text-align:right'>" + esc(k.status) + action + "</td></tr>";
    }).join("") : "<tr><td colspan='5' style='padding:24px;text-align:center;color:#52525b'>" +
      (campaign ? "No creators in this view yet. Share the invite link." : "No creators yet. Create a campaign, then share the invite link.") + "</td></tr>";
    document.querySelectorAll("[data-approve]").forEach(function (b) {
      b.addEventListener("click", async function () {
        b.disabled = true;
        try {
          var r = await fetch("/api/campaigns/" + campaign.id + "/kols/" + b.getAttribute("data-approve") + "/approve", { method: "POST", headers: Object.assign({ "Content-Type": "application/json" }, ownerHeaders(campaign.id)), body: "{}" });
          var d = await r.json(); if (!r.ok) throw new Error((d.error && d.error.message) || "Approve failed");
          campaign = d.campaign; localStorage.setItem("launchpay-campaign", JSON.stringify(campaign)); render();
          var approvedNow = (campaign.kols || []).filter(function (k) { return k.status === "approved"; }).length;
          setPayoutMsg(approvedNow + " creator(s) approved — ready to sign the batch.", "success");
        } catch (e) { setPayoutMsg(e.message, "error"); b.disabled = false; }
      });
    });
    var sb = $("sign-batch");
    if (sb) sb.querySelector("span").textContent = "Sign batch (" + money(sum(approved)) + ")";
  }
  async function load() {
    // Only campaigns this browser owns (has the owner token for) load in
    // full. The public list no longer carries creator data, and campaigns
    // created before owner tokens existed cannot be managed anymore.
    try {
      var saved = JSON.parse(localStorage.getItem("launchpay-campaign") || "null");
      var tokens = ownerTokens();
      var id = saved && saved.id && tokens[saved.id] ? saved.id : Object.keys(tokens).pop();
      if (id) {
        var r = await fetch("/api/campaigns/" + id, { headers: ownerHeaders(id) });
        if (r.ok) {
          var d = await r.json();
          campaign = d.campaign;
          localStorage.setItem("launchpay-campaign", JSON.stringify(campaign));
        }
      }
    } catch (e) {}
    render();
  }
  function statusBox() {
    if (!campaign || !ownerToken(campaign.id)) return;
    fetch("/api/payouts/status?campaignId=" + encodeURIComponent(campaign.id),
      { headers: ownerHeaders(campaign.id) })
      .then(function (r) { return r.json(); }).then(function (d) {
        if (!d.transfers || !d.transfers.length) return;
        var box = document.createElement("div");
        box.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:9999;background:#09090B;color:#fff;padding:14px 16px;border-radius:12px;font:14px system-ui;min-width:240px";
        var title = document.createElement("b");
        title.textContent = "Live payout status";
        box.appendChild(title);
        d.transfers.forEach(function (t) {
          var row = document.createElement("div");
          row.style.cssText = "margin-top:6px;color:#d4d4d8";
          var p = t.progress ? " · hops " + t.progress.hops.done + "/" + t.progress.hops.total : "";
          row.textContent = t.status + p;
          box.appendChild(row);
        });
        document.body.appendChild(box);
      }).catch(function () {});
  }
  document.addEventListener("DOMContentLoaded", function () {
    $("campaign-token").addEventListener("change", function () {
      $("budget-label").textContent = "Total " + this.value + " budget";
    });
    document.querySelectorAll(".filter-tab").forEach(function (b) {
      b.addEventListener("click", function () { filter = b.getAttribute("data-filter"); render(); });
    });
    $("campaign-form").addEventListener("submit", async function (e) {
      e.preventDefault();
      var msg = $("campaign-msg");
      var name = $("campaign-name").value.trim(), budget = $("total-budget").value.trim().replace(/,/g, "");
      if (!name || !budget) { msg.textContent = "Campaign name and budget are required."; msg.style.color = "#b42318"; return; }
      msg.textContent = "Creating..."; msg.style.color = "";
      try {
        var r = await fetch("/api/campaigns", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": (crypto.randomUUID ? crypto.randomUUID() : "id-" + Date.now()) },
          body: JSON.stringify({ name: name, token: $("campaign-token").value, budget: budget, hops: 3,
            creatorCount: $("creator-count").value ? Number($("creator-count").value) : null,
            deadline: $("deadline").value || null })
        });
        var d = await r.json().catch(function () { return {}; });
        if (!r.ok) throw new Error((d.error && d.error.message) || "Create failed");
        campaign = d.campaign;
        saveOwnerToken(campaign.id, d.ownerToken);
        localStorage.setItem("launchpay-campaign", JSON.stringify(campaign));
        msg.textContent = "Campaign created. ID: " + campaign.id;
        msg.style.color = "#067647";
        render();
      } catch (err) { msg.textContent = err.message; msg.style.color = "#b42318"; }
    });
    $("copy-invite").addEventListener("click", async function () {
      var label = $("copy-invite-label");
      if (!campaign) { setPayoutMsg("Create a campaign first, then copy the invite link.", "error"); return; }
      var link = location.origin + "/creator.html?campaign=" + campaign.id;
      try { await navigator.clipboard.writeText(link); label.textContent = "Link copied"; }
      catch (e) { setPayoutMsg("Invite link: " + link); label.textContent = "Copy creator invite link"; return; }
      setTimeout(function () { label.textContent = "Copy creator invite link"; }, 2000);
    });
    $("sign-batch").addEventListener("click", async function () {
      var approved = campaign ? (campaign.kols || []).filter(function (k) { return k.status === "approved"; }) : [];
      if (!approved.length) { setPayoutMsg("No approved creators yet. Invite creators, verify their posts, approve them, then sign the batch.", "error"); return; }
      if (!window.launchpayWallet) { setPayoutMsg("Connect your wallet first — it is the refund address for this payout.", "error"); return; }
      setPayoutMsg("Creating payout...");
      try {
        var body = { campaignId: campaign.id, refundAddress: window.launchpayWallet, token: campaign.token,
          destinations: approved.map(function (k) { return { address: k.wallet, amount: k.amountRaw }; }) };
        // One idempotency key per payout attempt, reused across retries so a
        // double-click or network retry can never create a second payout.
        var keyName = "launchpay-payout-key-" + campaign.id;
        var idemKey = localStorage.getItem(keyName);
        if (!idemKey) {
          idemKey = crypto.randomUUID ? crypto.randomUUID() : "id-" + Date.now();
          localStorage.setItem(keyName, idemKey);
        }
        var r = await fetch("/api/payouts", { method: "POST",
          headers: Object.assign({ "Content-Type": "application/json", "Idempotency-Key": idemKey }, ownerHeaders(campaign.id)),
          body: JSON.stringify(body) });
        var d = await r.json().catch(function () { return {}; });
        if (!r.ok) throw new Error((d.error && d.error.message) || "Payout creation failed");
        localStorage.removeItem(keyName);
        var t = d.transfer || {};
        var pay = t.payment || {};
        setPayoutMsg("Payout created (" + (t.transferId || t.id || "") + "). Send " +
          (pay.amount ? pay.amount + " (raw units) " : "the quoted amount ") + "to " + (pay.address || "the payment address in the response") +
          (t.payBy ? " before " + t.payBy : "") + ". Funds route to approved creators after payment.", "success");
      } catch (err) { setPayoutMsg(err.message, "error"); }
    });
    load().then(statusBox);
  });
})();
