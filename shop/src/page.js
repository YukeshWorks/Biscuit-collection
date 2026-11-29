export const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>carrot shop</title>
<script src="https://checkout.razorpay.com/v1/checkout.js"></script>
<style>
:root{color-scheme:dark;--bg:#0b0d14;--p:#141927;--l:#262d42;--s:#9aa3b8;--g:linear-gradient(135deg,#7c6cff,#ff6ec7)}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:#eef0f6;font:15px/1.5 system-ui,sans-serif;padding-bottom:50px}
.banner{height:180px;background:linear-gradient(135deg,#1b1f33,#3a1f3e) center/cover}.w{max-width:720px;margin:auto;padding:0 16px}
.av{width:100px;height:100px;border-radius:50%;margin-top:-50px;border:4px solid var(--bg);background:var(--g) center/cover}
h1{margin:8px 0 0}.s{color:var(--s);white-space:pre-wrap}
button,.btn{border:1px solid var(--l);border-radius:99px;background:var(--p);color:#fff;padding:10px 18px;font:700 14px system-ui;cursor:pointer;text-decoration:none;display:inline-block}
.main{background:var(--g);border:0}.row{display:flex;gap:8px;flex-wrap:wrap;margin:14px 0}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px}
.card{background:var(--p);border:1px solid var(--l);border-radius:14px;overflow:hidden;padding-bottom:12px;text-align:center}
.card div.img{aspect-ratio:1;background:#1b1f33 center/cover;margin-bottom:8px}
dialog{background:var(--p);color:#fff;border:1px solid var(--l);border-radius:16px;width:min(92vw,380px)}dialog::backdrop{background:#000a}
label{display:block;font-size:12px;color:var(--s);margin-top:10px}input,textarea{width:100%;padding:9px;border-radius:8px;border:1px solid var(--l);background:var(--bg);color:#fff;font:inherit}
table{width:100%;font-size:13px;border-collapse:collapse}td{border-bottom:1px solid var(--l);padding:6px}
#toast{position:fixed;bottom:16px;left:16px;right:16px;margin:auto;max-width:420px;background:#222a40;border-radius:12px;padding:10px;text-align:center}
[hidden]{display:none!important}
</style></head><body>
<div class="banner" id="banner"></div><div class="w">
<div class="av" id="avatar"></div><h1 id="name"></h1><div class="s" id="count"></div><p class="s" id="bio"></p>
<div class="row"><button class="main" id="tip">Send a tip</button><button id="login">Admin login</button>
<button class="own" id="add" hidden>+ Add item</button><button class="own" id="settings" hidden>Settings</button><button class="own" id="showOrders" hidden>Orders</button><button class="own" id="logout" hidden>Log out</button></div>
<div id="mine"></div><div class="grid" id="grid"></div><table id="orders" hidden></table>
<p class="s" style="margin-top:30px"><a class="s" href="/policies">Terms, refunds and contact</a></p></div>
<dialog id="dlg"><form id="form" method="dialog"><h3 id="dt"></h3><div id="df"></div><div class="row"><button value="ok" class="main">OK</button><button type="button" id="cancel">Cancel</button><button type="button" id="del" hidden>Delete</button></div></form></dialog>
<div id="toast" hidden></div>
<script>
const $=id=>document.getElementById(id);let profile={},items=[],owner=false;
function toast(m){$('toast').textContent=m;$('toast').hidden=false;clearTimeout(toast.t);toast.t=setTimeout(()=>$('toast').hidden=true,4000)}
async function api(p,o={}){const r=await fetch(p,o);const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||'Something went wrong');return d}
const send=(p,m,b)=>api(p,{method:m,headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});
function el(t,props={},...kids){const e=Object.assign(document.createElement(t),props);e.append(...kids);return e}
const bg=(e,u)=>{if(/^\\/images\\/[\\w.]+$/.test(u||''))e.style.backgroundImage='url('+u+')'};
function ask(title,fields,onDelete){return new Promise(res=>{$('dt').textContent=title;$('df').replaceChildren(...fields.map(f=>{const i=el(f.type==='textarea'?'textarea':'input',{name:f.name});if(f.type&&f.type!=='textarea')i.type=f.type;if(f.accept)i.accept=f.accept;if(f.value!=null)i.value=f.value;return el('div',{},el('label',{textContent:f.label}),i)}));
const d=$('dlg');$('del').hidden=!onDelete;$('del').onclick=()=>{if(confirm('Delete this item?')){d.close('no');onDelete()}};$('cancel').onclick=()=>d.close('no');
d.returnValue='';d.onclose=()=>{if(d.returnValue!=='ok')return res(null);const o={};for(const i of $('df').querySelectorAll('input,textarea'))o[i.name]=i.type==='file'?i.files[0]:i.value;res(o)};d.showModal()})}
const upload=(file,kind)=>api('/api/upload?kind='+kind+'&name='+encodeURIComponent(file.name),{method:'POST',headers:{'Content-Type':file.type||'application/octet-stream'},body:file});
const run=fn=>async()=>{try{await fn()}catch(e){toast(e.message)}};
async function load(){owner=(await api('/api/me')).isAdmin;profile=await api('/api/profile');items=await api('/api/products');
$('name').textContent=profile.name;$('bio').textContent=profile.bio;$('count').textContent=profile.supporters+' supporters';bg($('banner'),profile.bannerUrl);bg($('avatar'),profile.avatarUrl);
for(const e of document.querySelectorAll('.own'))e.hidden=!owner;$('login').hidden=owner;
$('grid').replaceChildren(...items.map(it=>{const img=el('div',{className:'img'});bg(img,it.imageUrl);const c=el('div',{className:'card'},img,el('div',{textContent:it.title}),el('div',{className:'s',textContent:it.description}),el('button',{className:'main',textContent:'Buy \\u20b9'+it.price,onclick:run(()=>pay({kind:'item',productId:it.id},it.title))}));
if(owner){c.append(el('button',{textContent:'Edit',onclick:run(()=>edit(it))}));if(!it.hasFile)c.append(el('div',{className:'s',textContent:'No download file yet'}))}return c}));
if(!items.length)$('grid').textContent='No items yet.';showMine()}
function showMine(){let l=[];try{l=JSON.parse(localStorage.getItem('downloads')||'[]')}catch(e){}$('mine').replaceChildren(...l.map(d=>el('p',{},el('a',{className:'btn',href:d.url,textContent:'Download: '+d.title}))))}
async function pay(body,title){const o=await send('/api/orders','POST',body);if(typeof Razorpay==='undefined')throw new Error('Payment window did not load');
new Razorpay({key:o.keyId,amount:o.amountPaise,currency:'INR',name:profile.name,description:title,order_id:o.razorpayOrderId,handler:async r=>{try{const v=await send('/api/payments/verify','POST',{orderId:o.orderId,...r});
if(v.downloadUrl){let l=[];try{l=JSON.parse(localStorage.getItem('downloads')||'[]');l.unshift({title,url:v.downloadUrl});localStorage.setItem('downloads',JSON.stringify(l))}catch(e){}}await load();
if(v.downloadUrl&&!$('mine').children.length)$('mine').append(el('a',{className:'btn',href:v.downloadUrl,textContent:'Download: '+title}));toast('Payment successful. Thank you!')}catch(e){toast('Payment not confirmed. Contact the seller with your payment ID.')}}}).open()}
async function edit(it){const v=await ask(it?'Edit item':'Add item',[{name:'title',label:'Title',value:it&&it.title},{name:'price',label:'Price in rupees (minimum 1)',type:'number',value:it&&it.price},{name:'description',label:'Description',type:'textarea',value:it&&it.description},{name:'image',label:'Preview image (public, max 5 MB)',type:'file',accept:'image/png,image/jpeg,image/webp'},{name:'file',label:'File the buyer downloads (private, max 20 MB)',type:'file'}],
it&&run(async()=>{await api('/api/products/'+it.id,{method:'DELETE'});await load()}));if(!v)return;toast('Saving...');const d={title:v.title,price:v.price,description:v.description};
if(v.image)d.imageKey=(await upload(v.image,'public')).key;if(v.file){d.fileKey=(await upload(v.file,'private')).key;d.fileName=v.file.name}
await send('/api/products'+(it?'/'+it.id:''),it?'PUT':'POST',d);await load();toast('Saved')}
$('add').onclick=run(()=>edit());
$('tip').onclick=run(async()=>{const v=await ask('Send a tip',[{name:'amount',label:'Amount in rupees',type:'number',value:100}]);if(v)await pay({kind:'tip',amount:v.amount},'Tip')});
$('login').onclick=run(async()=>{const v=await ask('Admin login',[{name:'password',label:'Password',type:'password'}]);if(v){await send('/api/login','POST',v);await load()}});
$('logout').onclick=run(async()=>{await send('/api/logout','POST',{});$('orders').hidden=true;await load()});
$('settings').onclick=run(async()=>{const v=await ask('Settings',[{name:'name',label:'Shop name',value:profile.name},{name:'bio',label:'About',type:'textarea',value:profile.bio},{name:'contact',label:'Public contact email or phone for buyers',value:profile.contact},{name:'banner',label:'Banner image',type:'file',accept:'image/png,image/jpeg,image/webp'},{name:'avatar',label:'Avatar image',type:'file',accept:'image/png,image/jpeg,image/webp'}]);if(!v)return;
const d={name:v.name,bio:v.bio,contact:v.contact};if(v.banner)d.bannerUrl=(await upload(v.banner,'public')).url;if(v.avatar)d.avatarUrl=(await upload(v.avatar,'public')).url;await send('/api/profile','PUT',d);await load()});
$('showOrders').onclick=run(async()=>{const o=await api('/api/orders');$('orders').replaceChildren(...(o.length?o.map(x=>el('tr',{},...[new Date(x.createdAt).toLocaleString(),x.title||'Tip','\\u20b9'+x.amount,x.status].map(t=>el('td',{textContent:t})))):[el('tr',{},el('td',{textContent:'No orders yet.'}))]));$('orders').hidden=false});
load().catch(e=>toast(e.message));
</script></body></html>`;
