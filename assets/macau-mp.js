// Macau GP — online multiplayer add-on. Loaded by index.html right after the
// game script; the original game file is untouched, so its SRI hash stays valid.
// P2P over WebRTC data channels (PeerJS public broker), one host per room.
// Each client simulates its own car and broadcasts a compact track-space state
// (d, x, heading, speed) at ~20 Hz; remote cars are rendered like bots from an
// interpolated buffer. Human-vs-human contact reuses the bot collision model
// locally on each side, so both ends feel the same push without desyncing.
;(()=>{
'use strict'
const CODE_CHARS='ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const PEER_CDN='https://cdn.jsdelivr.net/npm/peerjs@1.5.5/dist/peerjs.min.js'
const ROOM_PREFIX='macaugp26-'
// STUN covers most home networks; the open TURN relays rescue symmetric-NAT
// links (common on mobile carriers) where direct P2P cannot punch through.
const PEER_ICE={config:{iceServers:[
 {urls:'stun:stun.l.google.com:19302'},
 {urls:'stun:global.stun.twilio.com:3478'},
 {urls:'stun:stun.cloudflare.com:3478'},
 {urls:'turn:openrelay.metered.ca:80',username:'openrelayproject',credential:'openrelayproject'},
 {urls:'turn:openrelay.metered.ca:443',username:'openrelayproject',credential:'openrelayproject'},
 {urls:'turn:openrelay.metered.ca:443?transport=tcp',username:'openrelayproject',credential:'openrelayproject'}
]}}
const NET_ERRS=['network','server-error','socket-error','socket-closed']
const MAX_PLAYERS=8,SEND_MS=50,RENDER_DELAY=130,EXTRAPOLATE=.32,TICKS_PER_M=L/6120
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
#mpToggles button{flex:1;font-size:12.5px;padding:8px 4px}
#mpToggles button[aria-pressed=true]{background:#123c33;border-color:#71fce1;color:#bffce9}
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
   <div class="row"><input id="mpCode" maxlength="5" placeholder="房間號碼" style="letter-spacing:.3em;text-transform:uppercase"><button id="mpJoin" style="flex:0 0 34%">加入房間</button></div>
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
 const code=codeInput.value.trim().toUpperCase()
 if(!/^[A-Z0-9]{4,8}$/.test(code))return showStatus('請輸入 4-8 位房間號碼',true)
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

// ---------- networking ----------
function loadPeer(){
 if(window.Peer)return Promise.resolve(window.Peer)
 return new Promise((ok,no)=>{
  const s=document.createElement('script')
  s.src=PEER_CDN;s.onload=()=>window.Peer?ok(window.Peer):no(Error('PeerJS 載入失敗'))
  s.onerror=()=>no(Error('無法連接 PeerJS CDN'))
  document.head.append(s)
 })
}
const genCode=()=>Array.from({length:5},()=>CODE_CHARS[Math.random()*CODE_CHARS.length|0]).join('')
function wire(conn,onMsg){
 conn.__lastRcv=now()
 conn.on('data',d=>{conn.__lastRcv=now();try{onMsg(d&&d.t?d:{t:'?',d})}catch(e){}})
 // A closed tab dies without a graceful close frame; watch the heartbeat instead.
 const keep=setInterval(()=>{
  if(!conn.open){clearInterval(keep);return}
  if(now()-conn.__lastRcv>12000){
   clearInterval(keep)
   try{conn.close()}catch{}
   handleDeath(conn)
   return
  }
  send(conn,{t:'ping'})
 },3000)
 conn.on('close',()=>clearInterval(keep))
}
function handleDeath(conn){
 const room=mp.room;if(!room)return
 if(room.host)hostDrop(conn.peer)
 else if(conn.peer===room.hostId&&mp.room===room){
  teardown();toast('房主離開，房間已解散');openLobby()
 }
}
function send(conn,msg){try{conn.send(msg)}catch(e){}}
// Mobile browsers kill the signaling WebSocket within seconds of the tab being
// backgrounded, which strands the room and stalls every later join attempt.
// Keep the socket alive and re-establish it on return to the foreground.
function keepSignaling(peer,room){
 const poke=()=>{
  if(mp.room!==room||peer.destroyed)return
  if(peer.disconnected){
   showStatus(room.host?'訊號服務暫斷，重連中…（返入遊戲頁面會自動恢復）':'訊號服務重連中…')
   try{peer.reconnect()}catch(e){}
  }
 }
 room.poke=poke
 peer.on('disconnected',poke)
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)poke()})
 const iv=setInterval(()=>{
  if(mp.room!==room||peer.destroyed){clearInterval(iv);return}
  if(peer.disconnected)poke()
 },8000)
 peer.on('open',()=>{
  if(mp.room===room)showStatus(room.host?'房間已開 · 等待車手加入':'已加入房間 '+room.code)
 })
}
function broadcast(msg,except){
 for(const [id,conn] of mp.room.conns)if(id!==except)send(conn,msg)
}
function toHost(msg){const c=mp.room.conns.get(mp.room.hostId);if(c)send(c,msg)}

