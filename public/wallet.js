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
  async function toggle() {
    if (window.launchpayWallet && provider) {
      try { if (provider.disconnect) await provider.disconnect(); } catch (e) {}
      render(null); return;
    }
    provider = getProvider();
    if (!provider) { alert("No Solana wallet found. Install Phantom, Backpack or Solflare, then try again."); return; }
    try {
      var res = await provider.connect();
      var pk = (res && res.publicKey) || provider.publicKey;
      if (!pk) throw new Error("no public key");
      render(pk.toString());
    } catch (e) { alert("Wallet connection was cancelled or failed."); }
  }
  document.addEventListener("DOMContentLoaded", function () {
    document.querySelectorAll("#connect-wallet").forEach(function (b) { b.addEventListener("click", toggle); });
    var p = getProvider();
    if (p && p.publicKey) { provider = p; render(p.publicKey.toString()); }
  });
})();
