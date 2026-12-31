(function () {
  function $(id) { return document.getElementById(id); }
  document.addEventListener("DOMContentLoaded", function () {
    var cid = new URLSearchParams(location.search).get("campaign");
    if (cid) $("campaign-id").value = cid;
    $("creator-form").addEventListener("submit", async function (e) {
      e.preventDefault();
      var msg = $("creator-msg");
      var id = $("campaign-id").value.trim();
      if (!id) { msg.textContent = "Campaign ID is required — use the invite link from the team."; msg.style.color = "#b42318"; return; }
      msg.textContent = "Submitting..."; msg.style.color = "";
      try {
        var r = await fetch("/api/campaigns/" + encodeURIComponent(id) + "/kols", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": (crypto.randomUUID ? crypto.randomUUID() : "id-" + Date.now()) },
          body: JSON.stringify({
            handle: $("creator-handle").value.trim(),
            wallet: $("solana-wallet").value.trim(),
            postUrl: $("post-url").value.trim(),
            amount: $("agreed-amount").value.trim().replace(/,/g, "")
          })
        });
        var d = await r.json().catch(function () { return {}; });
        if (!r.ok) throw new Error((d.error && d.error.message) || "Submission failed");
        msg.textContent = "Submitted. The team will verify your post and approve your payout.";
        msg.style.color = "#067647";
        e.target.reset(); if (cid) $("campaign-id").value = cid;
      } catch (err) { msg.textContent = err.message; msg.style.color = "#b42318"; }
    });
  });
})();