function createRoom(){
 showStatus('連接訊號服務…')
 lockButtons(true)
 loadPeer().then(Peer=>{
  const code=genCode(),peer=new Peer(ROOM_PREFIX+code,Object.assign({debug:0},PEER_ICE))
  const room=mp.room={code,host:true,peer,me:'',hostId:ROOM_PREFIX+code,conns:new Map(),order:[],cfg:{bots:true,bump:true,mode,weather:guiaWeather.id}}
  peer.on('open',id=>{
   room.me=id;room.order=[id]
   players.set(id,{name:myName(),num:choice.number,host:true,latest:null,buf:[],done:false,time:null})
   lockButtons(false);showStatus('房間已開 · 等待車手加入')
   renderRoom()
  })
  peer.on('connection',conn=>{
   conn.on('open',()=>{
    wire(conn,msg=>hostOnMsg(conn,msg))
    room.conns.set(conn.peer,conn)
   })
   conn.on('close',()=>hostDrop(conn.peer))
   conn.on('error',()=>hostDrop(conn.peer))
  })
  peer.on('error',e=>{
   if(e.type==='unavailable-id'){peer.destroy();mp.room=null;createRoom();return}
   if(NET_ERRS.includes(e.type)){if(room.poke)room.poke();return}
   failRoom('訊號服務錯誤：'+(e.type||e.message))
  })
  keepSignaling(peer,room)
 }).catch(e=>failRoom(e.message))
}
function hostDrop(id){
 const room=mp.room;if(!room||!room.conns.has(id))return
 room.conns.delete(id)
 const i=room.order.indexOf(id);if(i>-1)room.order.splice(i,1)
 const p=players.get(id)
 players.delete(id)
 if(p&&p.group)scene.remove(p.group)
 broadcast({t:'bye',id})
 toast((p?p.name:'車手')+' 離開咗房間')
 renderRoom()
}
function joinRoom(code){
 const name=myName()
 showStatus('連接訊號服務…')
 lockButtons(true)
 loadPeer().then(Peer=>{
  const peer=new Peer(Object.assign({debug:0},PEER_ICE))
  const room=mp.room={code,host:false,peer,me:'',hostId:ROOM_PREFIX+code,conns:new Map(),order:[],cfg:null}
  peer.on('open',id=>{
   room.me=id
   const conn=peer.connect(room.hostId,{reliable:true,serialization:'json'})
   room.conns.set(room.hostId,conn)
   wire(conn,msg=>guestOnMsg(conn,msg))
   conn.on('open',()=>send(conn,{t:'hi',name,num:choice.number}))
   conn.on('close',()=>{if(mp.room===room){teardown();toast('房主離開，房間已解散');openLobby()}})
   showStatus('加入房間 '+code+' …（建立 P2P 連線）')
   // Show the ICE negotiation stage so a stall is never silent.
   const pc=conn.peerConnection
   const iceTag={checking:'協商中…',connected:'已接通 ✓',completed:'已接通 ✓',failed:'直連失敗，改試中繼…',disconnected:'連線不穩…'}
   if(pc)pc.oniceconnectionstatechange=()=>{
    if(mp.room!==room)return
    const tag=iceTag[pc.iceConnectionState]
    if(tag)showStatus('加入房間 '+code+' …（'+tag+'）')
   }
   // Never hang forever: after 25s without a live channel, say so clearly.
   room.stall=setTimeout(()=>{
    if(mp.room===room&&!room.cfg&&!conn.open)
     failRoom('25 秒未能接通房主。多數係網絡阻隔或房主頁面被手機暫停：請房主返入遊戲頁面開返房間，或雙方改用流動數據、避免公共 WiFi／VPN 再試。')
   },25000)
  })
  peer.on('error',e=>{
   if(e.type==='peer-unavailable')failRoom('搵唔到房間 '+code+' — 房主可能已離開遊戲頁面。請房主返入遊戲開返房間，或核對房號再試')
   else if(NET_ERRS.includes(e.type)){if(room.poke)room.poke();return}
   else failRoom('訊號服務錯誤：'+(e.type||e.message))
  })
  keepSignaling(peer,room)
 }).catch(e=>failRoom(e.message))
}
function failRoom(msg){
 lockButtons(false);showStatus(msg,true)
 if(mp.room){try{if(mp.room.stall)clearTimeout(mp.room.stall)}catch{}try{mp.room.peer.destroy()}catch{}mp.room=null}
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
  for(const conn of room.conns.values()){send(conn,{t:'bye',id:room.me});try{conn.close()}catch{}}
  try{room.peer.destroy()}catch{}
 }
 for(const p of players.values())if(p.group)scene.remove(p.group)
 players.clear();mp.room=null;mp.live=false
}
addEventListener('beforeunload',()=>{if(mp.room)broadcast({t:'bye',id:mp.room.me})})

