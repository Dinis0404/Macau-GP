// Macau GP — online multiplayer add-on. Loaded by index.html right after the
// game script; the original game file is untouched, so its SRI hash stays valid.
// Traffic relays through EMQX's public MQTT broker (reachable from Macau,
// mainland China and most carrier networks alike — no NAT punching involved).
// The host publishes a retained room snapshot, so joining shows the lobby
// instantly; each client simulates its own car and broadcasts a compact
// track-space state at ~15 Hz; remote cars are rendered like bots from an
// interpolated buffer. Human-vs-human contact reuses the bot collision model
// locally on each side, so both ends feel the same push without desyncing.
;(()=>{
'use strict'
const CODE_CHARS='23456789' // digits only, skipping 0/1 so codes are unambiguous to type
const MQ_CDN='https://cdn.jsdelivr.net/npm/mqtt@4.3.7/dist/mqtt.min.js'
// Four independent public brokers; the session rotates down the list if the
// current one refuses connections — mid-race too, without losing the room.
const MQ_URLS=[
 'wss://broker.emqx.io:8084/mqtt',
 'wss://broker-cn.emqx.io:8084/mqtt',
 'wss://broker.hivemq.com:8884/mqtt',
 'wss://test.mosquitto.org:8081'
]
const T_PREFIX='macaugp26/'
const HB_MS=4000,GUEST_TTL=15000,HOST_TTL=18000,ROSTER_MS=12000
const MAX_PLAYERS=8,SEND_MS=66,RENDER_DELAY=115,EXTRAPOLATE=.32,TICKS_PER_M=L/6120
const DOTS=['#5ffbe0','#ffd24d','#ff8adf','#9dc2ff','#9fef6a','#ffa25f','#c7a2ff','#7fd7ff']
const me={done:false,time:null}
const players=new Map() // id -> {name,num,host,buf,latest,group,gnum,sprite,done,time,gapT}
const mp={room:null,live:false}

// ---------- tiny helpers ----------
const now=()=>performance.now()
const esc=s=>String(s).replace(/[<>&"]/g,q=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[q]))
function toast(msg,ms=2600){
 let box=document.getElementById('mpToast')
 if(!box){box=document.createElement('div');box.id='mpToast';document.body.append(box)}
 box.textContent=msg;box.classList.add('on')
 clearTimeout(toast.t);toast.t=setTimeout(()=>box.classList.remove('on'),ms)
}
const inRoom=()=>!!mp.room
const racing=()=>inRoom()&&mp.live
const meId=()=>mp.room?mp.room.me:''
const isHost=()=>mp.room?mp.room.host:false
// Debug handle for console/automation probing.
window.__mp={mp,players,me}

// ---------- styles ----------
const css=`
#mpOpen{background:#0b1c2de0;border:1px solid #71fce1;color:#71fce1;border-radius:6px;
 padding:8px 13px;font-weight:bold;font-size:clamp(11px,1.05vw,15px);cursor:pointer;white-space:nowrap}
#mpOpen:hover{border-color:#a5ffe9;color:#d8fff6}
#mpBox{position:absolute;inset:0;z-index:40;display:flex;align-items:center;justify-content:center;
 background:#050a14cc;font:600 14px Arial,"Microsoft JhengHei",sans-serif;color:#f2f5f8}
#mpBox[hidden]{display:none!important}
#mpCard{position:relative;width:min(480px,92%);max-height:94%;overflow:auto;background:#0d141f;border:1px solid #3c4a63;
 border-radius:12px;padding:18px 20px;box-shadow:0 18px 60px #000c}
#mpCard h3{margin:0 0 4px;font:italic 900 24px Arial;letter-spacing:-.02em}
#mpCard h3 b{color:#71fce1}
#mpCard .sub{color:#93a2ba;font-size:12px;margin-bottom:12px}
#mpCard label{display:block;color:#a9b4d0;font-size:12px;margin:10px 0 4px}
#mpCard input{width:100%;box-sizing:border-box;background:#0a111c;border:1px solid #3c4a63;border-radius:8px;
 color:#fff;padding:9px 11px;font:bold 15px Arial;letter-spacing:.06em}
#mpCard input:focus{outline:2px solid #71fce1;border-color:#71fce1}
#mpCard .row{display:flex;gap:8px;margin-top:12px}
#mpCard button{flex:1;color:#fff;background:#1a2438;border:1px solid #46536e;border-radius:8px;
 padding:10px 8px;font-weight:bold;cursor:pointer;font-size:13.5px}
#mpCard button:hover:not(:disabled){border-color:#71fce1}
#mpCard button:disabled{opacity:.45;cursor:default}
#mpCard button.gold{background:#ffcc32;border-color:#ffcc32;color:#101828}
#mpCard button.ghost{background:none;border-color:#3c4a63;color:#93a2ba;flex:0 0 auto;padding:10px 12px}
#mpRoomCode{font:900 30px Arial;letter-spacing:.34em;color:#ffd24d;text-align:center;margin:6px 0 2px}
#mpCard ul{list-style:none;margin:10px 0;padding:0}
#mpCard li{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:7px;background:#111a29;margin-bottom:4px}
#mpCard li i{width:9px;height:9px;border-radius:50%;background:#5ffbe0;flex:none}
#mpCard li small{margin-left:auto;color:#8b99b3;font-size:11.5px}
#mpToggles{display:flex;gap:8px;margin-top:4px}
#mpToggles button{flex:1;font-size:12.5px;padding:8px 4px;background:#10151f;border:1px solid #2c3648;color:#77839a}
#mpToggles button[aria-pressed=true]{background:#123c33;border-color:#71fce1;color:#bffce9;box-shadow:inset 0 -3px #71fce1}
#mpStatus{min-height:18px;color:#8b99b3;font-size:12px;margin-top:8px}
#mpStatus.err{color:#ff8585}
#mpToast{position:fixed;left:50%;top:12%;transform:translate(-50%,-14px);z-index:60;background:#101a2cee;
 border:1px solid #71fce1aa;color:#eafff9;padding:9px 18px;border-radius:9px;font:bold 14px Arial;
 opacity:0;pointer-events:none;transition:opacity .18s,transform .18s}
#mpToast.on{opacity:1;transform:translate(-50%,0)}
`
document.head.append(Object.assign(document.createElement('style'),{id:'mpStyle',textContent:css}))

// ---------- lobby dialog ----------
const box=document.createElement('div')
box.id='mpBox';box.hidden=true
box.innerHTML=`
 <div id="mpCard">
  <button id="mpClose" aria-label="關閉" style="position:absolute;right:14px;top:12px;background:none;border:none;color:#8b99b3;font-size:22px;cursor:pointer;flex:none;padding:4px 8px">×</button>
  <h3>澳門 GT 盃 <b>聯機</b></h3>
  <div class="sub">同朋友較量圈速 · 東望洋 6.120 km</div>
  <label>暱稱</label><input id="mpName" maxlength="10" placeholder="車手">
  <div id="mpHome">
   <div class="row"><button id="mpCreate">開新房間</button></div>
   <div class="row"><input id="mpCode" maxlength="6" inputmode="numeric" placeholder="房間號碼（6 位數字）" style="letter-spacing:.3em"><button id="mpJoin" style="flex:0 0 34%">加入房間</button></div>
  </div>
  <div id="mpRoom" hidden>
   <label>房間號碼 — 朋友輸入即可加入</label>
   <div id="mpRoomCode"></div>
   <div class="row"><button id="mpCopy">複製邀請連結</button><button id="mpLeave" class="ghost">離開</button></div>
   <label>車手（車庫內揀車即時生效）</label><ul id="mpList"></ul>
   <div id="mpToggles">
    <button id="mpBots" aria-pressed="true">AI 車：開</button>
    <button id="mpBump" aria-pressed="true">碰撞：開</button>
   </div>
   <div id="mpStartWrap" class="row" style="margin-top:10px"><button id="mpStart" class="gold">開始比賽</button></div>
  </div>
  <div id="mpStatus"></div>
 </div>`
document.body.append(box)
const $m=q=>box.querySelector(q),status=$m('#mpStatus')
const nameInput=$m('#mpName'),codeInput=$m('#mpCode')
try{nameInput.value=localStorage.getItem('macauMpName')||''}catch{}
nameInput.onchange=()=>{try{localStorage.setItem('macauMpName',nameInput.value.trim())}catch{}}
const myName=()=>(nameInput.value.trim()||'車手').slice(0,10)
const fmt=cfg=>(cfg.mode===1?'正賽 16 圈':'快賽 1 圈')+' · '+(cfg.bots?'AI 18 車':'純人類')+' · '+(cfg.bump?'碰撞':'幽靈')

function openLobby(prefill){
 box.hidden=false
 lockButtons(false)
 if(prefill)codeInput.value=prefill
 status.className='';status.textContent=inRoom()?'':'開新房間，或輸入朋友嘅房間號碼'
 renderRoom()
}
function closeLobby(){box.hidden=true}
$m('#mpClose').onclick=closeLobby
addEventListener('keydown',e=>{if(e.key==='Escape'&&!box.hidden)closeLobby()})
function showStatus(msg,err){status.className=err?'err':'';status.textContent=msg||''}
function renderRoom(){
 const room=mp.room
 $m('#mpHome').hidden=!!room
 $m('#mpRoom').hidden=!room
 if(!room)return
 $m('#mpRoomCode').textContent=room.code
 const hostOpen=room.host
 $m('#mpBots').disabled=$m('#mpBump').disabled=!hostOpen
 $m('#mpBots').textContent='AI 車：'+(room.cfg.bots?'開':'關')
 $m('#mpBump').textContent='碰撞：'+(room.cfg.bump?'開':'關')
 $m('#mpToggles').style.display=hostOpen?'flex':'none'
 const rows=[...players.entries()].map(([id,p])=>{
  const tag=p.done?'完成 '+timeStr(p.time):racing()?'比賽中':'準備'
  return '<li><i></i><b>'+esc(p.name)+'</b> <span style="color:#8b99b3;font-size:12px">'+number26(p.num)+' 號車</span><small>'+esc(tag)+'</small></li>'
 })
 $m('#mpList').innerHTML=rows.join('')
 $m('#mpStartWrap').style.display=hostOpen?'flex':'none'
 $m('#mpStart').textContent=racing()?'重新開始':'開始比賽'
 $m('#mpStart').disabled=!hostOpen
 if(!hostOpen)showStatus('等待房主開始比賽…（格式：'+fmt(room.cfg)+'）')
 else showStatus(racing()?'比賽結束後可再賽':'格式：'+fmt(room.cfg)+' · 揀好車同天氣就開')
}
$m('#mpBots').onclick=()=>{if(!isHost())return;mp.room.cfg.bots=!mp.room.cfg.bots;syncCfg();renderRoom()}
$m('#mpBump').onclick=()=>{if(!isHost())return;mp.room.cfg.bump=!mp.room.cfg.bump;syncCfg();renderRoom()}
$m('#mpCreate').onclick=()=>{codeInput.value='';createRoom()}
$m('#mpStart').onclick=()=>{if(isHost())startBroadcast()}
 $m('#mpJoin').onclick=()=>{
  const code=codeInput.value.trim()
  if(!/^[0-9]{4,8}$/.test(code))return showStatus('請輸入 6 位數字房間號碼',true)
  joinRoom(code)
 }
codeInput.onkeydown=e=>{if(e.key==='Enter')$m('#mpJoin').click()}
$m('#mpCopy').onclick=()=>{
 const link=location.origin+location.pathname+'?room='+mp.room.code
 ;(navigator.clipboard?.writeText(link)||Promise.reject()).then(()=>toast('邀請連結已複製'),()=>showStatus(link))
}
$m('#mpLeave').onclick=leaveRoom

// garage entry button
function garageButton(){
 const host=$('#garageActions')||document.querySelector('#garage')
 if(!host)return
 const btn=document.createElement('button')
 btn.id='mpOpen';btn.textContent='🌐 聯機';btn.onclick=()=>openLobby()
 host.append(btn)
}
garageButton()

// ---------- networking (MQTT relay through EMQX's public broker) ----------
function loadMqtt(){
 if(window.mqtt)return Promise.resolve(window.mqtt)
 return new Promise((ok,no)=>{
  const s=document.createElement('script')
  s.src=MQ_CDN;s.onload=()=>window.mqtt?ok(window.mqtt):no(Error('MQTT 載入失敗'))
  s.onerror=()=>no(Error('無法連接 MQTT CDN'))
  document.head.append(s)
 })
}
const genCode=()=>Array.from({length:6},()=>CODE_CHARS[Math.random()*CODE_CHARS.length|0]).join('')
const newId=()=>Date.now().toString(36)+Math.random().toString(16).slice(2,8)
let mqSeq=0
function mqOpen(room,urls){
 urls=urls&&urls.length?urls.slice():MQ_URLS.slice()
 const url=urls.shift()
 return new Promise((ok,no)=>{
  const client=window.mqtt.connect(url,{
   clientId:'mgp26_'+room.me+'_'+(mqSeq++),
   keepalive:30,clean:true,reconnectPeriod:2500,connectTimeout:9000
  })
  room.mq=client
  let settled=false
  const done=fn=>{if(!settled){settled=true;fn()}}
  client.on('connect',()=>{
   room.reconnects=0
   client.subscribe(T_PREFIX+room.code+'/#')
   done(()=>ok(client))
   mqRoomRefresh(room) // re-arm the retained snapshot (covers broker restarts)
  })
  client.on('message',(topic,payload)=>{
   if(mp.room!==room)return
   const pre=T_PREFIX+room.code+'/'
   if(!topic.startsWith(pre))return
   let msg;try{msg=JSON.parse(payload.toString())}catch(e){return}
   if(!msg||!msg.t||msg.id===room.me)return
   if(room.host){const p=players.get(msg.id);if(p)p.seen=now()}
   if(msg.host)room.lastHost=now()
   if(msg.to&&msg.to!==room.me)return
   if(room.host)hostOnMsg(msg);else guestOnMsg(msg)
  })
  client.on('reconnect',()=>{
   if(mp.room!==room)return
   if(!room.host)showStatus('訊號重連中…')
   // A broker that keeps refusing us mid-session gets dropped for the next one.
   room.reconnects=(room.reconnects||0)+1
   if(room.reconnects>=4&&urls.length){
    room.reconnects=0
    try{client.end(true)}catch(e){}
    mqOpen(room,urls).catch(()=>{})
   }
  })
  client.on('offline',()=>{if(mp.room===room&&!room.host)showStatus('訊號服務暫斷，自動重連中…')})
  client.on('error',err=>done(()=>failover(err)))
  setTimeout(()=>done(()=>failover(Error('連接超時：'+url))),12000)
  function failover(err){
   if(settled)return;settled=true
   try{client.end(true)}catch(e){}
   if(urls.length)mqOpen(room,urls).then(ok,no)
   else no(err||Error('所有 MQTT 伺服器都連不上'))
  }
 })
}
const pub=(tail,msg,retain)=>{
 const r=mp.room;if(!r||!r.mq)return
 try{r.mq.publish(T_PREFIX+r.code+'/'+tail,msg===''?'':JSON.stringify(msg),{qos:0,retain:!!retain})}catch(e){}
}
const pubLobby=(msg,retain)=>{const r=mp.room;if(!r)return;msg.id=r.me;pub('lobby',msg,retain)}
const pubData=msg=>pub('relay/'+(mp.room?mp.room.me:'x'),msg)
function broadcast(msg){pubLobby(msg)}
function toHost(msg){const r=mp.room;if(r)pubLobby(Object.assign({to:r.hostId},msg))}
// Retained room snapshot: joining shows the lobby even before any handshake.
function mqRoomRefresh(room){
 if(!room||!room.host)return
 room.rosterAt=now()
 pubLobby({t:'room',code:room.code,cfg:room.cfg,order:room.order,list:playersSnapshot(),host:room.me},true)
}
function hostWatch(room){
 room.hbTimer=setInterval(()=>{
  if(mp.room!==room)return
  pubLobby({t:'hb',host:true})
  const nowT=now()
  for(const [id,p] of players)if(!p.host&&(!p.seen||nowT-p.seen>GUEST_TTL))hostDrop(id,true)
  if(room.rosterAt&&nowT-room.rosterAt>ROSTER_MS)mqRoomRefresh(room)
 },HB_MS)
}
function guestWatch(room){
 room.hostWatch=setInterval(()=>{
  if(mp.room!==room)return
  // Piggyback a timestamp ping; the host echoes it for clock offset sampling.
  pubLobby({t:'hb',ping:now()})
  if(now()-room.lastHost>HOST_TTL){
   // Clear the orphaned retained snapshot so nobody else joins a dead room.
   try{room.mq.publish(T_PREFIX+room.code+'/lobby','',{retain:true})}catch(e){}
   teardown();toast('同房主失去聯絡，房間已解散');openLobby()
  }
 },HB_MS)
}
function createRoom(){
 showStatus('連接 MQTT 伺服器…')
 lockButtons(true)
 loadMqtt().then(()=>{
  const room=mp.room={code:genCode(),host:true,me:newId(),hostId:null,order:[],lastHost:now(),
   cfg:{bots:true,bump:true,mode,weather:guiaWeather.id}}
  room.hostId=room.me
  players.clear()
  players.set(room.me,{name:myName(),num:choice.number,host:true,latest:null,buf:[],done:false,time:null,seen:now()})
  room.order=[room.me]
  return mqOpen(room).then(()=>{
   lockButtons(false);showStatus('房間已開 · 等待車手加入')
   mqRoomRefresh(room)
   hostWatch(room)
   renderRoom()
  })
 }).catch(e=>failRoom(e.message))
}
function hostDrop(id,timedOut){
 const room=mp.room;if(!room||!players.has(id))return
 const p=players.get(id)
 players.delete(id)
 const i=room.order.indexOf(id);if(i>-1)room.order.splice(i,1)
 if(p&&p.group)scene.remove(p.group)
 mqRoomRefresh(room)
 broadcast({t:'bye',id})
 toast((p?p.name:'車手')+(timedOut?' 失咗聯':' 離開咗房間'))
 renderRoom()
}
function joinRoom(code){
 showStatus('連接 MQTT 伺服器…')
 lockButtons(true)
 loadMqtt().then(()=>{
  const room=mp.room={code,host:false,me:newId(),hostId:null,order:[],cfg:null,lastHost:now()}
  return mqOpen(room).then(()=>{
   room.stall=setTimeout(()=>{
    if(mp.room===room&&!room.cfg)
     failRoom('25 秒都未搵到房間 '+code+'。可能房號打錯，或者房主已離開遊戲頁面 — 請房主開返房間，或重新出邀請連結再試。')
   },25000)
   guestWatch(room)
   toHost({t:'hi',name:myName(),num:choice.number})
  })
 }).catch(e=>failRoom(e.message))
}
function failRoom(msg){
 lockButtons(false);showStatus(msg,true)
 if(mp.room){
  const r=mp.room
  for(const p of players.values())if(p.group)scene.remove(p.group)
  try{if(r.stall)clearTimeout(r.stall)}catch{}
  try{if(r.hbTimer)clearInterval(r.hbTimer)}catch{}
  try{if(r.hostWatch)clearInterval(r.hostWatch)}catch{}
  try{r.mq.end(true)}catch{}
  players.clear();mp.room=null;mp.live=false
 }
}
function lockButtons(on){$m('#mpCreate').disabled=$m('#mpJoin').disabled=on}
function leaveRoom(){
 const hadRoom=inRoom()
 teardown()
 if(hadRoom){toast('已離開房間');closeLobby()}
}
function teardown(){
 const room=mp.room
 if(room){
  if(room.stall)clearTimeout(room.stall)
  if(room.hbTimer)clearInterval(room.hbTimer)
  if(room.hostWatch)clearInterval(room.hostWatch)
  if(room.mq){
   if(room.host){try{room.mq.publish(T_PREFIX+room.code+'/lobby','',{retain:true})}catch(e){}try{pubLobby({t:'closed'})}catch(e){}}
   else{try{pubLobby({t:'bye'})}catch(e){}}
   try{room.mq.end(true)}catch{}
  }
 }
 for(const p of players.values())if(p.group)scene.remove(p.group)
 players.clear();mp.room=null;mp.live=false
}
addEventListener('beforeunload',()=>{
 const r=mp.room;if(!r||!r.mq)return
 if(r.host){try{r.mq.publish(T_PREFIX+r.code+'/lobby','',{retain:true})}catch(e){}}
 else{try{r.mq.publish(T_PREFIX+r.code+'/lobby',JSON.stringify({t:'bye',id:r.me}),{qos:0})}catch(e){}}
})

// ---------- host message handling ----------
function hostOnMsg(msg){
 const room=mp.room;if(!room)return
 const id=msg.id
 switch(msg.t){
  case 'hi':{
   if(players.size>=MAX_PLAYERS){pubLobby(Object.assign({t:'full',to:id}));return}
   const p=players.get(id)||{latest:null,buf:[],group:null,gnum:0,sprite:null,done:false,time:null}
   p.name=String(msg.name||'車手').slice(0,10);p.num=Number(msg.num)||choice.number;p.host=false;p.seen=now()
   players.set(id,p)
   if(!room.order.includes(id))room.order.push(id)
   mqRoomRefresh(room)
   toast(p.name+' 加入咗房間')
   renderRoom()
   break}
  case 'st':
   applyState(msg);break
  case 'car':{
   const p=players.get(id);if(!p)break
   p.num=Number(msg.num)||p.num;p.seen=now()
   mqRoomRefresh(room)
   if(p.group&&p.gnum!==p.num){scene.remove(p.group);p.group=null}
   renderRoom();break}
  case 'restart':if(state!=='race')startBroadcast();break
  case 'hb':if(msg.ping!=null)pubLobby(Object.assign({t:'pong',to:id,t0:msg.ping,th:now()}));break
  case 'done':{const p=players.get(id);if(p){p.done=true;p.time=msg.time}
   mp.room.raceOver=true
   toast(msg.name+' 完成 '+timeStr(msg.time));break}
  case 'bye':hostDrop(id);break
 }
}
function applyBye(msg){
 const p=players.get(msg.id)
 if(p){players.delete(msg.id);if(p.group)scene.remove(p.group)}
 const i=mp.room.order.indexOf(msg.id);if(i>-1)mp.room.order.splice(i,1)
 if(msg.id!==mp.room.hostId)toast(p?p.name+' 離開咗房間':'')
 else{teardown();toast('房主離開，房間已解散');openLobby();return}
 renderRoom()
}

// ---------- guest message handling ----------
function guestOnMsg(msg){
 const room=mp.room;if(!room)return
 switch(msg.t){
  case 'room':{
   room.cfg=msg.cfg;room.order=(msg.order||[]).slice()
   room.hostId=msg.host||room.hostId
   room.lastHost=now()
   if(room.stall)clearTimeout(room.stall)
   for(const q of msg.list||[]){
    const p=players.get(q.id)||{latest:null,buf:[],group:null,gnum:0,sprite:null}
    Object.assign(p,{name:q.name,num:q.num,host:q.host,done:q.done,time:q.time})
    players.set(q.id,p)
   }
   for(const id of [...players.keys()])if(!(msg.list||[]).some(q=>q.id===id)){const p=players.get(id);if(p&&p.group)scene.remove(p.group);players.delete(id)}
   if(msg.cfg.weather&&msg.cfg.weather!==guiaWeather.id)setGuiaWeather(msg.cfg.weather)
   mode=msg.cfg.mode;options()
   lockButtons(false);showStatus('已加入房間 '+room.code)
   // Retained snapshots keep flowing: re-handshake until the host lists us.
   if(!(msg.list||[]).some(q=>q.id===room.me))toHost({t:'hi',name:myName(),num:choice.number})
   // Rapid clock sampling right after joining, so a quick start is still aligned.
   for(const wait of [0,800,1600])setTimeout(()=>{if(mp.room===room)pubLobby({t:'hb',ping:now()})},wait)
   renderRoom();break}
  case 'players':{
   room.order=(msg.order||[]).slice()
   room.lastHost=now()
   for(const q of msg.list||[]){
    const p=players.get(q.id)||{latest:null,buf:[],group:null,gnum:0,sprite:null}
    Object.assign(p,{name:q.name,num:q.num,host:q.host,done:q.done,time:q.time})
    players.set(q.id,p)
    if(p.group&&p.gnum!==q.num){scene.remove(p.group);p.group=null}
   }
   for(const id of [...players.keys()])if(!(msg.list||[]).some(q=>q.id===id)){const p=players.get(id);if(p&&p.group)scene.remove(p.group);players.delete(id)}
   renderRoom();break}
  case 'cfg':{
   room.cfg=msg.cfg
   room.lastHost=now()
   if(msg.cfg.weather&&msg.cfg.weather!==guiaWeather.id&&mp.live)setGuiaWeather(msg.cfg.weather)
   renderRoom();break}
  case 'st':applyState(msg);break
  case 'pong':{
   const rtt=now()-msg.t0,off=msg.th-(msg.t0+rtt/2)
   // Keep the lowest-RTT sample; it carries the least travel noise.
   if(rtt<1500&&(!room.clock||rtt<room.clock.rtt))room.clock={off,rtt}
   applyStart()
   break}
  case 'start':scheduleStart(msg);break
  case 'done':{
   const p=players.get(msg.id)
   if(p){p.done=true;p.time=msg.time}
   room.raceOver=true
   toast(msg.name+' 完成 '+timeStr(msg.time));break}
  case 'bye':applyBye(msg);break
  case 'closed':teardown();toast('房主已解散房間');openLobby();break
  case 'full':failRoom('房間已滿（上限 '+MAX_PLAYERS+' 人）');break
 }
}

// ---------- shared sends ----------
// The start message names a host-clock lights-out moment. Guests translate it
// through their measured clock offset; if no offset is known yet we give the
// next pong up to a second to land — applying late is fine, the formula
// absorbs the wait because the target moment is absolute.
function scheduleStart(msg){
 const room=mp.room;if(!room)return
 room.pending={cfg:msg.cfg,tGo:msg.tGo}
 if(!room.clock&&!room.pingSent){room.pingSent=now();pubLobby({t:'hb',ping:now()})}
 applyStart()
 setTimeout(()=>applyStart(),1100)
}
function applyStart(){
 const room=mp.room;if(!room||!room.pending)return
 if(!room.clock&&room.pingSent&&now()-room.pingSent<1000)return
 const off=room.clock?room.clock.off:0
 const delay=Math.max(.3,Math.min(6,(room.pending.tGo-(now()+off))/1000))
 const cfg=room.pending.cfg
 room.pending=null;room.pingSent=0
 startMpRace(cfg,delay)
}
function playersSnapshot(){
 return [...players.entries()].map(([pid,q])=>({id:pid,name:q.name,num:q.num,host:q.host,done:q.done,time:q.time}))
}
function broadcastPlayers(except){const room=mp.room;if(room)broadcast({t:'players',order:room.order,list:playersSnapshot()},except)}
function syncCfg(){
 const room=mp.room;if(!room||!room.host)return
 room.cfg.mode=mode;room.cfg.weather=guiaWeather.id
 broadcast({t:'cfg',cfg:room.cfg})
}
function startBroadcast(){
 const room=mp.room;if(!room||!room.host)return
 room.cfg.mode=mode;room.cfg.weather=guiaWeather.id
 // Everyone's countdown ends on the same absolute moment (host clock tGo);
 // guests convert it through their measured clock offset.
 const tGo=now()+3200
 pubLobby({t:'start',cfg:room.cfg,tGo})
 startMpRace(room.cfg,3.2)
}

// ---------- race lifecycle ----------
function gridSlot(i,total,cal=0){ // mirrors gridRace(): slot 0 is pole, total = full field size
 const row=total-i-1
 const z=stationAt(-3.6-8*(row-1)-cal-.085)
 return {z,x:(row%2?3.06:-3.06)/lane(z)}
}
function startMpRace(cfg,delaySec){
 const room=mp.room;if(!room)return
 room.cfg=cfg||room.cfg
 room.raceOver=false
 me.done=false;me.time=null
 if(room.cfg.weather&&room.cfg.weather!==guiaWeather.id)setGuiaWeather(room.cfg.weather)
 mode=room.cfg.mode;solo=false
 coach73.clear();probeMix.value=0
 inGarage=false;drag=null
 document.body.classList.remove('inpits');$('#garage').hidden=true
 closeLobby();restoreRenderSize()
 lapIndex=0;lapTotal=mode===1?16:1
 reset();clearTrails();resetClock()
 const order=room.order,meIdx=order.indexOf(room.me)
 const total=order.length+(room.cfg.bots?17:0)
 // Rebuild remote groups (livery may have changed in the garage).
 for(const p of players.values())if(p.group){scene.remove(p.group);p.group=null}
 cars=[displayCar,...(room.cfg.bots?fleet.filter(q=>q!==displayCar):[])]
 for(const q of cars)scene.add(q)
 bots=cars.slice(1).map((q,k)=>{ // bots fill the front of the grid, humans the rear blocks
  const g=gridSlot(k,total,calibration[q.entry.spec.id][3])
  return {z:g.z,x:g.x,v:0,s:64+k*.59,top:q.entry.spec}
 })
 // My grid slot: humans stacked at the rear, host first then join order.
 const mine=gridSlot(total-order.length+meIdx,total)
 d=mine.z
 spawnVehicle()
 x=mine.x
 phys=newCar(0);v=0;recovery=0;resetStartingGrid()
 // Schedule the lights-out to land on the shared start moment, not "whenever
 // this client happened to receive the start message".
 if(delaySec!=null)startLights=Math.max(48,Math.min(1440,Math.round(delaySec*240)))
 // Remote cars: dedicated groups so bot meshes stay untouched.
 const t0=now()
 for(const [id,p] of players){
  if(id===room.me)continue
  const entry=roster.find(q=>q.number===p.num)||roster[0]
  if(!p.group){p.group=racer(entry);p.gnum=p.num;p.group.add(tagSprite(p.name,entry))}
  p.group.visible=false
  scene.add(p.group)
  const g=gridSlot(total-order.length+order.indexOf(id),total)
  p.latest={d:g.z,x:g.x,h:angle(g.z),u:0,b:0,r:0,lap:0,rt:t0}
  p.buf=[Object.assign({},p.latest)]
  p.done=false;p.time=null;p.gapT=0
 }
 rank=total
 state='race';menu.hidden=true;$('#pause').textContent='暫停 P'
 enableMotor();syncScore(true)
 mp.live=true;lastSent=0;lapSent=0
 renderRoom()
}
function tagSprite(name,entry){
 const cv=document.createElement('canvas');cv.width=256;cv.height=64
 const g=cv.getContext('2d')
 g.fillStyle='#080d18c8'
 g.beginPath();g.roundRect?g.roundRect(4,6,248,50,12):g.rect(4,6,248,50);g.fill()
 g.strokeStyle='#71fce1';g.lineWidth=2.5;g.stroke()
 g.font='bold 27px Arial,"Microsoft JhengHei",sans-serif';g.textAlign='center';g.textBaseline='middle'
 g.fillStyle='#ffffff';g.fillText(name+' · '+number26(entry.number),128,32,230)
 const tex=new T.CanvasTexture(cv)
 const sp=new T.Sprite(new T.SpriteMaterial({map:tex,depthWrite:false,transparent:true}))
 sp.scale.set(3.4,.85,1);sp.position.set(0,1.62,0)
 return sp
}

// ---------- state sync ----------
let lastSent=0,lapSent=0
function sendState(force){
 const tnow=now()
 if(!force&&tnow-lastSent<SEND_MS)return
 lastSent=tnow
 const msg={t:'st',id:meId(),s:[d.toFixed(2),x.toFixed(3),heading.toFixed(4),phys.u.toFixed(2),
  phys.brake.toFixed(2),phys.reverse?1:0,boosting?1:0,lapIndex]}
 pubData(msg)
}
function applyState(msg){
 const p=players.get(msg.id)
 if(!p||!msg.s)return
 const s=msg.s
 p.latest={d:+s[0],x:+s[1],h:+s[2],u:+s[3],b:+s[4],r:s[5],boost:s[6],lap:s[7],rt:now()}
 p.buf.push(p.latest)
 if(p.buf.length>48)p.buf.splice(0,p.buf.length-48)
}
// Render time -> interpolated track state (wrap-aware).
function interpolate(p){
 const buf=p.buf,n=buf.length
 if(!n)return null
 const target=now()-RENDER_DELAY
 if(n<2||target>=buf[n-1].rt){
  const last=buf[n-1],age=(target-last.rt)/1000
  if(age>0){
   if(age>.45)return {d:last.d,x:last.x,h:last.h,u:last.u,b:last.b,r:last.r,lap:last.lap,stale:true}
   return {d:last.d+last.u*age*TICKS_PER_M,x:last.x,h:last.h,u:last.u,b:last.b,r:last.r,lap:last.lap,stale:false}
  }
  return {d:last.d,x:last.x,h:last.h,u:last.u,b:last.b,r:last.r,lap:last.lap,stale:false}
 }
 let i=n-2
 while(i>0&&buf[i].rt>target)i--
 const a=buf[i],b=buf[i+1],f=clamp((target-a.rt)/Math.max(1,b.rt-a.rt),0,1)
 return {d:a.d+nearGap(b.d-a.d)*f,x:a.x+(b.x-a.x)*f,h:a.h+diff(b.h-a.h)*f,u:b.u,b:b.b,r:b.r,lap:b.lap,stale:false}
}

// ---------- remote car placement (inside the WebGL render) ----------
function placeRemotes(){
 if(!racing()||inGarage)return
 const room=mp.room
 for(const [id,p] of players){
  if(id===room.me||!p.group)continue
  const s=interpolate(p)
  p.interp=s
  if(!s){p.group.visible=false;continue}
  const z=s.d,x=s.x,gap=nearGap(z-d)
  p.group.visible=gap<212&&gap>-(view===3?104:130)
  if(!p.group.visible)continue
  const slope=roadPlane(z,x*lane(z)).slope,rel=s.h-angle(z)
  const pitch=Math.atan(slope*cos(rel)),gradeRoll=Math.atan(-slope*sin(rel)*cos(pitch))
  p.group.position.copy(point(z,x*lane(z),.012))
  p.group.rotation.set(pitch,-s.h,gradeRoll,'YXZ')
  rollCar(p.group,Math.atan(axle*curvature[idx(z)]),metresAt(z)/R,false,0,0,0)
  coach73.present(p.group,1,{x},z)
  p.group.brakes.color.setHex(s.b>.05?0xff7870:0xe90e27)
  p.group.reverseLight.color.set(s.r?0xf4fcff:0x252629)
 }
}

// ---------- human-vs-human contact (local side only, like contactBot) ----------
function humanCollisions(){
 const room=mp.room;if(!room||!room.cfg.bump)return
 for(const [id,p] of players){
  if(id===room.me)continue
  const s=p.interp
  if(!s||now()-p.latest.rt>600)continue
  const gap=nearGap(s.d-d),sep=(x-s.x)*lane(d)
  if(Math.abs(gap)>=4.6||Math.abs(sep)>=2.05)continue
  const rel=heading-angle(d),co=cos(rel),si=sin(rel),pp=phys
  let ahead=pp.u*co-pp.w*si,across=pp.u*si+pp.w*co
  const theirs=s.u*cos(diff(s.h-heading))
  if(gap>0){ // my nose into their tail
   const closing=ahead-theirs
   if(closing>0){ahead-=.6*closing;if(closing>2.6)hit=.66}
   d=Math.min(d,d+gap-4.6)
  }else if(gap<0){ // their nose into my tail: I get shoved forward
   const closing=theirs-ahead
   if(closing>.3)ahead+=.48*closing
   d=Math.max(d,d+gap+4.6)
  }
  if(Math.abs(sep)<2.05){
   const sign=Math.sign(sep)||1
   x=clamp(s.x+sign*2.05/lane(d),-1,1)
   if(across*sign<0){
    if(Math.abs(across)>.95)hit=Math.max(hit,.5)
    pp.r+=clamp(-across*gap*.05,-.4,.4);across*=-.16
   }
  }
  pp.u=ahead*co+across*si;pp.w=-ahead*si+across*co
 }
}

// ---------- rank including humans ----------
function overrideRank(){
 const room=mp.room;if(!room)return
 const my=lapIndex*L+d
 let r=1
 for(const b of bots)if(b.z>d)r++
 for(const [id,p] of players){
  if(id===room.me||!p.latest)continue
  if(p.latest.lap*L+p.latest.d>my)r++
 }
 rank=r
}

// ---------- tick hook ----------
function afterTick(before){
 if(!racing())return
 if(before!=='done'&&state==='done'&&!me.done){
  me.done=true;me.time=t;mp.room.raceOver=true
  const msg={t:'done',id:meId(),time:t,name:myName()}
  if(isHost())broadcast(msg);else toHost(msg)
 }
 if(state==='done')return
 overrideRank()
 humanCollisions()
 if(lapIndex!==lapSent){lapSent=lapIndex;sendState(true)}else sendState()
}

// ---------- HUD overlay (rank vs field size, minimap dots) ----------
function overlay(){
 if(!racing()||inGarage)return
 const room=mp.room,mini=innerWidth<580&&innerHeight>innerWidth,compact=innerWidth<780
 const k=c.canvas.width/1280
 // Session panel: repaint the rank cell with the true online field size.
 const n=bots.length+players.size
 const mag=mini?1.52:compact?1.14:1
 c.save();c.setTransform(k,0,0,k,0,0);c.translate(28,25);c.scale(mag,mag)
 c.fillStyle='#181928f2';c.fillRect(126,37.5,77,27)
 c.font='900 15px Arial';c.fillStyle='#fafafa';c.textAlign='right';c.textBaseline='middle'
 c.save();c.translate(191,50);c.transform(.85,0,-.06,1,0,0);c.fillText('P'+rank+' / '+n,0,0,400/.85);c.restore()
 c.restore()
 // Minimap: mint dots for remote drivers.
 const ms=mini?1.28:compact?1.09:1
 const hand=touchDriver&&innerWidth>innerHeight
 const safeY=hand?clamp((Math.min(76,Math.max(50,innerHeight*.165))+Math.max(9,innerHeight*.045))*720/Math.max(1,c.canvas.clientHeight)-10,60,194):0
 c.save();c.setTransform(k,0,0,k,0,0);c.translate(32,690-106*ms-safeY);c.scale(ms,ms)
 let di=0
 for(const [id,p] of players){
  if(id===room.me||!p.latest)continue
  const [u,v]=hudMap.points[idx(p.latest.d)]
  const col=DOTS[di++%DOTS.length]
  c.beginPath();c.arc(u,v,3.6,0,6.29);c.fillStyle='#13151f';c.fill()
  c.beginPath();c.arc(u,v,2.4,0,6.29);c.fillStyle=p.done?'#ffd24d':col;c.fill()
 }
 c.restore()
 // Mirror bezel, drawn on the transparent strip the WebGL pass fills.
 if(mirrorVisibleNow()){
  c.save();c.setTransform(k,0,0,k,0,0)
  c.lineWidth=4;c.strokeStyle='#0d1220d2';c.strokeRect(400,6,320,118)
  c.lineWidth=1.6;c.strokeStyle='#ffffff33';c.strokeRect(402,8,316,114)
  c.fillStyle='#a9b4d0';c.font='bold 11px Arial';c.textAlign='left';c.textBaseline='top'
  c.fillText('REAR · M',406,10)
  c.restore()
 }
}

// ---------- results screen ----------
function mpResult(){
 const room=mp.room
 const rows=[]
 for(const [id,p] of players){
  if(id===room.me)continue // my own row is added below
  rows.push({id,name:p.name,done:p.done,time:p.time,prog:p.latest?p.latest.lap*L+p.latest.d:0,mine:false})
 }
 rows.push({id:room.me,name:myName(),done:me.done,time:me.time,prog:lapIndex*L+d,mine:true})
 rows.sort((a,b)=>{
  if(a.done&&b.done)return a.time-b.time
  if(a.done!==b.done)return a.done?-1:1
  return b.prog-a.prog
 })
 const place=rows.findIndex(q=>q.mine)+1
 const win=rows[0]
 let gap=''
 if(me.done&&win&&win.time!=null&&place>1)gap='　+'+(me.time-win.time).toFixed(2)+'s'
 const board=rows.slice(0,4).map((q,i)=>(i+1)+'. '+q.name+(q.done?' '+timeStr(q.time):'')).join('　')
 return [place===1?'冠軍！':'第 '+place+' 名（聯機）',timeStr(t)+gap+'　·　'+board,'再賽一場']
}

// ---------- weather guard ----------
function guardWeather(step){
 if(racing()&&!isHost()){
  toast('聯機時天氣以房主為準')
  setGuiaWeather(mp.room.cfg.weather||guiaWeather.id)
  return
 }
 origWeather(step)
 if(racing()&&isHost())syncCfg()
}

// ---------- rear-view mirror ----------
// A scissored second pass on the WebGL canvas, top-centre, looking back along
// the car. The HUD canvas above stays transparent there, so the strip reads
// as a mirror. M toggles it; hidden while the start-light gantry is up.
const mirrorCam=new T.PerspectiveCamera(26,2.7,1,630)
let mirrorOn=true
try{mirrorOn=localStorage.getItem('macau26mirror')!=='off'}catch{}
addEventListener('keydown',e=>{
 if(e.code==='KeyM'&&!e.repeat&&!e.metaKey&&!e.ctrlKey&&!e.altKey){
  mirrorOn=!mirrorOn
  try{localStorage.setItem('macau26mirror',mirrorOn?'on':'off')}catch{}
  toast(mirrorOn?'後視鏡：開（M 切換）':'後視鏡：關（M 切換）')
 }
})
function mirrorVisibleNow(){
 return mirrorOn&&!inGarage&&state!=='pause'&&!(startLights||t<1.35)&&!!(cars&&cars[0])
}
function renderMirror(){
 if(!mirrorVisibleNow())return
 // GL state is in buffer pixels. The HUD paints in a 1280-wide virtual space
 // on an 1120-wide canvas stretched over the section, which lands 1:1 on CSS
 // pixels — so the same fractions of the GL buffer line up with the bezel.
 const W=gl.domElement.width,H=gl.domElement.height
 const x0=Math.round(W*400/1280),w=Math.round(W*320/1280)
 const hh=Math.round(H*118/630),y0=Math.round(H-H*126/630)
 // The main pass culls cars behind the chase camera; re-reveal the ones the
 // mirror can see. Visibility is recomputed from scratch every frame anyway.
 for(let j=1;j<cars.length;j++){
  const m=cars[j],b=bots[j-1];if(!m||!b)continue
  const gap=nearGap(b.z-d);m.visible=gap>-150&&gap<-2
 }
 for(const [id,p] of players){
  if(!p.group)continue
  if(id===meId()){p.group.visible=false;continue}
  const s=p.interp;if(!s){p.group.visible=false;continue}
  const gap=nearGap(s.d-d);p.group.visible=gap>-150&&gap<-2
 }
 const car=cars[0],hidden=car.visible
 car.visible=false // keep our own shell out of the mirror
 mirrorCam.aspect=w/hh
 mirrorCam.position.copy(car.position);mirrorCam.position.y+=1.14
 const back=new T.Vector3(0,0,1).applyQuaternion(car.quaternion)
 mirrorCam.up.set(0,1,0)
 mirrorCam.lookAt(mirrorCam.position.clone().add(back))
 gl.setScissorTest(true)
 gl.setViewport(x0,y0,w,hh);gl.setScissor(x0,y0,w,hh)
 gl.render(scene,mirrorCam)
 gl.setScissorTest(false)
 gl.setViewport(0,0,W,H)
 car.visible=hidden
}

// ---------- patch the game hooks ----------
const origStart=start,origTick=tick,origDraw=draw,origShow=show,origToPits=toPits,origWeather=weatherChange,origSelect=showSelection
const origRender=gl.render.bind(gl)
gl.render=(sc,cm)=>{if(sc===scene)placeRemotes();return origRender(sc,cm)}
tick=h=>{const before=state;origTick(h);afterTick(before)}
draw=()=>{origDraw();renderMirror();overlay()}
show=(title,desc,btn)=>{
 if(state==='done'&&racing()&&mp.room.raceOver)[title,desc,btn]=mpResult()
 origShow(title,desc,btn)
}
start=()=>{
 if(state==='pause'||!inRoom())return origStart()
 // In a room: the go button / Enter / 車庫 launch all request a synced race start.
 if(state==='done'&&mp.room.raceOver||state==='ready'||state==='done'){
  if(isHost())startBroadcast()
  else{toHost({t:'restart'});toast('已通知房主開始')}
  return
 }
 origStart()
}
toPits=()=>{
 origToPits()
 mp.live=false
 for(const p of players.values())if(p.group){scene.remove(p.group);p.group=null}
 if(inRoom()){openLobby();renderRoom()}
}
weatherChange=step=>guardWeather(step)
showSelection=e=>{
 origSelect(e)
 if(!inRoom())return
 if(isHost()){
  const p=players.get(meId())
  if(p)p.num=choice.number
  broadcastPlayers()
 }else toHost({t:'car',num:choice.number})
 renderRoom()
}
go.onclick=()=>start()
$('#toGarage').onclick=()=>toPits()

// ---------- boot ----------
const roomParam=(new URLSearchParams(location.search).get('room')||'').trim()
if(/^[0-9]{4,8}$/.test(roomParam)){
 // Invited via ?room=CODE — wait for the garage to settle, then join.
 setTimeout(()=>{openLobby(roomParam.toUpperCase());joinRoom(roomParam.toUpperCase())},600)
}
})()
