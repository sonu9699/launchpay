(function () {
  var provider = null;
  function getProvider() {
    if (window.solana && (window.solana.isPhantom || window.solana.isBackpack || window.solana.connect)) return window.solana;
    if (window.solflare && window.solflare.connect) return window.solflare;
    return null;
  }
  function short(a) { return a.slice(0, 4) + "..." + a.slice(-4); }
  function render(addr) {
    document.querySelectorAll("#connect-wallet").forEach(function (b) {
      b.textContent = addr ? short(addr) + " · Disconnect" : "Connect Wallet";
      b.title = addr || "Connect Phantom, Backpack or Solflare";
    });
    window.launchpayWallet = addr || null;
  }
  function toast(msg){var d=document.createElement("div");d.textContent=msg;d.style.cssText="position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#111;color:#fff;padding:12px 18px;border-radius:10px;font-size:14px;z-index:9999;max-width:90vw;text-align:center";document.body.appendChild(d);setTimeout(function(){d.remove()},5000);}
  async function toggle() {
    if (window.launchpayWallet && provider) {
      try { if (provider.disconnect) await provider.disconnect(); } catch (e) {}
      render(null); return;
    }
    provider = getProvider();
    if (!provider) { toast("No Solana wallet found. Install Phantom, Backpack or Solflare, then try again."); return; }
    try {
      var res = await provider.connect();
      var pk = (res && res.publicKey) || provider.publicKey;
      if (!pk) throw new Error("no public key");
      render(pk.toString());
    } catch (e) { toast("Wallet connection was cancelled or failed."); }
  }
  document.addEventListener("DOMContentLoaded", function () {
    document.querySelectorAll("#connect-wallet").forEach(function (b) { b.addEventListener("click", toggle); });
    var p = getProvider();
    if (p && p.publicKey) { provider = p; render(p.publicKey.toString()); }
  });
})();
