document.getElementById("creator-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const msg = document.getElementById("creator-msg");
  try {
    const r = await fetch(`/api/campaigns/${encodeURIComponent(f.get("campaignId"))}/kols`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
      body: JSON.stringify({ handle: f.get("handle"), wallet: f.get("wallet"), postUrl: f.get("postUrl"), amount: f.get("amount") })
    });
    const data = await r.json();
    msg.textContent = r.ok ? "Submitted. The team will verify your post before payout." : (data.error?.message || "Submission failed. Check the campaign ID.");
    msg.classList.toggle("error", !r.ok);
  } catch { msg.textContent = "Network error. Try again."; msg.classList.add("error"); }
});
