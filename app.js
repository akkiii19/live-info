(function(){
'use strict';

var STORAGE = {
  FAVORITES: 'liveinfo_favorites',
  APIKEY: 'liveinfo_apikey',
  SELECTED: 'liveinfo_selected',
  CACHE: 'liveinfo_cache'
};

// Gemini APIのモデル名。利用できない・エラーになる場合はここを変更してください。
// 例: 'gemini-2.5-flash' や 'gemini-3-flash' など、Google AI Studioで使えるモデル名に合わせてください。
var MODEL = 'gemini-2.5-flash';

var favorites = loadJSON(STORAGE.FAVORITES, ['アーティストA','アーティストB']);
var selected = localStorage.getItem(STORAGE.SELECTED) || 'ALL';
var cache = loadJSON(STORAGE.CACHE, {});
var mobileView = 'home';
var searchActive = false;
var searchQuery = '';
var searchResults = [];

function loadJSON(key, fallback){
  try{
    var v = localStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  }catch(e){ return fallback; }
}
function saveFavorites(){ localStorage.setItem(STORAGE.FAVORITES, JSON.stringify(favorites)); }
function saveSelected(){ localStorage.setItem(STORAGE.SELECTED, selected); }
function saveCache(){ localStorage.setItem(STORAGE.CACHE, JSON.stringify(cache)); }
function getApiKey(){ return localStorage.getItem(STORAGE.APIKEY) || ''; }
function setApiKey(v){ localStorage.setItem(STORAGE.APIKEY, v); }

// ---- Gemini API ----
function buildPrompt(query){
  return 'あなたは音楽ライブ・フェスティバルの出演情報に詳しい専門家です。'
    + '「' + query + '」について、Google検索を使って調べ、今後予定されている確定済みのライブ・フェスティバル出演情報を、日付が近い順に最大8件、次のJSON形式の配列のみで出力してください。\n'
    + '前置き、説明文、マークダウンのコードブロック記号(```)などは一切含めず、JSON配列のみを返してください。\n\n'
    + '[{"date":"YYYY-MM-DD","artist":"出演アーティスト名","title":"イベント名・会場名","source":"参考にしたページのURL(わかる場合のみ。なければ空文字)"}]\n\n'
    + '該当する情報が見つからない場合は、空の配列 [] のみを返してください。';
}

async function fetchEvents(query){
  var apiKey = getApiKey();
  if(!apiKey){
    throw new Error('Gemini APIキーが設定されていません。設定からキーを入力してください。');
  }
  var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + MODEL + ':generateContent';
  var res = await fetch(url, {
    method:'POST',
    headers:{ 'Content-Type':'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      contents:[{ parts:[{ text: buildPrompt(query) }] }],
      tools:[{ google_search:{} }]
    })
  });
  if(!res.ok){
    var errText = await res.text();
    throw new Error('Gemini APIエラー (' + res.status + '): ' + errText.slice(0,200));
  }
  var data = await res.json();
  var text = '';
  if(data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts){
    data.candidates[0].content.parts.forEach(function(p){ if(p.text){ text += p.text; } });
  }
  var cleaned = text.replace(/```json/g,'').replace(/```/g,'').trim();
  var items;
  try{ items = JSON.parse(cleaned); }catch(e){ items = []; }
  if(!Array.isArray(items)){ items = []; }
  return items;
}

// ---- helpers ----
function escapeHtml(s){
  return String(s==null?'':s).replace(/[&<>"']/g, function(c){
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
  });
}
function dateToBadge(dateStr){
  var parts = (dateStr||'').split('-');
  if(parts.length<3){ return {month:'?',day:'?'}; }
  return { month: parseInt(parts[1],10) + '月', day: String(parseInt(parts[2],10)) };
}
function combinedAll(){
  var all = [];
  favorites.forEach(function(name){
    var entry = cache[name];
    if(entry && entry.items){
      entry.items.forEach(function(item){
        var copy = {}; for(var k in item){ copy[k]=item[k]; }
        copy._favorite = name;
        all.push(copy);
      });
    }
  });
  all.sort(function(a,b){ return (a.date||'').localeCompare(b.date||''); });
  return all;
}
function getCurrentList(){
  if(selected === 'ALL'){
    var anyCached = favorites.some(function(name){ return !!cache[name]; });
    if(!anyCached){ return null; }
    return combinedAll();
  }
  var entry = cache[selected];
  if(!entry || !entry.items){ return null; }
  return entry.items.map(function(item){
    var copy = {}; for(var k in item){ copy[k]=item[k]; } copy._favorite = selected; return copy;
  });
}

// ---- rendering ----
function renderResultsHTML(items){
  if(items === null){
    return '<p class="empty-msg">「更新」を押すと最新の出演情報を取得します</p>';
  }
  if(items.length === 0){
    return '<p class="empty-msg">予定が見つかりませんでした</p>';
  }
  return items.map(function(e){
    var badge = dateToBadge(e.date);
    var link = e.source ? '<a class="result-link" href="' + escapeHtml(e.source) + '" target="_blank" rel="noopener">詳細</a>' : '';
    return '<div class="result-item">'
      + '<div class="date-badge"><div class="month">' + badge.month + '</div><div class="day">' + badge.day + '</div></div>'
      + '<div class="result-info"><p class="artist">' + escapeHtml(e.artist || e._favorite || '') + '</p>'
      + '<p class="title">' + escapeHtml(e.title || '') + '</p></div>'
      + link
      + '</div>';
  }).join('');
}
function renderFavListHTML(){
  var html = '<button class="fav-item' + (selected==='ALL'?' active':'') + '" data-fav="ALL"><span>ALL</span></button>';
  favorites.forEach(function(name){
    html += '<button class="fav-item' + (selected===name?' active':'') + '" data-fav="' + escapeHtml(name) + '">'
      + '<span>' + escapeHtml(name) + '</span>'
      + '<span class="remove" data-remove="' + escapeHtml(name) + '" role="button" aria-label="' + escapeHtml(name) + 'を削除">×</span>'
      + '</button>';
  });
  return html;
}
function updateFavLists(){
  document.getElementById('fav-list').innerHTML = renderFavListHTML();
  document.getElementById('fav-list-m').innerHTML = renderFavListHTML();
  bindFavClicks(document.getElementById('fav-list'));
  bindFavClicks(document.getElementById('fav-list-m'));
}
function updateMainView(){
  if(searchActive){
    document.getElementById('filter-label').textContent = '検索結果: ' + searchQuery;
    document.getElementById('view-list').innerHTML = renderResultsHTML(searchResults);
    document.getElementById('refresh-btn').textContent = '✕ お気に入りに戻る';
  } else {
    document.getElementById('filter-label').textContent = '表示中: ' + selected;
    document.getElementById('view-list').innerHTML = renderResultsHTML(getCurrentList());
    document.getElementById('refresh-btn').textContent = '更新';
  }
}

// ---- status messages ----
function showStatus(elId, msg, isError){
  var el = document.getElementById(elId);
  el.textContent = msg;
  el.classList.remove('hidden');
  el.classList.toggle('error', !!isError);
}
function hideStatus(elId){
  document.getElementById(elId).classList.add('hidden');
}

// ---- favorites: select / remove / add ----
function bindFavClicks(container){
  container.querySelectorAll('.fav-item').forEach(function(btn){
    btn.addEventListener('click', function(e){
      if(e.target.classList.contains('remove')){ return; }
      var key = btn.dataset.fav;
      searchActive = false;
      if(key === 'ALL' || selected === key){ selected = 'ALL'; } else { selected = key; }
      saveSelected();
      updateFavLists();
      updateMainView();
      if(mobileView !== 'home'){ switchMobileView('home'); }
    });
  });
  container.querySelectorAll('.remove').forEach(function(btn){
    btn.addEventListener('click', function(e){
      e.stopPropagation();
      var name = btn.dataset.remove;
      favorites = favorites.filter(function(f){ return f !== name; });
      delete cache[name];
      if(selected === name){ selected = 'ALL'; saveSelected(); }
      saveFavorites(); saveCache();
      updateFavLists(); updateMainView();
    });
  });
}
function addFavorite(name){
  name = (name||'').trim();
  if(!name || favorites.indexOf(name) !== -1){ return; }
  favorites.push(name);
  saveFavorites();
  updateFavLists();
}

// ---- refresh ----
async function handleRefresh(){
  if(searchActive){
    searchActive = false;
    updateMainView();
    return;
  }
  var btn = document.getElementById('refresh-btn');
  btn.disabled = true;
  showStatus('status-msg', '取得中です。しばらくお待ちください...', false);
  try{
    if(selected === 'ALL'){
      for(var i=0;i<favorites.length;i++){
        var name = favorites[i];
        var items = await fetchEvents(name);
        cache[name] = { items: items, updatedAt: new Date().toISOString() };
      }
    } else {
      var items2 = await fetchEvents(selected);
      cache[selected] = { items: items2, updatedAt: new Date().toISOString() };
    }
    saveCache();
    updateMainView();
    hideStatus('status-msg');
  }catch(err){
    showStatus('status-msg', err.message, true);
  }finally{
    btn.disabled = false;
  }
}

// ---- search (PC) ----
async function handleSearch(){
  var input = document.getElementById('search-input');
  var query = input.value.trim();
  if(!query){ return; }
  showStatus('status-msg', '検索中です...', false);
  try{
    searchResults = await fetchEvents(query);
    searchQuery = query;
    searchActive = true;
    updateMainView();
    hideStatus('status-msg');
  }catch(err){
    showStatus('status-msg', err.message, true);
  }
}

// ---- search (mobile) ----
async function handleSearchMobile(){
  var input = document.getElementById('search-input-m');
  var query = input.value.trim();
  if(!query){ return; }
  showStatus('status-msg-m', '検索中です...', false);
  try{
    var results = await fetchEvents(query);
    document.getElementById('search-results-m').innerHTML = renderResultsHTML(results);
    hideStatus('status-msg-m');
  }catch(err){
    showStatus('status-msg-m', err.message, true);
  }
}

// ---- mobile nav ----
function switchMobileView(name){
  mobileView = name;
  document.querySelectorAll('.nav-btn').forEach(function(b){ b.classList.toggle('active', b.dataset.mview===name); });
  document.querySelector('.main').classList.toggle('mview-hidden', name!=='home');
  document.querySelectorAll('.mobile-view').forEach(function(sec){
    sec.classList.toggle('active', sec.id === 'mobile-'+name);
  });
  if(name==='home'){ updateMainView(); }
}

// ---- settings ----
function bindSettings(inputId, btnId){
  var input = document.getElementById(inputId);
  var btn = document.getElementById(btnId);
  input.value = getApiKey();
  btn.addEventListener('click', function(){
    setApiKey(input.value.trim());
    var original = btn.textContent;
    btn.textContent = '保存しました';
    setTimeout(function(){ btn.textContent = original; }, 1500);
  });
}

// ---- init ----
function init(){
  updateFavLists();
  updateMainView();

  document.getElementById('add-btn').addEventListener('click', function(){
    addFavorite(document.getElementById('add-input').value);
    document.getElementById('add-input').value='';
  });
  document.getElementById('add-input').addEventListener('keydown', function(e){
    if(e.key==='Enter'){ document.getElementById('add-btn').click(); }
  });
  document.getElementById('add-btn-m').addEventListener('click', function(){
    addFavorite(document.getElementById('add-input-m').value);
    document.getElementById('add-input-m').value='';
  });
  document.getElementById('add-input-m').addEventListener('keydown', function(e){
    if(e.key==='Enter'){ document.getElementById('add-btn-m').click(); }
  });

  document.getElementById('refresh-btn').addEventListener('click', handleRefresh);
  document.getElementById('search-btn').addEventListener('click', handleSearch);
  document.getElementById('search-input').addEventListener('keydown', function(e){ if(e.key==='Enter'){ handleSearch(); } });
  document.getElementById('search-btn-m').addEventListener('click', handleSearchMobile);
  document.getElementById('search-input-m').addEventListener('keydown', function(e){ if(e.key==='Enter'){ handleSearchMobile(); } });

  var settingsToggle = document.getElementById('settings-toggle');
  var settingsPanel = document.getElementById('settings-panel');
  settingsToggle.addEventListener('click', function(){ settingsPanel.classList.toggle('hidden'); });
  bindSettings('apikey-input','apikey-save');
  bindSettings('apikey-input-m','apikey-save-m');

  document.querySelectorAll('.nav-btn').forEach(function(btn){
    btn.addEventListener('click', function(){ switchMobileView(btn.dataset.mview); });
  });
}

init();
})();