// ---------- host message handling ----------
function hostOnMsg(conn,msg){
 const room=mp.room;if(!room)return
 const id=conn.peer
 switch(msg.t){
  case 'hi':{
   if(players.size>=MAX_PLAYERS){send(conn,{t:'full'});conn.close();return}
   const p=players.get(id)||{latest:null,buf:[],group:null,gnum:0,sprite:null,done:false,time:null}
   p.name=String(msg.name||'車手').slice(0,10);p.num=Number(msg.num)||choice.number;p.host=false
   players.set(id,p)
   if(!room.order.includes(id))room.order.push(id)
   send(conn,{t:'room',code:room.code,cfg:room.cfg,order:room.order,list:playersSnapshot()})
   broadcastPlayers(id)
   toast(p.name+' 加入咗房間')
   renderRoom()
   break}
  case 'st':
   applyState(msg);broadcast({t:'st',id,s:msg.s},id);break
  case 'car':{
   const p=players.get(id);if(!p)break
   p.num=Number(msg.num)||p.num
   broadcastPlayers(id)
   if(p.group&&p.gnum!==p.num){scene.remove(p.group);p.group=null}
   renderRoom();break}
  case 'restart':if(state!=='race')startBroadcast();break
  case 'done':{const p=players.get(id);if(p){p.done=true;p.time=msg.time}
   mp.room.raceOver=true
   broadcast({t:'done',id,time:msg.time,name:msg.name},id)
   toast(msg.name+' 完成 '+timeStr(msg.time));break}
  case 'ping':break
  default:if(msg.id)applyBye(msg)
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
function guestOnMsg(conn,msg){
 const room=mp.room;if(!room)return
 switch(msg.t){
  case 'room':{
   room.cfg=msg.cfg;room.order=msg.order.slice()
   if(room.stall)clearTimeout(room.stall)
   for(const q of msg.list){
    const p=players.get(q.id)||{latest:null,buf:[],group:null,gnum:0,sprite:null}
    Object.assign(p,{name:q.name,num:q.num,host:q.host,done:q.done,time:q.time})
    players.set(q.id,p)
   }
   if(msg.cfg.weather&&msg.cfg.weather!==guiaWeather.id)setGuiaWeather(msg.cfg.weather)
   mode=msg.cfg.mode;options()
   lockButtons(false);showStatus('已加入房間 '+room.code)
   renderRoom();break}
  case 'players':{
   room.order=msg.order.slice()
   for(const q of msg.list){
    const p=players.get(q.id)||{latest:null,buf:[],group:null,gnum:0,sprite:null}
    Object.assign(p,{name:q.name,num:q.num,host:q.host,done:q.done,time:q.time})
    players.set(q.id,p)
    if(p.group&&p.gnum!==q.num){scene.remove(p.group);p.group=null}
   }
   for(const id of [...players.keys()])if(!msg.list.some(q=>q.id===id)){const p=players.get(id);if(p&&p.group)scene.remove(p.group);players.delete(id)}
   renderRoom();break}
  case 'cfg':{
   room.cfg=msg.cfg
   if(msg.cfg.weather&&msg.cfg.weather!==guiaWeather.id&&mp.live)setGuiaWeather(msg.cfg.weather)
   renderRoom();break}
  case 'st':applyState(msg);break
  case 'start':startMpRace(msg.cfg);break
  case 'done':{
   const p=players.get(msg.id)
   if(p){p.done=true;p.time=msg.time}
   room.raceOver=true
   toast(msg.name+' 完成 '+timeStr(msg.time));break}
  case 'bye':applyBye(msg);break
  case 'full':failRoom('房間已滿（上限 '+MAX_PLAYERS+' 人）');break
 }
}

// ---------- shared sends ----------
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
 broadcast({t:'start',cfg:room.cfg})
 startMpRace(room.cfg)
}

// ---------- race lifecycle ----------
function gridSlot(i,total,cal=0){ // mirrors gridRace(): slot 0 is pole, total = full field size
 const row=total-i-1
 const z=stationAt(-3.6-8*(row-1)-cal-.085)
 return {z,x:(row%2?3.06:-3.06)/lane(z)}
}
function startMpRace(cfg){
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
 if(isHost())broadcast(msg);else toHost(msg)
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

// ---------- patch the game hooks ----------
const origStart=start,origTick=tick,origDraw=draw,origShow=show,origToPits=toPits,origWeather=weatherChange,origSelect=showSelection
const origRender=gl.render.bind(gl)
gl.render=(sc,cm)=>{if(sc===scene)placeRemotes();return origRender(sc,cm)}
tick=h=>{const before=state;origTick(h);afterTick(before)}
draw=()=>{origDraw();overlay()}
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
if(/^[A-Z0-9]{4,8}$/i.test(roomParam)){
 // Invited via ?room=CODE — wait for the garage to settle, then join.
 setTimeout(()=>{openLobby(roomParam.toUpperCase());joinRoom(roomParam.toUpperCase())},600)
}
})()
