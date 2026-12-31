(function(){
  var box=document.createElement("div");
  box.style.cssText="position:fixed;right:16px;bottom:16px;z-index:9999;background:#09090B;color:#fff;padding:14px 16px;border-radius:12px;font:14px system-ui;min-width:240px;box-shadow:0 8px 30px rgba(0,0,0,.25)";
  box.innerHTML="<b>Live payout status</b><div id='lp-status' style='margin-top:6px;color:#d4d4d8'>loading…</div>";
  document.body.appendChild(box);
  function tick(){
    fetch("/api/payouts/status").then(r=>r.json()).then(d=>{
      var el=document.getElementById("lp-status");
      if(!d.transfers||!d.transfers.length){el.textContent="No payouts yet";return;}
      el.innerHTML=d.transfers.map(t=>{
        var p=t.progress?(" · hops "+t.progress.hops.done+"/"+t.progress.hops.total):"";
        return t.status+p+" · "+(Number(t.amount)/1e9)+" SOL";
      }).join("<br>");
    }).catch(()=>{document.getElementById("lp-status").textContent="status unavailable";});
  }
  tick(); setInterval(tick,10000);
})();
