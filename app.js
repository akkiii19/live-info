(function(){
'use strict';

// ============================================================
// STATE & CONSTANTS
// ============================================================
var ST={FAV:'li_fav',KEY:'li_apikey',CACHE:'li_cache',SEL:'li_sel',FB:'li_fb',MODEL:'li_model',ARTIST_INFO:'li_artist_info',TICKET_SITES:'li_ticket_sites',DOMESTIC:'li_domestic',EVENT_STATUS:'li_event_status',EVENT_MEMO:'li_event_memo',PAST_FILTER:'li_past_filter',DELETED_STATUS:'li_deleted_status'};
var MODELS=['gemini-3.5-flash','gemini-3-flash-preview','gemini-3.1-flash-lite','gemini-2.5-pro','gemini-2.5-flash','gemini-2.5-flash-lite'];
var TICKET_SITE_LIST=[
  {id:'eplus',name:'e+',domain:'eplus.jp'},
  {id:'tpia',name:'チケットぴあ',domain:'t.pia.jp'},
  {id:'ltike',name:'ローチケ',domain:'l-tike.com'},
  {id:'livefans',name:'LiveFans',domain:'livefans.jp'},
  {id:'zaiko',name:'ZAIKO',domain:'zaiko.io'}
];
var PAST_FILTER_OPTIONS=[
  {id:'future',label:'今日以降のみ'},
  {id:'3m',label:'3ヶ月前まで'},
  {id:'6m',label:'6ヶ月前まで'},
  {id:'1y',label:'1年前まで'},
  {id:'all',label:'すべて'}
];
var STATUS_EMOJI={ki:'⭐',yo:'🎧',ka:'🎵',ar:'📘'};
var STATUS_LABEL={ki:'気になる',yo:'参加予定',ka:'参加',ar:'アーカイブ'};
var STATUS_CLS={ki:'ev-ki',yo:'ev-yo',ka:'ev-ka',ar:'ev-ar'};

var favorites=loadJSON(ST.FAV,[]);
var artistInfo=loadJSON(ST.ARTIST_INFO,{});
var selectedTicketSites=loadJSON(ST.TICKET_SITES,[]);
var domesticOnly=localStorage.getItem(ST.DOMESTIC)==='true';
var pastFilter=localStorage.getItem(ST.PAST_FILTER)||'future';
var eventStatus=loadJSON(ST.EVENT_STATUS,{});
var deletedStatusKeys=loadJSON(ST.DELETED_STATUS,{});
var eventMemo=loadJSON(ST.EVENT_MEMO,{});
var selected=localStorage.getItem(ST.SEL)||'ALL';
var cache=loadJSON(ST.CACHE,{});
var MODEL=localStorage.getItem(ST.MODEL)||'gemini-2.5-flash';
var mobileView='home';
var searchActive=false;
var searchQuery='';
var searchResults=[];
var currentSubtab='list';
var calYear=new Date().getFullYear();
var calMonth=new Date().getMonth();
var fbReady=false;
var currentUser=null;
var dragIndex=-1;
var editingArtist=null;
var statusFilter='all';
var openMemoKey=null;
var calShowTicket=false;

// ============================================================
// STORAGE
// ============================================================
function loadJSON(k,fb){try{var v=localStorage.getItem(k);return v?JSON.parse(v):fb;}catch(e){return fb;}}
function saveFav(){localStorage.setItem(ST.FAV,JSON.stringify(favorites));}
function saveCache(){localStorage.setItem(ST.CACHE,JSON.stringify(cache));}
function saveSelected(){localStorage.setItem(ST.SEL,selected);}
function saveArtistInfo(){localStorage.setItem(ST.ARTIST_INFO,JSON.stringify(artistInfo));}
function saveTicketSites(){localStorage.setItem(ST.TICKET_SITES,JSON.stringify(selectedTicketSites));}
function saveEventStatus(){localStorage.setItem(ST.EVENT_STATUS,JSON.stringify(eventStatus));}
function saveEventMemo(){localStorage.setItem(ST.EVENT_MEMO,JSON.stringify(eventMemo));}
function markStatusDeleted(key){
  deletedStatusKeys[key]=Date.now();
  localStorage.setItem(ST.DELETED_STATUS,JSON.stringify(deletedStatusKeys));
}
function unmarkStatusDeleted(key){
  delete deletedStatusKeys[key];
  localStorage.setItem(ST.DELETED_STATUS,JSON.stringify(deletedStatusKeys));
}
function applyTombstones(fsStatus){
  // ローカルで削除済みのキーはFirestoreデータからも除去する
  Object.keys(deletedStatusKeys).forEach(function(key){delete fsStatus[key];});
  return fsStatus;
}
function getApiKey(){return localStorage.getItem(ST.KEY)||'';}
function setApiKey(v){localStorage.setItem(ST.KEY,v);}
function getFbConfig(){return loadJSON(ST.FB,null);}
function setFbConfig(v){localStorage.setItem(ST.FB,JSON.stringify(v));}

// ============================================================
// STATUS KEY & MIGRATION
// ============================================================
function statusKey(e){return (e.date||'')+'__'+(e.artist||e._fav||'');}
function migrateKeys(){
  var changed=false;
  var newStatus={};
  Object.keys(eventStatus).forEach(function(key){
    var parts=key.split('__');
    var newKey=parts.length>=2?parts[0]+'__'+parts[1]:key;
    if(!newStatus[newKey]){newStatus[newKey]=eventStatus[key];if(newKey!==key)changed=true;}
  });
  var newMemo={};
  Object.keys(eventMemo).forEach(function(key){
    var parts=key.split('__');
    var newKey=parts.length>=2?parts[0]+'__'+parts[1]:key;
    if(!newMemo[newKey]){newMemo[newKey]=eventMemo[key];if(newKey!==key)changed=true;}
  });
  if(changed){eventStatus=newStatus;eventMemo=newMemo;saveEventStatus();saveEventMemo();}
}
function deduplicateItems(items){
  var seen={};
  return (items||[]).filter(function(item){
    var k=statusKey(item);
    if(seen[k])return false;
    seen[k]=true;return true;
  });
}

// ============================================================
// PAST FILTER
// ============================================================
function pastFilterCutoff(){
  var today=new Date();today.setHours(0,0,0,0);
  if(pastFilter==='future')return today.toISOString().slice(0,10);
  if(pastFilter==='3m'){var d=new Date(today);d.setMonth(d.getMonth()-3);return d.toISOString().slice(0,10);}
  if(pastFilter==='6m'){var d=new Date(today);d.setMonth(d.getMonth()-6);return d.toISOString().slice(0,10);}
  if(pastFilter==='1y'){var d=new Date(today);d.setFullYear(d.getFullYear()-1);return d.toISOString().slice(0,10);}
  return null; // all
}
function passesDateFilter(dateStr){
  var cutoff=pastFilterCutoff();
  if(!cutoff)return true;
  return (dateStr||'')>=cutoff;
}

// ============================================================
// OTHERS: お気に入りに入っていないがステータスあり
// ============================================================
function getOthersArtists(){
  var others={};
  Object.keys(eventStatus).forEach(function(key){
    if(!eventStatus[key])return;
    var parts=key.split('__');
    var artist=parts[1]||'';
    if(artist&&favorites.indexOf(artist)===-1){others[artist]=true;}
  });
  return Object.keys(others).sort();
}
function hasOthers(){return getOthersArtists().length>0;}

// ============================================================
// FIREBASE
// ============================================================
function initFirebase(config){
  if(fbReady)return true;
  try{
    if(!firebase.apps.length){firebase.initializeApp(config);}
    firebase.auth().onAuthStateChanged(function(user){
      currentUser=user;updateLoginAreas();
      var hu=document.getElementById('header-user');
      if(hu)hu.textContent=user?(user.displayName||user.email):'';
      if(user){loadFavFromFirestore();}
    });
    fbReady=true;return true;
  }catch(e){console.error('Firebase init error:',e);return false;}
}
function signInUser(){if(!fbReady)return;var p=new firebase.auth.GoogleAuthProvider();firebase.auth().signInWithPopup(p).catch(function(e){alert('ログインに失敗しました: '+e.message);});}
function signOutUser(){if(!fbReady)return;firebase.auth().signOut();}
function saveFavToFirestore(){
  if(!fbReady||!currentUser)return;
  firebase.firestore().collection('users').doc(currentUser.uid).set({favorites:favorites,artistInfo:artistInfo,eventMemo:eventMemo},{merge:true}).catch(console.error);
}
// eventStatusは個別キー単位でFirestoreを更新する(setのmerge:trueは
// ネストしたオブジェクトの既存キーを削除できないため、消す場合は
// FieldValue.deleteでそのキーだけをピンポイントに削除する)
function updateStatusInFirestore(key,value){
  if(!fbReady||!currentUser)return;
  var updateObj={};
  if(value===null||value===undefined){
    updateObj['eventStatus.'+key]=firebase.firestore.FieldValue.delete();
  }else{
    updateObj['eventStatus.'+key]=value;
  }
  firebase.firestore().collection('users').doc(currentUser.uid).set(updateObj,{merge:true}).catch(console.error);
}
function loadFavFromFirestore(){
  if(!fbReady||!currentUser)return;
  firebase.firestore().collection('users').doc(currentUser.uid).get().then(function(doc){
    if(doc.exists){
      var d=doc.data();
      if(d.favorites){favorites=d.favorites;saveFav();}
      if(d.artistInfo){artistInfo=d.artistInfo;saveArtistInfo();}
      if(d.eventStatus){eventStatus=applyTombstones(d.eventStatus);saveEventStatus();}
      if(d.eventMemo){eventMemo=d.eventMemo;saveEventMemo();}
      migrateKeys();updateFavLists();updateMainView();
    }
  }).catch(console.error);
}

// ============================================================
// GEMINI API
// ============================================================
function buildPrompt(query,artistName){
  var info=artistName?artistInfo[artistName]:null;
  var prioritySites=[];
  if(info){
    if(info.official)prioritySites.push(info.official);
    if(info.x)prioritySites.push(info.x);
    (info.other||[]).forEach(function(u){if(u)prioritySites.push(u);});
  }
  selectedTicketSites.forEach(function(id){
    var s=TICKET_SITE_LIST.filter(function(t){return t.id===id;})[0];
    if(s)prioritySites.push(s.domain);
  });
  var sourceHint=prioritySites.length?'\n特に以下のサイトを優先的に参照してください:\n'+prioritySites.map(function(u){return '- '+u;}).join('\n')+'\n':'';
  var domesticHint=domesticOnly?'\n日本国内の公演・イベントのみを返してください。海外公演は除外してください。\n':'';
  return 'あなたは音楽ライブ・フェスティバルの出演情報の専門家です。'
    +'「'+query+'」について、Google検索を使って調べ、今後予定されている確定済みのライブ・フェスティバル出演情報を日付順に最大20件、'
    +'JSONのみで返してください。前置き・説明文・マークダウン記号は不要です。'
    +domesticHint+sourceHint
    +'\n[{"date":"YYYY-MM-DD","artist":"出演者名","title":"イベント名・会場名","source":"参考URL(なければ空文字)"}]\n'
    +'該当情報がない場合は [] のみを返してください。';
}
async function fetchEvents(query,artistName){
  var key=getApiKey();
  if(!key)throw new Error('Gemini APIキーが未設定です。設定から入力してください。');
  var res=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+MODEL+':generateContent',{
    method:'POST',
    headers:{'Content-Type':'application/json','x-goog-api-key':key},
    body:JSON.stringify({contents:[{parts:[{text:buildPrompt(query,artistName)}]}],tools:[{google_search:{}}]})
  });
  if(!res.ok){var t=await res.text();throw new Error('Gemini APIエラー('+res.status+'): '+t.slice(0,200));}
  var data=await res.json();
  var text='';
  (data.candidates||[]).forEach(function(c){(c.content.parts||[]).forEach(function(p){if(p.text)text+=p.text;});});
  var clean=text.replace(/```json|```/g,'').trim();
  try{var arr=JSON.parse(clean);return Array.isArray(arr)?arr:[];}catch(e){return[];}
}

// ============================================================
// FAVORITES
// ============================================================
function addFavorite(name){
  name=(name||'').trim();
  if(!name||favorites.indexOf(name)!==-1)return false;
  favorites.push(name);saveFav();saveFavToFirestore();return true;
}
function removeFavorite(name){
  favorites=favorites.filter(function(f){return f!==name;});
  delete cache[name];
  if(selected===name||selected==='OTHERS'){selected='ALL';saveSelected();}
  saveFav();saveCache();saveFavToFirestore();
}
function selectFav(key){
  if(key==='ALL'||selected===key){selected='ALL';}else{selected=key;}
  saveSelected();
}

// ============================================================
// HELPERS
// ============================================================
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function dateParts(str){
  var p=(str||'').split('-');
  if(p.length<3)return{yr:'?',mon:'?',day:'?'};
  return{yr:p[0],mon:parseInt(p[1],10)+'月',day:String(parseInt(p[2],10))};
}
function fmtDate(str){
  if(!str)return '';
  var p=str.split('-');
  return p.length>=3?p[0]+'年'+parseInt(p[1])+'月'+parseInt(p[2])+'日':'';
}
function combinedAll(){
  var all=[];
  favorites.forEach(function(name){var e=cache[name];if(e&&e.items)e.items.forEach(function(item){all.push(Object.assign({},item,{_fav:name}));});});
  return all.sort(function(a,b){return(a.date||'').localeCompare(b.date||'');});
}
function getStatusOnlyList(forSelected){
  var items=[];var seen={};
  Object.keys(eventStatus).forEach(function(key){
    var st=eventStatus[key];if(!st)return;
    var parts=key.split('__');if(parts.length<2)return;
    var date=parts[0],artist=parts[1];
    // OTHERS: favoriteに入っていないアーティストのみ
    if(forSelected==='OTHERS'&&favorites.indexOf(artist)!==-1)return;
    if(forSelected&&forSelected!=='ALL'&&forSelected!=='OTHERS'&&artist!==forSelected)return;
    if(seen[key])return;seen[key]=true;
    // キャッシュに既にある場合はスキップ
    var inCache=false;
    var cItems=(cache[artist]&&cache[artist].items)||[];
    for(var i=0;i<cItems.length;i++){if(statusKey(cItems[i])===key){inCache=true;break;}}
    if(!inCache)items.push({date:date,artist:artist,title:'',source:'',_fav:artist,_statusOnly:true});
  });
  return items.sort(function(a,b){return(a.date||'').localeCompare(b.date||'');});
}
function getCurrentList(){
  var items=[];
  if(selected==='OTHERS'){
    // OTHERSはステータスのみ(キャッシュなし)
    items=getStatusOnlyList('OTHERS');
  } else if(selected==='ALL'){
    var combined=favorites.some(function(n){return!!cache[n];})?combinedAll():[];
    var keys={};combined.forEach(function(e){keys[statusKey(e)]=true;});
    getStatusOnlyList('ALL').forEach(function(e){if(!keys[statusKey(e)])combined.push(e);});
    // OTHERSのステータス済みも追加
    getStatusOnlyList('OTHERS').forEach(function(e){if(!keys[statusKey(e)]){combined.push(e);keys[statusKey(e)]=true;}});
    items=combined.sort(function(a,b){return(a.date||'').localeCompare(b.date||'');});
  } else {
    var e=cache[selected];
    var cached=e&&e.items?e.items.map(function(item){return Object.assign({},item,{_fav:selected});}):[];
    var keys2={};cached.forEach(function(e){keys2[statusKey(e)]=true;});
    getStatusOnlyList(selected).forEach(function(e){if(!keys2[statusKey(e)])cached.push(e);});
    items=cached.sort(function(a,b){return(a.date||'').localeCompare(b.date||'');});
  }
  // 日付フィルター適用(アーカイブは日付フィルター対象外)
  items=items.filter(function(e){
    var st=eventStatus[statusKey(e)];
    if(st==='ar')return true; // アーカイブは常に含める(後でフィルターで分ける)
    return passesDateFilter(e.date);
  });
  return items.length?items:null;
}
function gcalUrl(e){
  var d=(e.date||'').replace(/-/g,'');
  return 'https://calendar.google.com/calendar/render?action=TEMPLATE'
    +'&text='+encodeURIComponent((e.artist||e._fav||'')+' / '+(e.title||''))
    +'&dates='+d+'/'+d
    +'&details='+encodeURIComponent(e.title||'');
}

// ============================================================
// ICS EXPORT
// ============================================================
function exportIcs(){
  var items=[];
  (getCurrentList()||[]).forEach(function(e){var st=eventStatus[statusKey(e)];if(st&&st!=='ar')items.push(e);});
  if(!items.length){alert('ステータスを設定したイベントがありません');return;}
  var lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Live Info//JP'];
  items.forEach(function(e){
    var d=(e.date||'').replace(/-/g,'');var st=eventStatus[statusKey(e)];
    lines.push('BEGIN:VEVENT','UID:'+d+'-'+Math.random().toString(36).slice(2)+'@liveinfo',
      'DTSTART;VALUE=DATE:'+d,'DTEND;VALUE=DATE:'+d,
      'SUMMARY:'+(e.artist||e._fav||'')+' / '+(e.title||''),
      'DESCRIPTION:'+STATUS_EMOJI[st]+' '+(STATUS_LABEL[st]||''),'END:VEVENT');
  });
  lines.push('END:VCALENDAR');
  var blob=new Blob([lines.join('\r\n')],{type:'text/calendar'});
  var a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='liveinfo.ics';a.click();
}

// ============================================================
// RENDERING – FAV LIST
// ============================================================
function renderFavListHTML(){
  var html='<div class="fav-wrap"><button class="fav-item all-item'+(selected==='ALL'?' active':'')+'" data-fav="ALL">ALL</button></div>';
  favorites.forEach(function(name,i){
    var info=artistInfo[name]||{};
    var hasInfo=info.official||info.x||(info.other&&info.other.some(function(u){return!!u;}));
    var isEditing=editingArtist===name;
    var other=info.other||['','',''];
    html+='<div class="fav-wrap'+(isEditing?' editing':'')+'" draggable="true" data-index="'+i+'">'
      +'<div class="fav-row">'
      +'<button class="fav-item'+(selected===name?' active':'')+'" data-fav="'+esc(name)+'">'+esc(name)+(hasInfo?'<span class="info-dot"></span>':'')+'</button>'
      +'<button class="fav-edit-btn'+(isEditing?' active':'')+'" data-edit="'+esc(name)+'" title="URL設定">✏</button>'
      +'<button class="fav-remove-btn" data-remove="'+esc(name)+'">×</button>'
      +'</div>';
    if(isEditing){
      html+='<div class="fav-edit-panel" draggable="false">'
        +'<input class="edit-field" data-field="official" placeholder="公式サイトURL" value="'+esc(info.official||'')+'">'
        +'<input class="edit-field" data-field="x" placeholder="公式X(Twitter)URL" value="'+esc(info.x||'')+'">'
        +'<input class="edit-field" data-field="other0" placeholder="その他URL 1" value="'+esc(other[0]||'')+'">'
        +'<input class="edit-field" data-field="other1" placeholder="その他URL 2" value="'+esc(other[1]||'')+'">'
        +'<input class="edit-field" data-field="other2" placeholder="その他URL 3" value="'+esc(other[2]||'')+'">'
        +'<button class="edit-save-btn full-btn" data-save="'+esc(name)+'">保存</button>'
        +'</div>';
    }
    html+='</div>';
  });
  // OTHERS
  if(hasOthers()){
    html+='<div class="fav-wrap"><button class="fav-item others-item'+(selected==='OTHERS'?' active':'')+'" data-fav="OTHERS">OTHERS</button></div>';
  }
  return html;
}
function updateFavLists(){
  ['fav-list','fav-list-m'].forEach(function(id){
    var el=document.getElementById(id);if(!el)return;
    el.innerHTML=renderFavListHTML();bindFavClicks(el);bindDragDrop(el);
  });
}
function bindFavClicks(container){
  container.querySelectorAll('.fav-item').forEach(function(btn){
    btn.addEventListener('click',function(){
      selectFav(btn.dataset.fav);searchActive=false;editingArtist=null;
      updateFavLists();updateMainView();
      if(mobileView!=='home')switchMobileView('home');
    });
  });
  container.querySelectorAll('.fav-edit-btn').forEach(function(btn){
    btn.addEventListener('click',function(e){e.stopPropagation();editingArtist=(editingArtist===btn.dataset.edit)?null:btn.dataset.edit;updateFavLists();});
  });
  container.querySelectorAll('.fav-remove-btn').forEach(function(btn){
    btn.addEventListener('click',function(e){
      e.stopPropagation();removeFavorite(btn.dataset.remove);
      if(editingArtist===btn.dataset.remove)editingArtist=null;
      updateFavLists();updateMainView();
    });
  });
  container.querySelectorAll('.edit-save-btn').forEach(function(btn){
    btn.addEventListener('click',function(){
      var name=btn.dataset.save;
      var panel=btn.closest('.fav-edit-panel');
      var info={official:'',x:'',other:['','','']};
      panel.querySelectorAll('.edit-field').forEach(function(input){
        var f=input.dataset.field;
        if(f==='official')info.official=input.value.trim();
        else if(f==='x')info.x=input.value.trim();
        else if(f==='other0')info.other[0]=input.value.trim();
        else if(f==='other1')info.other[1]=input.value.trim();
        else if(f==='other2')info.other[2]=input.value.trim();
      });
      artistInfo[name]=info;saveArtistInfo();saveFavToFirestore();editingArtist=null;updateFavLists();
    });
  });
}

// ============================================================
// DRAG & DROP
// ============================================================
function bindDragDrop(container){
  container.querySelectorAll('.fav-wrap[draggable]').forEach(function(wrap){
    wrap.addEventListener('dragstart',function(e){
      if(e.target.tagName==='INPUT'||e.target.tagName==='BUTTON'){e.preventDefault();return;}
      dragIndex=parseInt(wrap.dataset.index);setTimeout(function(){wrap.classList.add('dragging');},0);
    });
    wrap.addEventListener('dragend',function(){
      wrap.classList.remove('dragging');
      container.querySelectorAll('.fav-wrap').forEach(function(w){w.classList.remove('drag-over-top','drag-over-bottom');});
    });
    wrap.addEventListener('dragover',function(e){
      e.preventDefault();
      container.querySelectorAll('.fav-wrap').forEach(function(w){w.classList.remove('drag-over-top','drag-over-bottom');});
      var rect=wrap.getBoundingClientRect();
      wrap.classList.add(e.clientY<rect.top+rect.height/2?'drag-over-top':'drag-over-bottom');
    });
    wrap.addEventListener('drop',function(e){
      e.preventDefault();
      var targetIndex=parseInt(wrap.dataset.index);
      if(isNaN(dragIndex)||dragIndex===-1||dragIndex===targetIndex)return;
      var insertAfter=e.clientY>=(wrap.getBoundingClientRect().top+wrap.getBoundingClientRect().height/2);
      var item=favorites.splice(dragIndex,1)[0];
      var newIdx=targetIndex>dragIndex?targetIndex-(insertAfter?0:1):targetIndex+(insertAfter?1:0);
      favorites.splice(Math.max(0,Math.min(newIdx,favorites.length)),0,item);
      dragIndex=-1;saveFav();saveFavToFirestore();updateFavLists();updateMainView();
    });
  });
}

// ============================================================
// MEMO PANEL
// ============================================================
function renderMemoPanelHTML(key,memo){
  memo=memo||{};
  return '<div class="memo-panel">'
    +'<div class="memo-row"><label class="memo-label">チケット申込開始日</label><input class="memo-input" type="date" data-field="ticketStart" value="'+esc(memo.ticketStart||'')+'"></div>'
    +'<div class="memo-row"><label class="memo-label">チケット申込終了日</label><input class="memo-input" type="date" data-field="ticketEnd" value="'+esc(memo.ticketEnd||'')+'"></div>'
    +'<div class="memo-row"><label class="memo-label">抽選結果発表日</label><input class="memo-input" type="date" data-field="announceDate" value="'+esc(memo.announceDate||'')+'"></div>'
    +'<div class="memo-row"><label class="memo-label">チケット代金</label><input class="memo-input" type="text" data-field="price" placeholder="例: ¥7,800" value="'+esc(memo.price||'')+'"></div>'
    +'<div class="memo-row"><label class="memo-label">メモ</label><input class="memo-input" type="text" data-field="note" placeholder="自由メモ" value="'+esc(memo.note||'')+'"></div>'
    +'<button class="memo-save-btn" data-mkey="'+esc(key)+'">保存</button>'
    +'</div>';
}
function bindMemoPanels(container){
  container.querySelectorAll('.memo-save-btn').forEach(function(btn){
    btn.addEventListener('click',function(){
      var key=btn.dataset.mkey;
      var panel=btn.closest('.memo-panel');
      var memo={};
      panel.querySelectorAll('.memo-input').forEach(function(input){memo[input.dataset.field]=input.value.trim();});
      eventMemo[key]=memo;saveEventMemo();saveFavToFirestore();
      flash(btn,'保存しました ✓','保存');
    });
  });
  container.querySelectorAll('.memo-toggle-btn').forEach(function(btn){
    btn.addEventListener('click',function(){
      openMemoKey=openMemoKey===btn.dataset.mkey?null:btn.dataset.mkey;
      redrawList();
    });
  });
}

// ============================================================
// RENDERING – RESULTS
// ============================================================
function renderResultsHTML(items){
  if(items===null)return '<p class="empty-msg">「更新」を押すと最新の出演情報を取得します</p>';
  // アーカイブフィルター: 'ar'タブではアーカイブのみ、それ以外ではアーカイブを除外
  var filtered=items.filter(function(e){
    var st=eventStatus[statusKey(e)];
    if(statusFilter==='ar')return st==='ar';
    if(statusFilter==='all')return st!=='ar';
    return st===statusFilter;
  });
  if(!filtered.length)return '<p class="empty-msg">該当するイベントがありません</p>';
  return filtered.map(function(e){
    var d=dateParts(e.date);
    var key=statusKey(e);
    var st=eventStatus[key]||null;
    var memo=eventMemo[key]||{};
    var hasMemo=memo.ticketStart||memo.ticketEnd||memo.announceDate||memo.price||memo.note;
    var isMemoOpen=openMemoKey===key;
    var link=e.source?'<a class="result-link" href="'+esc(e.source)+'" target="_blank" rel="noopener">詳細 ↗</a>':'';
    var memoSummary='';
    if(hasMemo&&!isMemoOpen){
      memoSummary='<div class="memo-summary">';
      if(memo.ticketStart||memo.ticketEnd)memoSummary+='<span>🎟 申込: '+(memo.ticketStart?fmtDate(memo.ticketStart):'?')+' 〜 '+(memo.ticketEnd?fmtDate(memo.ticketEnd):'?')+'</span>';
      if(memo.announceDate)memoSummary+='<span>📣 発表: '+fmtDate(memo.announceDate)+'</span>';
      if(memo.price)memoSummary+='<span>💴 '+esc(memo.price)+'</span>';
      if(memo.note)memoSummary+='<span>📝 '+esc(memo.note)+'</span>';
      memoSummary+='</div>';
    }
    return '<div class="result-item">'
      +'<div class="date-badge"><div class="yr">'+d.yr+'</div><div class="mon">'+d.mon+'</div><div class="day">'+d.day+'</div></div>'
      +'<div class="result-info">'
      +'<p class="artist">'+esc(e.artist||e._fav||'')+'</p>'
      +'<p class="title">'+esc(e.title||'')+(e._statusOnly?'<span class="status-only-tag"> (キャッシュ外)</span>':'')+'</p>'
      +memoSummary
      +(isMemoOpen?renderMemoPanelHTML(key,memo):'')
      +'</div>'
      +'<div class="result-right">'
      +'<div class="btn-row1">'
      +'<button class="sbtn ki'+(st==='ki'?' active':'')+'" data-key="'+esc(key)+'" data-s="ki">⭐気になる</button>'
      +'<button class="sbtn yo'+(st==='yo'?' active':'')+'" data-key="'+esc(key)+'" data-s="yo">🎧参加予定</button>'
      +'<button class="sbtn ka'+(st==='ka'?' active':'')+'" data-key="'+esc(key)+'" data-s="ka">🎵参加</button>'
      +'</div>'
      +'<div class="btn-row2">'
      +'<button class="memo-toggle-btn'+(isMemoOpen?' active':hasMemo?' has-memo':'')+'" data-mkey="'+esc(key)+'" title="チケット情報・メモ">🎫チケット</button>'
      +'<button class="sbtn ar'+(st==='ar'?' active':'')+'" data-key="'+esc(key)+'" data-s="ar">📘アーカイブ</button>'
      +'<a class="gcal-icon" href="'+gcalUrl(e)+'" target="_blank" rel="noopener" title="Googleカレンダーに追加">📅</a>'
      +link
      +'</div>'
      +'</div>'
      +'</div>';
  }).join('');
}
function redrawList(){
  var items=searchActive?searchResults.map(function(i){return Object.assign({},i,{_fav:i.artist||searchQuery});}):getCurrentList();
  var listEl=document.getElementById('view-list');
  if(listEl){listEl.innerHTML=renderResultsHTML(items);bindStatusBtns(listEl);}
}
function bindStatusBtns(container){
  container.querySelectorAll('.sbtn').forEach(function(btn){
    btn.addEventListener('click',function(){
      var key=btn.dataset.key;var s=btn.dataset.s;
      var willDelete=eventStatus[key]===s;
      if(willDelete){
        delete eventStatus[key];
        markStatusDeleted(key);
      }else{
        eventStatus[key]=s;
        unmarkStatusDeleted(key);
      }
      saveEventStatus();
      updateStatusInFirestore(key,willDelete?null:s);
      updateFavLists(); // OTHERSの表示更新
      redrawList();
      if(currentSubtab==='calendar')renderCalendar();
    });
  });
  bindMemoPanels(container);
}

// ============================================================
// STATUS FILTER BAR
// ============================================================
function updateStatusFilterBar(){
  var el=document.getElementById('status-filter-bar');if(!el)return;
  el.innerHTML='';
  [{id:'all',label:'すべて'},{id:'ki',label:'⭐ 気になる'},{id:'yo',label:'🎧 参加予定'},{id:'ka',label:'🎵 参加'},{id:'ar',label:'📘 アーカイブ'}].forEach(function(f){
    var btn=document.createElement('button');
    btn.className='sfbtn'+(statusFilter===f.id?' active':'');
    btn.textContent=f.label;
    btn.addEventListener('click',function(){statusFilter=f.id;updateStatusFilterBar();updateMainView();});
    el.appendChild(btn);
  });
}

// ============================================================
// RENDERING – CALENDAR
// ============================================================
function getTicketDays(){
  var days={};
  Object.keys(eventMemo).forEach(function(mkey){
    var parts=mkey.split('__');var artist=parts[1]||'';
    var memo=eventMemo[mkey]||{};
    if(memo.ticketStart||memo.ticketEnd){
      var startStr=memo.ticketStart||memo.ticketEnd;
      var endStr=memo.ticketEnd||memo.ticketStart;
      var cur=new Date(startStr+'T00:00:00');
      var endD=new Date(endStr+'T00:00:00');
      while(cur<=endD){
        if(cur.getFullYear()===calYear&&cur.getMonth()===calMonth){
          var d=cur.getDate();if(!days[d])days[d]=[];
          var isStart=cur.toISOString().slice(0,10)===memo.ticketStart;
          var isEnd=cur.toISOString().slice(0,10)===memo.ticketEnd;
          days[d].push({type:'ticket',artist:artist,isStart:isStart,isEnd:isEnd});
        }
        cur.setDate(cur.getDate()+1);
      }
    }
    if(memo.announceDate){
      var ad=new Date(memo.announceDate+'T00:00:00');
      if(ad.getFullYear()===calYear&&ad.getMonth()===calMonth){
        var dd=ad.getDate();if(!days[dd])days[dd]=[];
        days[dd].push({type:'announce',artist:artist});
      }
    }
  });
  return days;
}
function renderCalendar(){
  var el=document.getElementById('view-calendar');if(!el)return;
  var evByDay={};
  (getCurrentList()||[]).forEach(function(e){
    var key=statusKey(e);var st=eventStatus[key];if(!st||st==='ar')return;
    var p=(e.date||'').split('-');
    if(parseInt(p[0])===calYear&&parseInt(p[1])-1===calMonth){
      var day=parseInt(p[2]);if(!evByDay[day])evByDay[day]=[];
      evByDay[day].push({name:e.artist||e._fav||'',st:st});
    }
  });
  var ticketDays=calShowTicket?getTicketDays():{};
  var first=new Date(calYear,calMonth,1);
  var last=new Date(calYear,calMonth+1,0);
  var startDow=(first.getDay()+6)%7;
  var today=new Date();
  var html='<div class="cal-header">'
    +'<button id="cal-today">今日</button>'
    +'<button id="cal-prev">＜</button>'
    +'<span>'+calYear+'年'+(calMonth+1)+'月</span>'
    +'<button id="cal-next">＞</button>'
    +'</div>'
    +'<div class="cal-legend-row">'
    +'<div class="cal-legend">'
    +'<span class="cal-legend-item ev-ki">⭐ 気になる</span>'
    +'<span class="cal-legend-item ev-yo">🎧 参加予定</span>'
    +'<span class="cal-legend-item ev-ka">🎵 参加</span>'
    +(calShowTicket?'<span class="cal-legend-item ev-ticket">🎟 申込</span><span class="cal-legend-item ev-announce">📣 発表</span>':'')
    +'</div>'
    +'<button id="cal-ticket-toggle" class="cal-ticket-btn'+(calShowTicket?' active':'')+'">🎫 チケット</button>'
    +'</div>'
    +'<div class="cal-grid">';
  ['月','火','水','木','金','土','日'].forEach(function(d){html+='<div class="cal-dow">'+d+'</div>';});
  for(var i=0;i<startDow;i++){var pd=new Date(calYear,calMonth,1-startDow+i);html+='<div class="cal-cell other-month"><div class="cal-num">'+pd.getDate()+'</div></div>';}
  for(var d=1;d<=last.getDate();d++){
    var isToday=(today.getFullYear()===calYear&&today.getMonth()===calMonth&&today.getDate()===d);
    html+='<div class="cal-cell'+(isToday?' today':'')+'"><div class="cal-num">'+d+'</div>';
    (evByDay[d]||[]).forEach(function(ev){html+='<span class="cal-badge '+STATUS_CLS[ev.st]+'">'+STATUS_EMOJI[ev.st]+' '+esc(ev.name)+'</span>';});
    (ticketDays[d]||[]).forEach(function(t){
      if(t.type==='ticket')html+='<span class="cal-badge ev-ticket">🎟 '+esc(t.artist)+(t.isStart?' 開始':t.isEnd?' 終了':'')+'</span>';
      if(t.type==='announce')html+='<span class="cal-badge ev-announce">📣 '+esc(t.artist)+' 発表</span>';
    });
    html+='</div>';
  }
  var remain=(7-(startDow+last.getDate())%7)%7;
  for(var r=1;r<=remain;r++){html+='<div class="cal-cell other-month"><div class="cal-num">'+r+'</div></div>';}
  html+='</div><button class="export-ics-btn" id="export-ics-btn">📥 チェック済みを .ics でエクスポート</button>';
  el.innerHTML=html;
  document.getElementById('cal-prev').addEventListener('click',function(){calMonth--;if(calMonth<0){calMonth=11;calYear--;}renderCalendar();});
  document.getElementById('cal-next').addEventListener('click',function(){calMonth++;if(calMonth>11){calMonth=0;calYear++;}renderCalendar();});
  document.getElementById('cal-today').addEventListener('click',function(){calYear=new Date().getFullYear();calMonth=new Date().getMonth();renderCalendar();});
  document.getElementById('export-ics-btn').addEventListener('click',exportIcs);
  document.getElementById('cal-ticket-toggle').addEventListener('click',function(){calShowTicket=!calShowTicket;renderCalendar();});
}

// ============================================================
// MAIN VIEW
// ============================================================
function updateMainView(){
  redrawList();
  updateStatusFilterBar();
  if(searchActive){
    document.getElementById('filter-label').textContent='検索結果: '+searchQuery;
    document.getElementById('refresh-btn').textContent='✕ 一覧に戻る';
  }else{
    document.getElementById('filter-label').textContent='表示中: '+selected;
    document.getElementById('refresh-btn').textContent='更新';
  }
  if(currentSubtab==='calendar')renderCalendar();
}
function showStatus(id,msg,isErr){var el=document.getElementById(id);if(!el)return;el.textContent=msg;el.classList.remove('hidden');el.classList.toggle('error',!!isErr);}
function hideStatus(id){var el=document.getElementById(id);if(el)el.classList.add('hidden');}

// ============================================================
// SETTINGS
// ============================================================
function buildSettingsHTML(sfx){
  var modelOptions=MODELS.map(function(m){return '<option value="'+m+'"'+(m===MODEL?' selected':'')+'>'+m+'</option>';}).join('');
  var ticketChecks=TICKET_SITE_LIST.map(function(s){
    var checked=selectedTicketSites.indexOf(s.id)!==-1?'checked':'';
    return '<label class="checkbox-label"><input type="checkbox" class="ticket-cb" data-site="'+s.id+'" '+checked+'> '+s.name+'</label>';
  }).join('');
  var pastOptions=PAST_FILTER_OPTIONS.map(function(o){
    return '<option value="'+o.id+'"'+(pastFilter===o.id?' selected':'')+'>'+o.label+'</option>';
  }).join('');
  return '<p class="settings-title">Gemini APIキー</p>'
    +'<input type="password" id="apikey-'+sfx+'" placeholder="AIza...">'
    +'<button class="full-btn" id="apikey-save-'+sfx+'">保存</button>'
    +'<p class="settings-title">使用モデル</p>'
    +'<select id="model-select-'+sfx+'">'+modelOptions+'</select>'
    +'<button class="full-btn" id="model-save-'+sfx+'">モデルを変更</button>'
    +'<hr class="settings-divider">'
    +'<p class="settings-title">優先チケットサイト</p>'
    +ticketChecks
    +'<button class="full-btn" id="ticket-save-'+sfx+'">保存</button>'
    +'<p class="settings-title">表示フィルター</p>'
    +'<label class="memo-label">過去のライブ表示範囲</label>'
    +'<select id="past-select-'+sfx+'">'+pastOptions+'</select>'
    +'<button class="full-btn" id="past-save-'+sfx+'">保存</button>'
    +'<label class="checkbox-label" style="margin-top:6px"><input type="checkbox" id="domestic-'+sfx+'"'+(domesticOnly?' checked':'')+'>国内公演のみ表示</label>'
    +'<button class="full-btn" id="domestic-save-'+sfx+'">保存</button>'
    +'<hr class="settings-divider">'
    +'<p class="settings-title">デバイス間同期 (Firebase)</p>'
    +'<p class="help-text">Firebase ConsoleのWebアプリ設定から<br>firebaseConfig の {} 内の内容を貼り付けてください</p>'
    +'<textarea id="fb-config-'+sfx+'" placeholder=\'{"apiKey":"...","authDomain":"...","projectId":"..."}\'></textarea>'
    +'<button class="full-btn" id="fb-config-save-'+sfx+'">Firebaseを設定する</button>'
    +'<div id="login-area-'+sfx+'"></div>';
}
function updateLoginAreas(){
  ['pc','m'].forEach(function(sfx){
    var area=document.getElementById('login-area-'+sfx);if(!area)return;
    if(!fbReady){area.innerHTML='';return;}
    if(currentUser){
      area.innerHTML='<p class="login-status"><span class="login-dot"></span>'+esc(currentUser.displayName||currentUser.email)+'</p>'
        +'<button class="full-btn lb-'+sfx+'">ログアウト</button>';
      area.querySelector('.lb-'+sfx).addEventListener('click',signOutUser);
    }else{
      area.innerHTML='<button class="full-btn li-'+sfx+'">Googleでログイン</button>';
      area.querySelector('.li-'+sfx).addEventListener('click',signInUser);
    }
  });
}
function flash(btn,msg,orig){var o=orig||btn.textContent;btn.textContent=msg;setTimeout(function(){btn.textContent=o;},1500);}
function setupSettings(sfx){
  var el=document.getElementById('settings-content-'+sfx);if(!el)return;
  el.innerHTML=buildSettingsHTML(sfx);
  document.getElementById('apikey-'+sfx).value=getApiKey();
  document.getElementById('apikey-save-'+sfx).addEventListener('click',function(){setApiKey(document.getElementById('apikey-'+sfx).value.trim());flash(document.getElementById('apikey-save-'+sfx),'保存しました ✓','保存');});
  document.getElementById('model-save-'+sfx).addEventListener('click',function(){MODEL=document.getElementById('model-select-'+sfx).value;localStorage.setItem(ST.MODEL,MODEL);flash(document.getElementById('model-save-'+sfx),'変更しました ✓','モデルを変更');});
  document.getElementById('ticket-save-'+sfx).addEventListener('click',function(){
    selectedTicketSites=[];
    el.querySelectorAll('.ticket-cb:checked').forEach(function(cb){selectedTicketSites.push(cb.dataset.site);});
    saveTicketSites();flash(document.getElementById('ticket-save-'+sfx),'保存しました ✓','保存');
  });
  document.getElementById('past-save-'+sfx).addEventListener('click',function(){
    pastFilter=document.getElementById('past-select-'+sfx).value;
    localStorage.setItem(ST.PAST_FILTER,pastFilter);
    flash(document.getElementById('past-save-'+sfx),'保存しました ✓','保存');
    updateMainView();
  });
  document.getElementById('domestic-save-'+sfx).addEventListener('click',function(){
    domesticOnly=document.getElementById('domestic-'+sfx).checked;
    localStorage.setItem(ST.DOMESTIC,domesticOnly?'true':'false');
    flash(document.getElementById('domestic-save-'+sfx),'保存しました ✓','保存');
  });
  var savedFb=getFbConfig();
  if(savedFb)document.getElementById('fb-config-'+sfx).value=JSON.stringify(savedFb,null,2);
  document.getElementById('fb-config-save-'+sfx).addEventListener('click',function(){
    try{
      var raw=document.getElementById('fb-config-'+sfx).value.trim();
      var normalized=raw.replace(/([{,]\s*)([a-zA-Z_][a-zA-Z0-9_]*)\s*:/g,'$1"$2":');
      var cfg=JSON.parse(normalized);
      setFbConfig(cfg);initFirebase(cfg);updateLoginAreas();
      flash(document.getElementById('fb-config-save-'+sfx),'設定しました ✓','Firebaseを設定する');
    }catch(e){alert('形式が正しくありません: '+e.message);}
  });
  updateLoginAreas();
}

// ============================================================
// SEARCH & REFRESH
// ============================================================
async function handleRefresh(){
  if(searchActive){searchActive=false;updateFavLists();updateMainView();return;}
  var btn=document.getElementById('refresh-btn');
  btn.disabled=true;showStatus('status-msg','取得中... しばらくお待ちください',false);
  try{
    var targets=selected==='ALL'?favorites:selected==='OTHERS'?[]:([selected]);
    for(var i=0;i<targets.length;i++){
      var name=targets[i];
      cache[name]={items:deduplicateItems(await fetchEvents(name,name)),at:new Date().toISOString()};
    }
    saveCache();updateMainView();hideStatus('status-msg');
  }catch(e){showStatus('status-msg',e.message,true);}
  finally{btn.disabled=false;}
}
async function handleSearch(inputId,statusId,resultId){
  var q=document.getElementById(inputId).value.trim();if(!q)return;
  showStatus(statusId,'検索中...',false);
  try{
    var r=deduplicateItems(await fetchEvents(q,null));
    if(resultId){
      var el=document.getElementById(resultId);
      var items=r.map(function(i){return Object.assign({},i,{_fav:i.artist||q});});
      el.innerHTML=renderResultsHTML(items);bindStatusBtns(el);
    }else{
      searchResults=r;searchQuery=q;searchActive=true;openMemoKey=null;updateMainView();
    }
    hideStatus(statusId);
  }catch(e){showStatus(statusId,e.message,true);}
}

// ============================================================
// MOBILE NAV
// ============================================================
function switchMobileView(name){
  mobileView=name;
  document.querySelectorAll('.nav-btn').forEach(function(b){b.classList.toggle('active',b.dataset.mview===name);});
  document.getElementById('main').classList.toggle('hidden',name!=='home');
  document.querySelectorAll('.mobile-view').forEach(function(s){s.classList.toggle('active',s.id==='mobile-'+name);});
  if(name==='home')updateMainView();
}

// ============================================================
// INIT
// ============================================================
function init(){
  migrateKeys();
  var savedFb=getFbConfig();if(savedFb)initFirebase(savedFb);
  setupSettings('pc');setupSettings('m');
  updateFavLists();updateStatusFilterBar();updateMainView();

  function bindAdd(inputId,btnId){
    var input=document.getElementById(inputId),btn=document.getElementById(btnId);
    if(!input||!btn)return;
    btn.addEventListener('click',function(){if(addFavorite(input.value)){updateFavLists();updateMainView();}input.value='';});
    input.addEventListener('keydown',function(e){if(e.key==='Enter')btn.click();});
  }
  bindAdd('add-input','add-btn');
  bindAdd('add-input-m','add-btn-m');

  document.getElementById('refresh-btn').addEventListener('click',handleRefresh);
  document.getElementById('search-btn').addEventListener('click',function(){handleSearch('search-input','status-msg',null);});
  document.getElementById('search-input').addEventListener('keydown',function(e){if(e.key==='Enter')document.getElementById('search-btn').click();});
  document.getElementById('search-btn-m').addEventListener('click',function(){handleSearch('search-input-m','status-msg-m','search-results-m');});
  document.getElementById('search-input-m').addEventListener('keydown',function(e){if(e.key==='Enter')document.getElementById('search-btn-m').click();});
  document.getElementById('settings-toggle').addEventListener('click',function(){document.getElementById('settings-panel').classList.toggle('hidden');});
  document.querySelectorAll('.subtab').forEach(function(btn){
    btn.addEventListener('click',function(){
      document.querySelectorAll('.subtab').forEach(function(b){b.classList.remove('active');});
      btn.classList.add('active');currentSubtab=btn.dataset.subtab;
      document.getElementById('view-list').classList.toggle('hidden',currentSubtab!=='list');
      document.getElementById('view-calendar').classList.toggle('hidden',currentSubtab!=='calendar');
      if(currentSubtab==='calendar')renderCalendar();
    });
  });
  document.querySelectorAll('.nav-btn').forEach(function(btn){
    btn.addEventListener('click',function(){switchMobileView(btn.dataset.mview);});
  });
}

init();
})();
