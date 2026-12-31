(function () {
  function $(id) { return document.getElementById(id); }
  var campaign = null;
  var filter = "all";
  function money(n) { return "$" + Number(n || 0).toLocaleString("en-US"); }
  function esc(s) { var d = document.createElement("div"); d.textContent = String(s == null ? "" : s); return d.innerHTML; }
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
      b.querySelector("span").textContent = f.charAt(0).toUpperCase() + f.slice(1) + " (" + counts[f] + ")";
    });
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
          var r = await fetch("/api/campaigns/" + campaign.id + "/kols/" + b.getAttribute("data-approve") + "/approve", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
          var d = await r.json(); if (!r.ok) throw new Error((d.error && d.error.message) || "Approve failed");
          campaign = d.campaign; localStorage.setItem("launchpay-campaign", JSON.stringify(campaign)); render();
        } catch (e) { $("payout-msg").textContent = e.message; b.disabled = false; }
      });
    });
    var sb = $("sign-batch");
    if (sb) sb.querySelector("span").textContent = "Sign batch (" + money(sum(approved)) + ")";
  }
  async function load() {
    try {
      var saved = JSON.parse(localStorage.getItem("launchpay-campaign") || "null");
      if (saved && saved.id) campaign = saved;
      var r = await fetch("/api/campaigns");
      if (r.ok) {
        var d = await r.json();
        var list = d.campaigns || [];
        if (campaign) campaign = list.find(function (c) { return c.id === campaign.id; }) || campaign;
        else if (list.length) campaign = list[list.length - 1];
        if (campaign) localStorage.setItem("launchpay-campaign", JSON.stringify(campaign));
      }
    } catch (e) {}
    render();
  }
  function statusBox() {
    fetch("/api/payouts/status").then(function (r) { return r.json(); }).then(function (d) {
      if (!d.transfers || !d.transfers.length) return;
      var box = document.createElement("div");
      box.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:9999;background:#09090B;color:#fff;padding:14px 16px;border-radius:12px;font:14px system-ui;min-width:240px";
      box.innerHTML = "<b>Live payout status</b>" + d.transfers.map(function (t) {
        var p = t.progress ? " · hops " + t.progress.hops.done + "/" + t.progress.hops.total : "";
        return "<div style='margin-top:6px;color:#d4d4d8'>" + esc(t.status) + p + "</div>";
      }).join("");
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
            creatorCount: $("creator-count").value || null, deadline: $("deadline").value || null })
        });
        var d = await r.json().catch(function () { return {}; });
        if (!r.ok) throw new Error((d.error && d.error.message) || "Create failed");
        campaign = d.campaign;
        localStorage.setItem("launchpay-campaign", JSON.stringify(campaign));
        msg.textContent = "Campaign created. ID: " + campaign.id;
        msg.style.color = "#067647";
        render();
      } catch (err) { msg.textContent = err.message; msg.style.color = "#b42318"; }
    });
    $("copy-invite").addEventListener("click", async function () {
      var label = $("copy-invite-label");
      if (!campaign) { $("payout-msg").textContent = "Create a campaign first, then copy the invite link."; return; }
      var link = location.origin + "/creator.html?campaign=" + campaign.id;
      try { await navigator.clipboard.writeText(link); label.textContent = "Link copied"; }
      catch (e) { $("payout-msg").textContent = "Invite link: " + link; label.textContent = "Copy creator invite link"; return; }
      setTimeout(function () { label.textContent = "Copy creator invite link"; }, 2000);
    });
    $("sign-batch").addEventListener("click", async function () {
      var out = $("payout-msg");
      var approved = campaign ? (campaign.kols || []).filter(function (k) { return k.status === "approved"; }) : [];
      if (!approved.length) { out.textContent = "No approved creators yet. Invite creators, verify their posts, approve them, then sign the batch."; return; }
      if (!window.launchpayWallet) { out.textContent = "Connect your wallet first — it is the refund address for this payout."; return; }
      out.textContent = "Creating payout...";
      try {
        var body = { refundAddress: window.launchpayWallet, referenceId: campaign.id,
          destinations: approved.map(function (k) { return { address: k.wallet, amount: k.amountRaw }; }) };
        if (campaign.token !== "SOL") body.tokenMint = campaign.mint;
        var r = await fetch("/api/payouts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        var d = await r.json().catch(function () { return {}; });
        if (!r.ok) throw new Error((d.error && d.error.message) || "Payout creation failed");
        var t = d.transfer || {};
        var pay = t.payment || {};
        out.textContent = "Payout created (" + (t.transferId || t.id || "") + "). Send " +
          (pay.amount ? pay.amount + " (raw units) " : "the quoted amount ") + "to " + (pay.address || "the payment address in the response") +
          (t.payBy ? " before " + t.payBy : "") + ". Funds route to approved creators after payment.";
      } catch (err) { out.textContent = err.message; }
    });
    load(); statusBox();
  });
})();
