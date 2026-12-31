"use strict";
// LaunchPay demo client. All rendering uses textContent (no innerHTML with user data).
const state = { campaign: null, kols: [] };

const $ = (id) => document.getElementById(id);

function setMsg(id, text, isError = false) {
  const el = $(id);
  el.textContent = text;
  el.classList.toggle("error", isError);
}

async function postJson(path, body) {
  const res = await fetch(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": crypto.randomUUID(),
    },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `Request failed (${res.status})`);
  return data;
}

function renderKols() {
  const table = $("kol-table");
  const tbody = table.querySelector("tbody");
  tbody.replaceChildren();
  $("status-empty").hidden = state.kols.length > 0;
  table.hidden = state.kols.length === 0;
  $("export-btn").hidden = state.kols.length === 0;
  for (const kol of state.kols) {
    const tr = document.createElement("tr");
    const cells = [kol.handle, `${kol.amount} ${state.campaign.token}`, kol.status];
    for (const text of cells) {
      const td = document.createElement("td");
      td.textContent = text;
      tr.appendChild(td);
    }
    const action = document.createElement("td");
    if (kol.status === "submitted") {
      const btn = document.createElement("button");
      btn.className = "approve";
      btn.textContent = "Verify + approve";
      btn.addEventListener("click", () => { kol.status = "approved"; renderKols(); });
      action.appendChild(btn);
    }
    tr.appendChild(action);
    tbody.appendChild(tr);
  }
}

$("campaign-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  try {
    const { campaign } = await postJson("/api/campaigns", {
      name: f.get("name"), token: f.get("token"),
      budget: f.get("budget"), hops: Number(f.get("hops")),
    });
    state.campaign = campaign;
    state.kols = [];
    renderKols();
    setMsg("campaign-msg", `Campaign created: ${campaign.name} (${campaign.budget} ${campaign.token})`);
  } catch (err) { setMsg("campaign-msg", err.message, true); }
});

$("kol-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!state.campaign) return setMsg("kol-msg", "Create a campaign first.", true);
  const f = new FormData(e.target);
  try {
    const { kol } = await postJson(`/api/campaigns/${state.campaign.id}/kols`, {
      handle: f.get("handle"), wallet: f.get("wallet"),
      postUrl: f.get("postUrl"), amount: f.get("amount"),
    });
    state.kols.push(kol);
    renderKols();
    const est = await postJson("/api/estimate", {
      token: state.campaign.token, amount: kol.amount, hops: state.campaign.hops,
    });
    setMsg("kol-msg", `${kol.handle} submitted. Routing fee estimate: ${(Number(kol.amount) * 0.005).toLocaleString()} ${campaign.token} (0.5%).`);
    $("fee-line").textContent = "Live quote + signing happens with MultiHopper before any payout.";
  } catch (err) { setMsg("kol-msg", err.message, true); }
});

$("export-btn").addEventListener("click", () => {
  const rows = [["handle", "wallet", "post_url", "amount", "token", "status"]];
  for (const k of state.kols) rows.push([k.handle, k.wallet, k.postUrl, k.amount, state.campaign.token, k.status]);
  const csv = rows.map((r) => r.map((c) => `"${String(c).replaceAll('"', '""')}"`).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "launchpay-proof-pack.csv";
  a.click();
  URL.revokeObjectURL(url);
});
