/* HausFinder - personal house search around Wuppertal. Plain JS, no libraries, works offline after the first load. */
(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const eur = n => n == null ? '-' : new Intl.NumberFormat('de-DE').format(Math.round(n)) + ' €';
  const safeUrl = u => /^https:\/\//i.test(String(u || '')) ? String(u) : '#';

  const REQ = [
    ['budget', 'Budget €250,000 to €300,000', 'Budget'],
    ['year', 'Built 1960 or later', 'Built 1960+'],
    ['floors', 'Two floors', '2 floors'],
    ['beds', '3 to 4 bedrooms', 'Bedrooms'],
    ['baths', '2 to 3 bathrooms', 'Bathrooms'],
    ['kitchens', '1 to 2 kitchens', 'Kitchen'],
    ['living', '1 to 3 living rooms', 'Living rooms'],
    ['cellar', 'Big cellar', 'Cellar'],
    ['parking', 'Parking space', 'Parking'],
    ['garden', 'Garden', 'Garden'],
    ['heating', 'Modern heating', 'Heating'],
    ['furnished', 'Partly furnished', 'Furnished'],
    ['condition', 'No big renovation needed', 'Condition'],
    ['transit', 'Public transport nearby', 'Transport'],
    ['town', 'Not a remote village', 'Town'],
  ];
  const MUST = ['year', 'beds', 'baths', 'cellar', 'parking', 'garden', 'heating', 'condition', 'floors', 'furnished'];
  const ICON = { yes: '✓', likely: '✓', near: '~', no: '✕', unknown: '?' };
  const WORD = { yes: 'Yes', likely: 'Probably', near: 'Close', no: 'No', unknown: 'Not stated in the advert' };
  // Legal catches found in the advert text. The house stays in the list, marked, with 15 points off per catch.
  const CATCH = {
    'Leasehold land': 'The land is leased (Erbbaurecht). You pay ground rent every year on top of the price.',
    'Auction or bidding': 'Sold by auction or by bids. The price shown is a starting value, not a fixed price.',
    'Rented out': 'The advert mentions tenants or rental income. Ask whether the house is free to move into.',
    'Shared ownership': 'Legally part of a shared property, like a flat. Monthly fees and joint decisions apply.',
    'Right of residence stays': 'Someone keeps the right to live in the house. Ask when you could move in yourself.',
    'Sold or reserved': 'The advert text says the house is sold or reserved. It is probably no longer available.',
  };

  // ---------- saved state (stays on this phone) ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem('hf.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('hf.' + k, JSON.stringify(v)); } catch { /* private mode: keep working without saving */ } },
  };
  const DEFAULTS = { priceMin: 250000, priceMax: 300000, dist: 100, score: 0, must: [], hideFail: false, hideRemote: false, hideCatch: false, hideHidden: true, onlyFull: false, src: [] };
  let filters = { ...DEFAULTS, ...store.get('filters', {}) };
  let favs = new Set(store.get('favs', []));
  let hidden = new Set(store.get('hidden', []));
  let notes = store.get('notes', {});
  let seenIds = new Set(store.get('seenIds', []));
  let tab = 'all', sort = store.get('sort', 'score'), shown = 30;
  let DATA = { meta: {}, listings: [] };
  let firstVisit = seenIds.size === 0;

  // ---------- filtering ----------
  function passes(h) {
    if (h.price < filters.priceMin || h.price > filters.priceMax) return false;
    if (h.dist > filters.dist) return false;
    if (h.score < filters.score) return false;
    if (filters.hideFail && h.fails > 0) return false;
    if (filters.hideCatch && h.warn && h.warn.length) return false;
    if (filters.hideRemote && (h.checks.transit.v === 'no' || h.checks.town.v === 'no')) return false;
    if (filters.onlyFull && !h.full) return false;
    if (filters.src.length && !filters.src.includes(h.src)) return false;
    for (const k of filters.must) { const v = h.checks[k]?.v; if (v !== 'yes' && v !== 'likely') return false; }
    return true;
  }
  const SORTS = {
    score: (a, b) => b.score - a.score || a.price - b.price,
    price: (a, b) => a.price - b.price,
    dist: (a, b) => a.dist - b.dist,
    new: (a, b) => String(b.posted || b.seen || '').localeCompare(String(a.posted || a.seen || '')),
    area: (a, b) => (b.area || 0) - (a.area || 0),
  };
  function current() {
    let rows = DATA.listings;
    if (tab === 'fav') rows = rows.filter(h => favs.has(h.id));
    else rows = rows.filter(h => passes(h) && !(filters.hideHidden && hidden.has(h.id)));
    return rows.slice().sort(SORTS[sort] || SORTS.score);
  }
  function activeFilterCount() {
    let n = 0;
    for (const k of Object.keys(DEFAULTS)) { if (JSON.stringify(filters[k]) !== JSON.stringify(DEFAULTS[k])) n++; }
    return n;
  }

  // ---------- rendering ----------
  function facts(h) {
    const out = [];
    if (h.area) out.push(`<span><b>${Math.round(h.area)}</b> m²</span>`);
    if (h.beds != null) out.push(`<span><b>${h.beds}</b> bed</span>`); else if (h.rooms != null) out.push(`<span><b>${h.rooms}</b> rooms</span>`);
    if (h.baths != null) out.push(`<span><b>${h.baths}</b> bath</span>`);
    if (h.plot) out.push(`<span><b>${Math.round(h.plot)}</b> m² plot</span>`);
    if (h.year) out.push(`<span>built <b>${h.year}</b></span>`);
    return out.join('');
  }
  function marks(h) {
    const order = ['cellar', 'parking', 'garden', 'heating', 'condition', 'baths', 'year', 'transit'];
    const warn = (h.warn || []).map(w => `<span class="mark no">! ${esc(w)}</span>`).join('');
    return warn + order.map(k => { const c = h.checks[k]; const label = REQ.find(r => r[0] === k)[2]; return `<span class="mark ${c.v}">${ICON[c.v]} ${label}</span>`; }).join('');
  }
  function card(h) {
    const img = h.imgs && h.imgs[0];
    const isNew = !firstVisit && !seenIds.has(h.id);
    return `<article class="card${hidden.has(h.id) ? ' dim' : ''}" data-id="${esc(h.id)}">
      <button class="photo" data-act="open" aria-label="Open details: ${esc(h.title)}">
        ${img ? `<img src="${esc(safeUrl(img))}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : '<span class="nophoto">No photo</span>'}
        <span class="score">${h.score}<small>match</small></span>
        <span class="srcbadge">${isNew ? 'NEW · ' : ''}${esc(h.src)}</span>
      </button>
      <div class="body">
        <div class="priceRow"><span class="price">${eur(h.price)}${h.vb ? '<small>negotiable</small>' : ''}</span><span class="where">${h.dist} km from Wuppertal</span></div>
        <div class="title">${esc(h.title)}</div>
        <div class="facts">${facts(h)}</div>
        <div class="loc">${esc(h.plz)} ${esc(h.place)}${h.train ? ` · station ${esc(h.train.name)} ${h.train.km} km` : ''}</div>
        <div class="marks">${marks(h)}</div>
        <div class="actions">
          <button data-act="fav" class="${favs.has(h.id) ? 'on' : ''}">${favs.has(h.id) ? '★ Saved' : '☆ Save'}</button>
          <button data-act="open">Details</button>
          <a class="primary" href="${esc(safeUrl(h.url))}" target="_blank" rel="noopener noreferrer">Open advert</a>
        </div>
      </div>
    </article>`;
  }
  function renderList() {
    const rows = current();
    const list = $('#list');
    $('#count').textContent = tab === 'fav' ? `${rows.length} saved` : `${rows.length} of ${DATA.listings.length} houses`;
    $('#favCount').textContent = favs.size ? `(${favs.size})` : '';
    const n = activeFilterCount();
    $('#btnFilter').innerHTML = 'Filters' + (n ? `<span class="dot">${n}</span>` : '');
    $('#chips').innerHTML = [`${eur(filters.priceMin).replace(' €', '')} to ${eur(filters.priceMax)}`, `up to ${filters.dist} km`, ...filters.must.map(k => REQ.find(r => r[0] === k)[2] + ' confirmed')]
      .map(c => `<span class="chip">${esc(c)}</span>`).join('');
    if (!rows.length) {
      list.innerHTML = tab === 'fav'
        ? '<div class="empty"><b>No saved houses yet</b>Tap "Save" on a house to keep it here.</div>'
        : '<div class="empty"><b>No house matches these filters</b>Open Filters and loosen one of them, for example the price or a "must be confirmed" tick.</div>';
      return;
    }
    list.innerHTML = rows.slice(0, shown).map(card).join('') + (rows.length > shown ? `<button class="pill ghost more" data-act="more">Show ${Math.min(30, rows.length - shown)} more</button>` : '');
  }

  function detail(h) {
    const c = h.checks;
    const reqRows = REQ.map(([k, label]) => `<span class="ic ${c[k].v}">${ICON[c[k].v]}</span><div>${esc(label)}<small>${esc(WORD[c[k].v])}${c[k].note ? ' · ' + esc(c[k].note) : ''}</small></div>`).join('');
    const kv = [];
    const add = (k, v) => { if (v != null && v !== '') kv.push(`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`); };
    add('Price', eur(h.price) + (h.vb ? ' (negotiable)' : ''));
    add('House type', h.kind); add('Living area', h.area ? Math.round(h.area) + ' m²' : ''); add('Plot', h.plot ? Math.round(h.plot) + ' m²' : '');
    add('Rooms', h.rooms); add('Bedrooms', h.beds); add('Bathrooms', h.baths); add('Floors', h.floors); add('Year built', h.year); add('Energy class', h.energy);
    add('Agent commission', h.fee === true ? 'Yes' : h.fee === false ? 'No' : ''); add('Seller', h.seller || (h.priv ? 'Private' : ''));
    add('Posted', h.posted); add('Location', `${h.plz} ${h.place}`); add('Distance to Wuppertal', h.dist + ' km (straight line)');
    add('Nearest train station', h.train ? `${h.train.name}, ${h.train.km} km` : 'none within 20 km');
    add('Nearest tram / U-Bahn', h.tram ? `${h.tram.name}, ${h.tram.km} km` : '');
    add('Town', h.town ? `${h.town.name}, about ${new Intl.NumberFormat('en').format(h.town.pop)} people` : 'small place, under 5,000 people');
    const maps = `https://maps.apple.com/?ll=${h.lat},${h.lon}&q=${encodeURIComponent(h.plz + ' ' + h.place)}`;
    const transit = `https://maps.apple.com/?saddr=${encodeURIComponent(h.plz + ' ' + h.place)}&daddr=${encodeURIComponent('Wuppertal Hauptbahnhof')}&dirflg=r`;
    const also = (h.also || []).map(a => `<a href="${esc(safeUrl(a.url))}" target="_blank" rel="noopener noreferrer">Also on ${esc(a.src)}</a>`).join(' · ');
    return `<div class="sheethead"><h2>${eur(h.price)} · ${h.score} match</h2><button class="pill" data-act="close">Close</button></div>
      ${h.imgs && h.imgs.length ? `<div class="gallery">${h.imgs.map(u => `<img src="${esc(safeUrl(u))}" alt="" loading="lazy" referrerpolicy="no-referrer">`).join('')}</div>` : ''}
      <div class="sheetbody" data-id="${esc(h.id)}">
        <div><h3 style="font-size:18px">${esc(h.title)}</h3><p class="muted small" style="margin-top:4px">${esc(h.src)}${h.full ? '' : ' · this portal only shows a summary, open the advert for all details'}${h.exact ? '' : ' · position is the postcode centre'}</p></div>
        <div class="actions" style="margin-top:0">
          <button data-act="fav" class="${favs.has(h.id) ? 'on' : ''}">${favs.has(h.id) ? '★ Saved' : '☆ Save'}</button>
          <button data-act="hide">${hidden.has(h.id) ? 'Restore' : 'Dismiss'}</button>
          <a class="primary" href="${esc(safeUrl(h.url))}" target="_blank" rel="noopener noreferrer">Open advert</a>
        </div>
        ${h.warn && h.warn.length ? `<div class="note" style="margin:0"><b>Check this before you go further</b><ul>${h.warn.map(w => `<li><b>${esc(w)}.</b> ${esc(CATCH[w] || '')}</li>`).join('')}</ul></div>` : ''}
        <div class="dsec"><h3>Your requirements</h3><div class="req">${reqRows}</div></div>
        <div class="dsec"><h3>Facts</h3><dl class="kv">${kv.join('')}</dl>${h.tags && h.tags.length ? `<p class="small muted" style="margin-top:8px">${esc(h.tags.join(' · '))}</p>` : ''}${also ? `<p class="small" style="margin-top:8px">${also}</p>` : ''}</div>
        <div class="actions" style="margin-top:0"><a href="${esc(maps)}" target="_blank" rel="noopener noreferrer">Show on map</a><a href="${esc(transit)}" target="_blank" rel="noopener noreferrer">Transit to Wuppertal</a></div>
        <div class="dsec"><h3>My notes</h3><textarea data-note placeholder="Viewing date, questions for the seller...">${esc(notes[h.id] || '')}</textarea></div>
        ${h.desc ? `<div class="dsec"><h3>Start of the advert text (German)</h3><p class="desc">${esc(h.desc)}</p><p class="small muted" style="margin-top:8px">The requirement checks above use the whole advert. Open the advert for the full text and the seller's contact.</p></div>` : ''}
      </div>`;
  }

  // ---------- portal searches (open the portal's own search with your filters) ----------
  function portals() {
    const groups = [
      ['Collected into this app automatically', [
        ['Kleinanzeigen', 'Houses for sale, Wuppertal + 50 km, €250,000 to €300,000', 'https://www.kleinanzeigen.de/s-haus-kaufen/wuppertal/preis:250000:300000/c208l1561r50'],
        ['Immowelt (includes Immonet)', 'Houses for sale in Wuppertal', 'https://www.immowelt.de/suche/kaufen/haus/nordrhein-westfalen/wuppertal-42103/ad08de2121'],
        ['ohne-makler', 'Private sellers in North Rhine-Westphalia, no agent commission', 'https://www.ohne-makler.net/immobilien/haus-kaufen/nordrhein-westfalen/'],
      ]],
      ['Not collected: these portals block automatic reading. Open them here.', [
        ['ImmoScout24', 'Largest portal. Wuppertal + 50 km, up to €300,000, 4+ rooms, built 1960+', 'https://www.immobilienscout24.de/Suche/radius/haus-kaufen?centerofsearchaddress=Wuppertal;;;;;&price=250000.0-300000.0&numberofrooms=4.0-&constructionyear=1960-&geocoordinates=51.2562;7.1508;50.0&sorting=2'],
        ['Sparkasse Immobilien', 'Houses sold through the savings banks', 'https://immobilien.sparkasse.de/'],
        ['Engel & Völkers', 'Agent portal, houses for sale', 'https://www.engelvoelkers.com/de/de/immobilien/res/kaufen/haus'],
        ['Homeday', 'Agent portal', 'https://www.homeday.de/de/'],
        ['ivd24', 'Portal of the agents\' association', 'https://www.ivd24immobilien.de/'],
        ['immobilien.de', 'General portal', 'https://www.immobilien.de/'],
      ]],
    ];
    return `<p class="note">Filters set in a link are applied by the portal itself. The Kleinanzeigen and ImmoScout24 links were built from each portal's address format and were not test-opened, so check the filters once after they open.</p>` +
      groups.map(([title, links]) => `<div class="dsec" style="margin-bottom:12px"><h3>${esc(title)}</h3><div class="linklist">${links.map(([n, d, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer"><b>${esc(n)}</b><i>›</i><span>${esc(d)}</span></a>`).join('')}</div></div>`).join('');
  }
  function info() {
    const m = DATA.meta || {};
    const when = m.built ? new Date(m.built).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'unknown';
    const by = Object.entries(m.bySource || {}).map(([k, v]) => `${k}: ${v}`).join(' · ');
    return `<div class="infoblock">
      <div class="dsec"><h3>Data</h3><p>Last update: <b>${esc(when)}</b></p><p class="muted small">${esc(by)}</p>
        <p class="small muted" style="margin-top:6px">Prices and availability change. Always check the advert itself before you act.</p></div>
      <div class="dsec"><h3>How the match score works</h3><p>Each house is checked against your 15 requirements. A confirmed requirement counts fully, a failed one counts zero, and one the advert does not mention counts half. Budget, year built, bedrooms and cellar weigh most.</p>
        <ul><li><b>✓</b> confirmed in the advert</li><li><b>~</b> close, for example one bathroom plus a guest WC</li><li><b>?</b> not stated, ask the seller</li><li><b>✕</b> does not fit</li></ul></div>
      <div class="dsec"><h3>What the checks are based on</h3><ul>
        <li>Facts and description text of the advert. Text is read by keyword rules, so a check can be wrong: read the advert before you rule a house in or out.</li>
        <li>Distance is the straight line from Wuppertal city centre.</li>
        <li>Public transport: nearest train station within 2 km or tram / U-Bahn / Schwebebahn stop within 1 km counts as good. Buses are not counted.</li>
        <li>Town size: population of the town the house is in or next to.</li>
        <li>Immowelt adverts show only a summary here, so more of their checks are "not stated".</li>
        <li>Legal catches (leasehold land, auction, rented out, shared ownership, a right of residence) are marked in red and cost 15 points each. Filters can hide them.</li>
        <li>Left out on purpose: catalogue houses from house-building companies, flats, building plots, holiday homes and apartment blocks with 3 or more flats.</li></ul></div>
      <div class="dsec"><h3>Your saved houses and notes</h3><p>They are stored only on this phone, in this app. Clearing Safari website data removes them.</p></div>
      <div class="dsec"><h3>Sources</h3><p class="small muted">Adverts: Kleinanzeigen, Immowelt, ohne-makler (each house links to its original advert). Postcodes and town sizes: GeoNames (CC BY 4.0). Stations: © OpenStreetMap contributors (ODbL).</p></div>
    </div>`;
  }

  // ---------- filters sheet ----------
  function syncFilterInputs() {
    $('#fPriceMax').value = filters.priceMax; $('#fPriceMin').value = filters.priceMin; $('#fDist').value = filters.dist; $('#fScore').value = filters.score;
    $('#oPrice').textContent = eur(filters.priceMax); $('#oPriceMin').textContent = eur(filters.priceMin); $('#oDist').textContent = filters.dist + ' km'; $('#oScore').textContent = filters.score;
    $('#fHideFail').checked = filters.hideFail; $('#fHideRemote').checked = filters.hideRemote; $('#fHideHidden').checked = filters.hideHidden; $('#fOnlyFull').checked = filters.onlyFull;
    $('#fHideCatch').checked = filters.hideCatch;
    $('#fMust').innerHTML = MUST.map(k => `<label><input type="checkbox" data-must="${k}" ${filters.must.includes(k) ? 'checked' : ''}> ${esc(REQ.find(r => r[0] === k)[2])}</label>`).join('');
    const srcs = Object.keys((DATA.meta && DATA.meta.bySource) || {});
    $('#fSrc').innerHTML = srcs.map(s => `<label><input type="checkbox" data-src="${esc(s)}" ${!filters.src.length || filters.src.includes(s) ? 'checked' : ''}> ${esc(s)}</label>`).join('');
  }
  function readFilterInputs() {
    filters.priceMax = +$('#fPriceMax').value; filters.priceMin = Math.min(+$('#fPriceMin').value, filters.priceMax);
    filters.dist = +$('#fDist').value; filters.score = +$('#fScore').value;
    filters.hideFail = $('#fHideFail').checked; filters.hideRemote = $('#fHideRemote').checked; filters.hideHidden = $('#fHideHidden').checked; filters.onlyFull = $('#fOnlyFull').checked;
    filters.hideCatch = $('#fHideCatch').checked;
    filters.must = $$('[data-must]:checked').map(i => i.dataset.must);
    const all = $$('[data-src]'), on = all.filter(i => i.checked).map(i => i.dataset.src);
    filters.src = on.length === all.length ? [] : on;
    store.set('filters', filters);
    $('#oPrice').textContent = eur(filters.priceMax); $('#oPriceMin').textContent = eur(filters.priceMin); $('#oDist').textContent = filters.dist + ' km'; $('#oScore').textContent = filters.score;
    shown = 30; renderList();
  }

  // ---------- events ----------
  function setTab(t) {
    tab = t; shown = 30;
    $$('.tabs button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
    const isList = t === 'all' || t === 'fav';
    $('#list').hidden = !isList; $('#sortrow').hidden = !isList; $('#portals').hidden = t !== 'portals'; $('#info').hidden = t !== 'info';
    if (isList) renderList();
    if (t === 'portals') $('#portals').innerHTML = portals();
    if (t === 'info') $('#info').innerHTML = info();
    window.scrollTo(0, 0);
  }
  const byId = id => DATA.listings.find(h => h.id === id);
  function toggleFav(id) { favs.has(id) ? favs.delete(id) : favs.add(id); store.set('favs', [...favs]); }
  function toggleHide(id) { hidden.has(id) ? hidden.delete(id) : hidden.add(id); store.set('hidden', [...hidden]); }

  document.addEventListener('click', e => {
    const t = e.target.closest('[data-act], [data-tab]');
    if (!t) return;
    if (t.dataset.tab) return setTab(t.dataset.tab);
    const host = t.closest('[data-id]'); const id = host && host.dataset.id; const act = t.dataset.act;
    if (act === 'more') { shown += 30; return renderList(); }
    if (act === 'close') return $('#detail').close();
    if (act === 'open' && id) { $('#detailBody').innerHTML = detail(byId(id)); $('#detail').showModal(); $('#detail').scrollTop = 0; return; }
    if (act === 'fav' && id) { toggleFav(id); if ($('#detail').open) $('#detailBody').innerHTML = detail(byId(id)); return renderList(); }
    if (act === 'hide' && id) { toggleHide(id); $('#detail').close(); return renderList(); }
  });
  document.addEventListener('input', e => {
    if (e.target.matches('[data-note]')) { const id = e.target.closest('[data-id]').dataset.id; const v = e.target.value.trim(); if (v) notes[id] = v; else delete notes[id]; store.set('notes', notes); }
    else if (e.target.closest('#filters')) readFilterInputs();
  });
  $('#btnFilter').addEventListener('click', () => { syncFilterInputs(); $('#filters').showModal(); });
  $('#fReset').addEventListener('click', () => { filters = { ...DEFAULTS }; store.set('filters', filters); syncFilterInputs(); shown = 30; renderList(); });
  $('#sort').addEventListener('change', e => { sort = e.target.value; store.set('sort', sort); shown = 30; renderList(); });
  for (const d of $$('dialog')) d.addEventListener('click', e => { if (e.target === d) d.close(); });

  // ---------- start ----------
  async function load() {
    $('#sort').value = sort;
    $('#list').innerHTML = '<div class="empty">Loading houses...</div>';
    try {
      const res = await fetch('data/listings.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      DATA = await res.json();
    } catch (err) {
      $('#list').innerHTML = `<div class="empty"><b>Could not load the house list</b>Check your internet connection and open the app again. (${esc(err.message)})</div>`;
      return;
    }
    renderList();
    // remember what has been shown, so the next update can mark new houses
    setTimeout(() => { store.set('seenIds', DATA.listings.map(h => h.id)); }, 4000);
  }
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  load();
})();
