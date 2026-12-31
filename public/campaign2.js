document.addEventListener("DOMContentLoaded",()=>{
 const f=document.querySelector("form"); if(!f) return;
 f.addEventListener("submit",async e=>{e.preventDefault();
  const name=document.getElementById("campaign-name")?.value.trim();
  const budget=document.getElementById("total-budget")?.value.replace(/,/g,"").trim();
  const msg=document.createElement("p"); msg.style.cssText="font-size:15px;font-weight:600;margin-top:8px"; f.appendChild(msg);
  if(!name||!budget){msg.textContent="Campaign name and budget are required.";msg.style.color="#b42318";return}
  const r=await fetch("/api/campaigns",{method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":(crypto.randomUUID?crypto.randomUUID():"id-"+Date.now())},body:JSON.stringify({name,token:"USDC",budget,hops:3})});
  const d=await r.json().catch(()=>({}));
  msg.textContent=r.ok?("Campaign created. ID: "+d.campaign.id):(d.error?.message||"Could not create campaign.");
  msg.style.color=r.ok?"#067647":"#b42318";
 });
});
document.addEventListener("DOMContentLoaded",()=>{
 const b=document.getElementById("create-btn"); if(!b) return;
 b.addEventListener("click",async()=>{
  const name=document.getElementById("campaign-name")?.value.trim();
  const budget=document.getElementById("total-budget")?.value.replace(/,/g,"").trim();
  let msg=document.getElementById("create-msg");
  if(!msg){msg=document.createElement("p");msg.id="create-msg";msg.style.cssText="font-size:15px;font-weight:600;margin-top:8px";b.after(msg)}
  if(!name||!budget){msg.textContent="Campaign name and budget are required.";msg.style.color="#b42318";return}
  const r=await fetch("/api/campaigns",{method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":(crypto.randomUUID?crypto.randomUUID():"id-"+Date.now())},body:JSON.stringify({name,token:"USDC",budget,hops:3})});
  const d=await r.json().catch(()=>({}));
  msg.textContent=r.ok?("Campaign created. ID: "+d.campaign.id):(d.error?.message||"Could not create campaign.");
  msg.style.color=r.ok?"#067647":"#b42318";
 });
});
