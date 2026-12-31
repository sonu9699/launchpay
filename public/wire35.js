document.addEventListener("submit",e=>e.preventDefault(),true);
document.querySelectorAll("button").forEach(b=>{const t=b.textContent.trim();const go=u=>b.addEventListener("click",()=>location.href=u);if(t==="Start campaign"||t==="Live demo")go("/app.html");if(/security/i.test(t))go("/security.html");if(t==="For creators"||t==="Creator intake")go("/creator.html")});
async function post(path, body) {
  const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify(body) });
  return { ok: r.ok, data: await r.json().catch(() => ({})) };
}
function note(form, text, bad) {
  let el = form.querySelector(".wire-msg");
  if (!el) { el = document.createElement("p"); el.className = "wire-msg"; el.style.cssText = "font-size:14px;margin-top:4px"; form.appendChild(el); }
  el.textContent = text; el.style.color = bad ? "#b42318" : "#067647";
}
const cf = document.querySelector("form");
if (document.getElementById("campaign-name") && cf) {
  cf.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = document.getElementById("campaign-name").value.trim();
    const budget = document.getElementById("total-budget").value.replace(/,/g, "").trim();
    if (!name || !budget) return note(cf, "Campaign name and budget are required.", true);
    const { ok, data } = await post("/api/campaigns", { name, token: "USDC", budget, hops: 3 });
    note(cf, ok ? `Campaign created. ID: ${data.campaign.id} — share this ID with creators.` : (data.error?.message || "Could not create campaign."), !ok);
  });
}
if (document.getElementById("campaign-id") && cf) {
  cf.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = document.getElementById("campaign-id").value.trim();
    const body = { handle: document.getElementById("creator-handle").value.trim(), wallet: document.getElementById("solana-wallet").value.trim(), postUrl: document.getElementById("post-url").value.trim(), amount: document.getElementById("agreed-amount").value.replace(/,/g, "").trim() };
    if (!id || !body.handle || !body.wallet || !body.postUrl || !body.amount) return note(cf, "Fill every field before submitting.", true);
    const { ok, data } = await post(`/api/campaigns/${encodeURIComponent(id)}/kols`, body);
    note(cf, ok ? "Submitted. The team will verify your post before payout." : (data.error?.message || "Submission failed. Check the campaign ID."), !ok);
  });
}
// Smooth UX: button loading state + copy campaign ID
document.querySelectorAll("form").forEach(f=>f.addEventListener("submit",()=>{const b=f.querySelector('button[type="submit"]');if(b){b.dataset.t=b.textContent;b.textContent="Working…";b.disabled=true;setTimeout(()=>{b.textContent=b.dataset.t;b.disabled=false},1800)}}));
// All remaining buttons functional
document.querySelectorAll(".filter-tab").forEach(tab=>tab.addEventListener("click",()=>{
  const f=tab.dataset.filter;
  document.querySelectorAll("tbody tr").forEach(r=>{r.style.display=(f==="all"||r.textContent.toLowerCase().includes(f))?"":"none"});
}));
document.querySelectorAll("button").forEach(b=>{
  const t=b.textContent.trim();
  if(t.includes("Copy creator invite link")) b.addEventListener("click",async()=>{await navigator.clipboard.writeText(location.origin+"/creator.html");b.textContent="Link copied";setTimeout(()=>b.textContent=t,1500)});
  if(t.startsWith("Sign batch")) b.addEventListener("click",()=>alert("Connect your wallet first. Payout signing opens after MultiHopper devnet key is added."));
  if(t.includes("Export")) b.addEventListener("click",()=>{
    const rows=[...document.querySelectorAll("tbody tr")].map(r=>[...r.cells].map(c=>'"'+c.textContent.trim().replace(/\s+/g," ")+'"').join(","));
    const a=document.createElement("a");a.href=URL.createObjectURL(new Blob(["creator,post,wallet,amount,status\n"+rows.join("\n")],{type:"text/csv"}));a.download="launchpay-proof.csv";a.click();
  });
  if(t.includes("Connect wallet")) b.addEventListener("click",async()=>{
    if(window.solana?.isPhantom){const r=await window.solana.connect();b.textContent=r.publicKey.toString().slice(0,4)+"…"+r.publicKey.toString().slice(-4)}
    else alert("Phantom wallet not found. Install Phantom, then connect.");
  });
});
// CTA buttons (nested span) navigate
document.querySelectorAll("button").forEach(b=>{
  const t=b.textContent.trim();
  const go=u=>b.addEventListener("click",()=>location.href=u);
  if(t==="Start campaign"||t==="Live demo") go("/app.html");
  if(t.includes("security")||t.includes("Security")) go("/security.html");
  if(t==="For creators"||t==="Creator intake") go("/creator.html");
});
