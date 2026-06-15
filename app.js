(function(){
'use strict';

// ============================================================
// STATE
// ============================================================
var ST={FAV:'li_fav',KEY:'li_apikey',CACHE:'li_cache',SEL:'li_sel',FB:'li_fb',MODEL:'li_model'};
var MODELS=['gemini-3.5-flash','gemini-3-flash-preview','gemini-3.1-flash-lite','gemini-2.5-pro','gemini-2.5-flash','gemini-2.5-flash-lite'];
var MODEL=localStorage.getItem('li_model')||'gemini-2.5-flash';
var favorites=loadJSON(ST.FAV,['アーティストA','アーティストB']);
var selected=localStorage.getItem(ST.SEL)||'ALL';
var cache=loadJSON(ST.CACHE,{});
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

// ============================================================
// STORAGE
// ============================================================
function loadJSON(k,fb){try{var v=localStorage.getItem(k);return v?JSON.parse(v):fb;}catch(e){return fb;}}
function saveFav(){localStorage.setItem(ST.FAV,JSON.stringify(favorites));}
function saveCache(){localStorage.setItem(ST.CACHE,JSON.stringify(cache));}
function saveSelected(){localStorage.setItem(ST.SEL,selected);}
function getApiKey(){return localStorage.getItem(ST.KEY)||'';}
function setApiKey(v){localStorage.setItem(ST.KEY,v);}
function getFbConfig(){return loadJSON(ST.FB,null);}
function setFbConfig(v){localStorage.setItem(ST.FB,JSON.stringify(v));}

// ============================================================
// FIREBASE
// ============================================================
function initFirebase(config){
  if(fbReady)return true;
  try{
    if(!firebase.apps.length){firebase.initializeApp(config);}
    firebase.auth().onAuthStateChanged(function(user){
      currentUser=user;
      updateLoginAreas();
      var hu=document.getElementById('header-user');
      hu.textContent=user?(user.displayName||user.email):'';
      if(user){loadFavFromFirestore();}
    });
    fbReady=true;
    return true;
  }catch(e){console.error('Firebase init error:',e);return false;}
}

function signInUser(){
  if(!fbReady)return;
  var provider=new firebase.auth.GoogleAuthProvider();
  firebase.auth().signInWithPopup(provider).catch(function(e){alert('ログインに失敗しました: '+e.message);});
}
function signOutUser(){
  if(!fbReady)return;
  firebase.auth().signOut();
}

function saveFavToFirestore(){
  if(!fbReady||!currentUser)return;
  firebase.firestore().collection('users').doc(currentUser.uid).set({favorites:favorites},{merge:true}).catch(console.error);
}
function loadFavFromFirestore(){
  if(!fbReady||!currentUser)return;
  firebase.firestore().collection('users').doc(currentUser.uid).get().then(function(doc){
    if(doc.exists&&doc.data().favorites){
      favorites=doc.data().favorites;
      saveFav();
      updateFavLists();
      updateMainView();
    }
  }).catch(console.error);
}

// ============================================================
// GEMINI API
// ============================================================
function buildPrompt(query){
  return 'あなたは音楽ライブ・フェスティバルの出演情報の専門家です。'
    +'「'+query+'」について、Google検索を使って調べ、今後予定されている確定済みのライブ・フェスティバル出演情報を日付順に最大8件、'
    +'次のJSON配列のみで返してください。前置きや説明文、マークダウン記号は一切不要です。\n'
    +'[{"date":"YYYY-MM-DD","artist":"出演者名","title":"イベント名・会場名","source":"参考URL(なければ空文字)"}]\n'
    +'該当情報がない場合は []  だけを返してください。';
}
async function fetchEvents(query){
  var key=getApiKey();
  if(!key)throw new Error('Gemini APIキーが未設定です。設定から入力してください。');
  var res=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+MODEL+':generateContent',{
    method:'POST',
    headers:{'Content-Type':'application/json','x-goog-api-key':key},
    body:JSON.stringify({
      contents:[{parts:[{text:buildPrompt(query)}]}],
      tools:[{google_search:{}}]
    })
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
  favorites.push(name);
  saveFav();saveFavToFirestore();
  return true;
}
function removeFavorite(name){
  favorites=favorites.filter(function(f){return f!==name;});
  delete cache[name];
  if(selected===name){selected='ALL';saveSelected();}
  saveFav();saveCache();saveFavToFirestore();
}
function selectFav(key){
  if(key==='ALL'||selected===key){selected='ALL';}else{selected=key;}
  saveSelected();
}

// ============================================================
// RENDERING – HELPERS
// ============================================================
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function dateParts(str){
  var p=(str||'').split('-');
  if(p.length<3)return{yr:'?',mon:'?',day:'?'};
  return{yr:p[0],mon:parseInt(p[1],10)+'月',day:String(parseInt(p[2],10))};
}
function combinedAll(){
  var all=[];
  favorites.forEach(function(name){var e=cache[name];if(e&&e.items)e.items.forEach(function(item){var c=Object.assign({},item,{_fav:name});all.push(c);});});
  return all.sort(function(a,b){return(a.date||'').localeCompare(b.date||'');});
}
function getCurrentList(){
  if(selected==='ALL'){return favorites.some(function(n){return!!cache[n];})?combinedAll():null;}
  var e=cache[selected];
  return e&&e.items?e.items.map(function(item){return Object.assign({},item,{_fav:selected});}):null;
}

// ============================================================
// RENDERING – FAV LIST
// ============================================================
function renderFavListHTML(){
  var html='<div class="fav-wrap">'
    +'<button class="fav-item all-item'+(selected==='ALL'?' active':'')+'" data-fav="ALL">ALL</button>'
    +'</div>';
  favorites.forEach(function(name,i){
    html+='<div class="fav-wrap" draggable="true" data-index="'+i+'">'
      +'<button class="fav-item'+(selected===name?' active':'')+'" data-fav="'+esc(name)+'">'
      +'<span>'+esc(name)+'</span>'
      +'<span class="remove" data-remove="'+esc(name)+'">×</span>'
      +'</button>'
      +'</div>';
  });
  return html;
}
function updateFavLists(){
  ['fav-list','fav-list-m'].forEach(function(id){
    var el=document.getElementById(id);
    if(!el)return;
    el.innerHTML=renderFavListHTML();
    bindFavClicks(el);
    bindDragDrop(el);
  });
}

function bindFavClicks(container){
  container.querySelectorAll('.fav-item').forEach(function(btn){
    btn.addEventListener('click',function(e){
      if(e.target.classList.contains('remove'))return;
      selectFav(btn.dataset.fav);
      searchActive=false;
      updateFavLists();updateMainView();
      if(mobileView!=='home')switchMobileView('home');
    });
  });
  container.querySelectorAll('.remove').forEach(function(btn){
    btn.addEventListener('click',function(e){
      e.stopPropagation();
      removeFavorite(btn.dataset.remove);
      updateFavLists();updateMainView();
    });
  });
}

// ============================================================
// DRAG & DROP
// ============================================================
function bindDragDrop(container){
  var wraps=container.querySelectorAll('.fav-wrap[draggable]');
  wraps.forEach(function(wrap){
    wrap.addEventListener('dragstart',function(){
      dragIndex=parseInt(wrap.dataset.index);
      setTimeout(function(){wrap.classList.add('dragging');},0);
    });
    wrap.addEventListener('dragend',function(){
      wrap.classList.remove('dragging');
      container.querySelectorAll('.fav-wrap').forEach(function(w){w.classList.remove('drag-over-top','drag-over-bottom');});
    });
    wrap.addEventListener('dragover',function(e){
      e.preventDefault();
      container.querySelectorAll('.fav-wrap').forEach(function(w){w.classList.remove('drag-over-top','drag-over-bottom');});
      var rect=wrap.getBoundingClientRect();
      var mid=rect.top+rect.height/2;
      wrap.classList.add(e.clientY<mid?'drag-over-top':'drag-over-bottom');
    });
    wrap.addEventListener('drop',function(e){
      e.preventDefault();
      var targetIndex=parseInt(wrap.dataset.index);
      if(dragIndex===-1||dragIndex===targetIndex)return;
      var rect=wrap.getBoundingClientRect();
      var insertAfter=e.clientY>=(rect.top+rect.height/2);
      var item=favorites.splice(dragIndex,1)[0];
      var newIdx=targetIndex>(dragIndex)?targetIndex-(insertAfter?0:1):targetIndex+(insertAfter?1:0);
      newIdx=Math.max(0,Math.min(newIdx,favorites.length));
      favorites.splice(newIdx,0,item);
      dragIndex=-1;
      saveFav();saveFavToFirestore();
      updateFavLists();updateMainView();
    });
  });
}

// ============================================================
// RENDERING – RESULTS
// ============================================================
function renderResultsHTML(items){
  if(items===null)return '<p class="empty-msg">「更新」を押すと最新の出演情報を取得します</p>';
  if(!items.length)return '<p class="empty-msg">予定が見つかりませんでした</p>';
  return items.map(function(e){
    var d=dateParts(e.date);
    var link=e.source?'<a class="result-link" href="'+esc(e.source)+'" target="_blank" rel="noopener">詳細 ↗</a>':'';
    return '<div class="result-item">'
      +'<div class="date-badge"><div class="yr">'+d.yr+'</div><div class="mon">'+d.mon+'</div><div class="day">'+d.day+'</div></div>'
      +'<div class="result-info"><p class="artist">'+esc(e.artist||e._fav||'')+'</p><p class="title">'+esc(e.title||'')+'</p></div>'
      +link+'</div>';
  }).join('');
}

// ============================================================
// RENDERING – CALENDAR
// ============================================================
function renderCalendar(){
  var el=document.getElementById('view-calendar');if(!el)return;
  var items=getCurrentList()||[];
  var evByDay={};
  items.forEach(function(e){
    if(!e.date)return;
    var p=e.date.split('-');
    if(parseInt(p[0])===calYear&&parseInt(p[1])-1===calMonth){
      var day=parseInt(p[2]);
      if(!evByDay[day])evByDay[day]={};
      evByDay[day][e.artist||e._fav]=true;
    }
  });
  var first=new Date(calYear,calMonth,1);
  var last=new Date(calYear,calMonth+1,0);
  var startDow=(first.getDay()+6)%7;
  var today=new Date();
  var days=['月','火','水','木','金','土','日'];
  var html='<div class="cal-header">'
    +'<button id="cal-today">今日</button>'
    +'<button id="cal-prev">＜</button>'
    +'<span>'+calYear+'年'+(calMonth+1)+'月</span>'
    +'<button id="cal-next">＞</button>'
    +'</div>'
    +'<div class="cal-grid">';
  days.forEach(function(d){html+='<div class="cal-dow">'+d+'</div>';});
  for(var i=0;i<startDow;i++){
    var pd=new Date(calYear,calMonth,1-startDow+i);
    html+='<div class="cal-cell other-month"><div class="cal-num">'+pd.getDate()+'</div></div>';
  }
  for(var d=1;d<=last.getDate();d++){
    var isToday=(today.getFullYear()===calYear&&today.getMonth()===calMonth&&today.getDate()===d);
    html+='<div class="cal-cell'+(isToday?' today':'')+'"><div class="cal-num">'+d+'</div>';
    if(evByDay[d]){Object.keys(evByDay[d]).forEach(function(name){html+='<span class="cal-badge">'+esc(name)+'</span>';});}
    html+='</div>';
  }
  var remain=(7-(startDow+last.getDate())%7)%7;
  for(var r=1;r<=remain;r++){html+='<div class="cal-cell other-month"><div class="cal-num">'+r+'</div></div>';}
  html+='</div>';
  el.innerHTML=html;
  document.getElementById('cal-prev').addEventListener('click',function(){calMonth--;if(calMonth<0){calMonth=11;calYear--;}renderCalendar();});
  document.getElementById('cal-next').addEventListener('click',function(){calMonth++;if(calMonth>11){calMonth=0;calYear++;}renderCalendar();});
  document.getElementById('cal-today').addEventListener('click',function(){calYear=new Date().getFullYear();calMonth=new Date().getMonth();renderCalendar();});
}

// ============================================================
// MAIN VIEW
// ============================================================
function updateMainView(){
  if(searchActive){
    document.getElementById('filter-label').textContent='検索結果: '+searchQuery;
    document.getElementById('view-list').innerHTML=renderResultsHTML(searchResults);
    document.getElementById('refresh-btn').textContent='✕ 一覧に戻る';
  }else{
    document.getElementById('filter-label').textContent='表示中: '+selected;
    document.getElementById('view-list').innerHTML=renderResultsHTML(getCurrentList());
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
  return '<p class="settings-title">Gemini APIキー</p>'
    +'<input type="password" id="apikey-'+sfx+'" placeholder="AIza...">'
    +'<button class="full-btn" id="apikey-save-'+sfx+'">保存</button>'
    +'<p class="settings-title">使用モデル</p>'
    +'<select id="model-select-'+sfx+'">'+modelOptions+'</select>'
    +'<button class="full-btn" id="model-save-'+sfx+'">モデルを変更</button>'
    +'<hr class="settings-divider">'
    +'<p class="settings-title">デバイス間同期 (Firebase)</p>'
    +'<p class="help-text">Firebase ConsoleのWebアプリ設定から<br>firebaseConfig の {} 内の内容をそのまま貼り付けてください</p>'
    +'<textarea id="fb-config-'+sfx+'" placeholder=\'{"apiKey":"...","authDomain":"...","projectId":"..."}\'></textarea>'
    +'<button class="full-btn" id="fb-config-save-'+sfx+'">Firebaseを設定する</button>'
    +'<div id="login-area-'+sfx+'"></div>';
}

function updateLoginAreas(){
  ['pc','m'].forEach(function(sfx){
    var area=document.getElementById('login-area-'+sfx);
    if(!area)return;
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

function setupSettings(sfx){
  var el=document.getElementById('settings-content-'+sfx);
  if(!el)return;
  el.innerHTML=buildSettingsHTML(sfx);
  document.getElementById('apikey-'+sfx).value=getApiKey();
  document.getElementById('apikey-save-'+sfx).addEventListener('click',function(){
    setApiKey(document.getElementById('apikey-'+sfx).value.trim());
    var b=document.getElementById('apikey-save-'+sfx);
    b.textContent='保存しました ✓';setTimeout(function(){b.textContent='保存';},1500);
  });
  var savedFb=getFbConfig();
  if(savedFb)document.getElementById('fb-config-'+sfx).value=JSON.stringify(savedFb,null,2);
  document.getElementById('fb-config-save-'+sfx).addEventListener('click',function(){
    try{
      var raw=document.getElementById('fb-config-'+sfx).value.trim();
      // JSオブジェクト形式(キーにクォートなし)もJSON形式もどちらも受け付ける
      var normalized=raw.replace(/([{,]\s*)([a-zA-Z_][a-zA-Z0-9_]*)\s*:/g,'$1"$2":');
      var cfg=JSON.parse(normalized);
      setFbConfig(cfg);
      initFirebase(cfg);
      updateLoginAreas();
      var b=document.getElementById('fb-config-save-'+sfx);
      b.textContent='設定しました ✓';setTimeout(function(){b.textContent='Firebaseを設定する';},1500);
    }catch(e){alert('JSON形式が正しくありません: '+e.message);}
  });
  document.getElementById('model-save-'+sfx).addEventListener('click',function(){
    MODEL=document.getElementById('model-select-'+sfx).value;
    localStorage.setItem(ST.MODEL,MODEL);
    var b=document.getElementById('model-save-'+sfx);
    b.textContent='変更しました ✓';setTimeout(function(){b.textContent='モデルを変更';},1500);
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
    var targets=selected==='ALL'?favorites:[selected];
    for(var i=0;i<targets.length;i++){
      var name=targets[i];
      var items=await fetchEvents(name);
      cache[name]={items:items,at:new Date().toISOString()};
    }
    saveCache();updateMainView();hideStatus('status-msg');
  }catch(e){showStatus('status-msg',e.message,true);}
  finally{btn.disabled=false;}
}
async function handleSearch(inputId,statusId,resultId){
  var q=document.getElementById(inputId).value.trim();if(!q)return;
  showStatus(statusId,'検索中...',false);
  try{
    var r=await fetchEvents(q);
    if(resultId){
      document.getElementById(resultId).innerHTML=renderResultsHTML(r);
    }else{
      searchResults=r;searchQuery=q;searchActive=true;updateMainView();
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
  var savedFb=getFbConfig();
  if(savedFb)initFirebase(savedFb);

  setupSettings('pc');
  setupSettings('m');
  updateFavLists();
  updateMainView();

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

  document.getElementById('settings-toggle').addEventListener('click',function(){
    document.getElementById('settings-panel').classList.toggle('hidden');
  });

  document.querySelectorAll('.subtab').forEach(function(btn){
    btn.addEventListener('click',function(){
      document.querySelectorAll('.subtab').forEach(function(b){b.classList.remove('active');});
      btn.classList.add('active');
      currentSubtab=btn.dataset.subtab;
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
