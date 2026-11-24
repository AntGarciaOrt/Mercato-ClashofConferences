(function () {
  var STATUS = [
    ['confirmado', 'Confirmado'], ['muy', 'Muy probable'], ['probable', 'Probable'],
    ['poco', 'Poco probable'], ['nohay', 'No hay info'], ['fuera', 'Se queda fuera'], ['rumor', 'Rumor']
  ];
  var DEFAULT_S = 'nohay';
  var SKEYS = STATUS.map(function (s) { return s[0]; });
  var LABEL = {};
  STATUS.forEach(function (s) { LABEL[s[0]] = s[1]; });
  var ACCENTS = ['#9fb3c8', '#c58a4a', '#ffab91', '#7fbf5a', '#2ec4c9', '#b98a6a', '#a8d08d', '#ff6ef0', '#e9eef3', '#ff8f8f', '#2fd24a'];
  var ROLES = [
    ['TOP', 'top.webp'],
    ['JG', 'jg.webp'],
    ['MID', 'mid.webp'],
    ['ADC', 'adc.webp'],
    ['SUPPORT', 'sup.webp']
  ];

  var MAX_SLOTS = 9;
  var DATA_FILE_NAME = 'mercato.json';

  var teams = [], historicalTeams = [], historicalState = 'loading', historicalError = '';
  var q = '', sf = '', logoTarget = null, hlKey = '';
  var dirty = false;
  var saveTimer = null, saving = Promise.resolve(), retryTimer = null, toastTimer = null;
  var saveState = 'loading', saveMessage = '';

  function $(id) { return document.getElementById(id); }
  function norm(s) { return String(s || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
  function cleanStatus(status) {
    if (status === 'fichado') return 'confirmado';
    return SKEYS.indexOf(status) >= 0 ? status : DEFAULT_S;
  }

  function el(tag, attrs) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    });
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c == null || c === false) continue;
      n.append(c.nodeType ? c : document.createTextNode(String(c)));
    }
    return n;
  }
  function icon(html, size) {
    var s = el('span', { 'aria-hidden': 'true' });
    s.style.display = 'inline-flex';
    s.innerHTML = html.replace(/SIZE/g, size || 14);
    return s;
  }
  var ICON_COACH = '<svg width="SIZE" height="SIZE" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="3.6"/><path d="M4.5 20c.8-4 3.6-6 7.5-6s6.7 2 7.5 6"/></svg>';
  var ICON_DOT = '<svg width="SIZE" height="SIZE" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="8"/></svg>';
  var ICON_UP = '<svg width="SIZE" height="SIZE" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V6M6 11l6-6 6 6"/></svg>';
  var ICON_X = '<svg width="SIZE" height="SIZE" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  var ICON_PLUS = '<svg width="SIZE" height="SIZE" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';

  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 5000);
  }

  /* ---------- datos: limpieza y formato del JSON ---------- */
  function cleanTeams(list) {
    var seen = {};
    var out = (Array.isArray(list) ? list : []).map(function (x, idx) {
      x = x || {};
      var id = /^[A-Za-z0-9_-]{1,40}$/.test(String(x.id || '')) ? String(x.id) : 't' + Date.now().toString(36) + idx;
      while (seen[id]) id += 'x';
      seen[id] = true;
      var logo = typeof x.logo === 'string' && x.logo.length < 700000 && /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+\/=]+$/.test(x.logo) ? x.logo : '';
      var coach = String(x.coach || '').slice(0, 24), cst = String(x.coachStatus || '');
      if (!coach.trim()) cst = ''; else cst = cleanStatus(cst);
      return {
        id: id,
        name: String(x.name || '').slice(0, 24) || '—',
        order: Number(x.order) || idx + 1,
        accent: /^#[0-9a-f]{6}$/i.test(x.accent || '') ? x.accent : ACCENTS[idx % ACCENTS.length],
        logo: logo,
        coach: coach,
        coachStatus: cst,
        slots: Array.isArray(x.slots) ? x.slots.slice(0, 16).map(function (s) {
          var nm = String((s && s.n) || '').slice(0, 40), st = String((s && s.s) || '');
          if (!nm.trim()) st = ''; else st = cleanStatus(st);   // antes existía "Sin estado": ahora es "No hay info"
          return { n: nm, s: st };
        }) : []
      };
    });
    out.forEach(function (t) {
      while (t.slots.length > MAX_SLOTS && !t.slots[t.slots.length - 1].n.trim()) t.slots.pop();
    });
    out.sort(function (a, b) { return a.order - b.order; });
    return out;
  }
  function parseData(text, allowMoreThanMaxSlots) {
    var o = JSON.parse(text);
    var list = Array.isArray(o) ? o : (o && o.teams);
    if (!Array.isArray(list)) throw new Error('formato');
    if (!allowMoreThanMaxSlots && list.some(function (team) {
      return team && Array.isArray(team.slots) && team.slots.slice(MAX_SLOTS).some(function (slot) {
        return String((slot && slot.n) || '').trim();
      });
    })) throw new Error('max-slots');
    return cleanTeams(list);
  }
  function dataErrorMessage(error, fallback) {
    return error && error.message === 'max-slots'
      ? 'Cada equipo puede tener como máximo 9 cupos.'
      : fallback;
  }
  function serialize() { return JSON.stringify({ version: 1, teams: teams }, null, 2); }

  function setSaveState(state, message) {
    saveState = state;
    saveMessage = message || '';
    updateSaveUI();
  }

  function updateSaveUI() {
    var k = saveState === 'error' ? 'err' : saveState === 'saved' ? 'ok' : 'warn';
    var t = saveMessage || (dirty ? 'Guardando en ' + DATA_FILE_NAME + '…' : 'Guardado automáticamente en ' + DATA_FILE_NAME);
    if (saveState === 'loading') t = 'Cargando ' + DATA_FILE_NAME + '…';
    $('savestate').setAttribute('data-k', k);
    $('savetext').textContent = t;
  }

  function writeFile() {
    var snapshot = serialize();
    saving = saving.then(function () {
      return fetch('api/data', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: snapshot
      }).then(function (r) {
        if (!r.ok) throw new Error('http ' + r.status);
      });
    }).then(function () {
      if (serialize() === snapshot) {
        dirty = false;
        setSaveState('saved');
      }
    }, function () {
      var first = saveState !== 'error';
      setSaveState('error', 'No se pudo guardar en ' + DATA_FILE_NAME + '.');
      if (first) toast('No se pudo guardar en ' + DATA_FILE_NAME + '.');
      clearTimeout(retryTimer);
      retryTimer = setTimeout(flush, 5000);
    });
    return saving;
  }

  function flush() {
    saveTimer = null;
    return writeFile();
  }

  function scheduleSave() {
    dirty = true;
    updateSaveUI();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 250);
  }

  function takeRemote(remote) {
    teams = remote;
    dirty = false;
    render();
    refreshLogoAccents();
    setSaveState('saved');
  }

  function syncWithServerText(text) {
    var remote;
    if (text.trim()) {
      try { remote = parseData(text); }
      catch (e) { setSaveState('error', dataErrorMessage(e, 'El mercato.json del servidor no es un JSON válido.')); return; }
    } else {
      remote = null;
    }
    if (!remote) {
      teams = [];
      dirty = false;
      render();
      setSaveState('error', DATA_FILE_NAME + ' no existe o está vacío.');
      return;
    }
    takeRemote(remote);
  }

  function loadServer() {
    return fetch('api/data', { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('sin servidor');
      return r.text().then(syncWithServerText);
    }).catch(function () {
      setSaveState('error', 'No se pudo leer mercato.json del servidor.');
    });
  }

  function loadHistorical() {
    return fetch('api/split', { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    }).then(function (text) {
      historicalTeams = parseData(text, true);
      historicalState = 'ready';
      render();
    }).catch(function (e) {
      historicalState = 'error';
      historicalError = e && e.message ? e.message : 'error desconocido';
      render();
    });
  }

  function exportJson() {
    var blob = new Blob([serialize()], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = el('a', { href: url, download: 'mercato.json' });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
  function importJson(file) {
    if (!file) return;
    file.text().then(function (text) {
      var list;
      try { list = parseData(text); }
      catch (e) { toast(dataErrorMessage(e, 'Ese archivo no es un JSON de mercato válido.')); return; }
      if (!window.confirm('Se reemplazarán los equipos actuales por los de ' + file.name + ' y se guardarán en ' + DATA_FILE_NAME + '. ¿Continuar?')) return;
      teams = list;
      render();
      scheduleSave();
      refreshLogoAccents();
      toast('Datos importados. Se guardarán en ' + DATA_FILE_NAME + '.');
    });
  }

  function chooseImportJson() {
    $('importfile').click();
  }

  /* ---------- edición ---------- */
  function emptyTeamFromHistory(id) {
    var old = historicalTeams.find(function (x) { return x.id === id; });
    if (!old) return null;
    var slots = [];
    for (var i = 0; i < MAX_SLOTS; i++) slots.push({ n: '', s: '' });
    return {
      id: old.id, name: old.name, order: old.order, accent: old.accent,
      logo: old.logo, coach: '', coachStatus: '', slots: slots
    };
  }

  function mutate(id, fn) {
    var t = teams.find(function (x) { return x.id === id; }) || emptyTeamFromHistory(id);
    if (!t) return;
    if (teams.indexOf(t) < 0) teams.push(t);
    fn(t);
    render();
    scheduleSave();
  }
  function setName(id, i, v) {
    var t = teams.find(function (x) { return x.id === id; });
    if ((!t && !v) || (t && (!t.slots[i] || t.slots[i].n === v))) { render(); return; }
    mutate(id, function (x) {
      x.slots[i].n = v;
      if (!v) x.slots[i].s = '';
      else if (!x.slots[i].s) x.slots[i].s = DEFAULT_S;
    });
  }
  function setCoach(id, v) {
    if (!teams.some(function (x) { return x.id === id; }) && !v) { render(); return; }
    mutate(id, function (x) {
      x.coach = v;
      if (!v) x.coachStatus = '';
      else if (!x.coachStatus) x.coachStatus = DEFAULT_S;
    });
  }
  function setCoachStatus(id, val) {
    mutate(id, function (x) { x.coachStatus = val; });
  }
  function setStatus(id, i, val) {
    mutate(id, function (x) { x.slots[i].s = val; });
  }
  function addTeam() {
    var id = 't' + Date.now().toString(36);
    var order = teams.reduce(function (m, t) { return Math.max(m, t.order); }, 0) + 1;
    var slots = [];
    for (var i = 0; i < 8; i++) slots.push({ n: '', s: '' });
    teams.push({ id: id, name: 'NUEVO', order: order, accent: ACCENTS[teams.length % ACCENTS.length], logo: '', coach: '', coachStatus: '', slots: slots });
    render();
    scheduleSave();
    requestAnimationFrame(function () {
      var b = document.querySelector('[data-team="' + id + '"] .tname');
      if (b) { b.scrollIntoView({ block: 'center' }); b.click(); }
    });
  }
  function removeTeam(id) {
    teams = teams.filter(function (x) { return x.id !== id; });
    render();
    scheduleSave();
  }

  /* ---------- logo: se reduce a 160 px y se guarda dentro del JSON ---------- */
  function dominantAccent(canvas) {
    var ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas');
    var pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    var all = Object.create(null), chromatic = Object.create(null), neutral = Object.create(null);
    function addColor(target, r, g, b) {
      var key = (r >> 4) + ',' + (g >> 4) + ',' + (b >> 4);
      var bin = target[key] || (target[key] = { count: 0, r: 0, g: 0, b: 0 });
      bin.count++;
      bin.r += r;
      bin.g += g;
      bin.b += b;
    }
    for (var i = 0; i < pixels.length; i += 4) {
      var alpha = pixels[i + 3];
      if (alpha < 128) continue;
      var r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
      var max = Math.max(r, g, b), min = Math.min(r, g, b), light = (max + min) / 2;
      addColor(all, r, g, b);
      if (max - min >= 24 && light > 28 && light < 245) addColor(chromatic, r, g, b);
      else if (light > 35 && light < 235) addColor(neutral, r, g, b);
    }
    var bins = Object.keys(chromatic).length ? chromatic :
      (Object.keys(neutral).length ? neutral : all);
    var keys = Object.keys(bins);
    if (!keys.length) return null;
    var dominant = bins[keys[0]];
    keys.forEach(function (key) { if (bins[key].count > dominant.count) dominant = bins[key]; });
    function hex(value) { return Math.round(value / dominant.count).toString(16).padStart(2, '0'); }
    return '#' + hex(dominant.r) + hex(dominant.g) + hex(dominant.b);
  }
  function accentFromLogo(dataUrl) {
    return new Promise(function (res, rej) {
      var img = new Image();
      img.onload = function () {
        try {
          var c = document.createElement('canvas');
          c.width = c.height = 40;
          var ctx = c.getContext('2d');
          if (!ctx) throw new Error('canvas');
          ctx.drawImage(img, 0, 0, c.width, c.height);
          res(dominantAccent(c));
        } catch (e) { rej(e); }
      };
      img.onerror = function () { rej(new Error('img')); };
      img.src = dataUrl;
    });
  }
  function refreshLogoAccents() {
    var images = teams.filter(function (t) { return !!t.logo; }).map(function (t) {
      return { id: t.id, logo: t.logo };
    });
    if (!images.length) return;
    Promise.all(images.map(function (entry) {
      return accentFromLogo(entry.logo).then(function (accent) {
        return { id: entry.id, logo: entry.logo, accent: accent };
      }, function () {
        return { id: entry.id, logo: entry.logo, failed: true };
      });
    })).then(function (results) {
      var changed = false, failed = false;
      results.forEach(function (result) {
        var team = teams.find(function (t) { return t.id === result.id && t.logo === result.logo; });
        if (!team) return;
        if (result.failed) { failed = true; return; }
        if (result.accent && team.accent !== result.accent) {
          team.accent = result.accent;
          changed = true;
        }
      });
      if (changed) {
        render();
        scheduleSave();
      }
      if (failed) toast('No se pudo calcular el color de uno o más escudos.');
    });
  }
  function toLogoDataUrl(file) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        try {
          var S = 160, c = document.createElement('canvas');
          c.width = c.height = S;
          var iw = img.naturalWidth || S, ih = img.naturalHeight || S;
          var r = Math.min(S / iw, S / ih), w = iw * r, h = ih * r;
          var ctx = c.getContext('2d');
          if (!ctx) throw new Error('canvas');
          ctx.drawImage(img, (S - w) / 2, (S - h) / 2, w, h);
          var result = { dataUrl: c.toDataURL('image/png'), accent: dominantAccent(c) };
          URL.revokeObjectURL(url);
          res(result);
        } catch (e) {
          URL.revokeObjectURL(url);
          rej(e);
        }
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('img')); };
      img.src = url;
    });
  }
  function handleLogo(file) {
    var id = logoTarget;
    logoTarget = null;
    if (!file || !id) return;
    toLogoDataUrl(file).then(function (result) {
      mutate(id, function (t) {
        t.logo = result.dataUrl;
        if (result.accent) t.accent = result.accent;
      });
    }).catch(function () { toast('No se pudo leer esa imagen. Prueba con un PNG o JPG.'); });
  }

  function editText(btn, initial, max, commit) {
    var inp = el('input', { class: 'inline-input', type: 'text', maxlength: String(max), value: initial, 'aria-label': 'Editar texto' });
    btn.replaceWith(inp);
    inp.focus();
    inp.select();
    var done = false;
    function finish(ok) {
      if (done) return;
      done = true;
      if (ok) commit(inp.value.trim()); else render();
    }
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { finish(false); }
    });
    inp.addEventListener('blur', function () { finish(true); });
  }

  /* ---------- pintado ---------- */
  function monogram(name) { return String(name).replace(/[^A-Za-z0-9ÁÉÍÓÚÑáéíóúñ]/g, '').slice(0, 2) || '?'; }

  function roleTag(i) {
    if (i < ROLES.length) {
      var role = ROLES[i];
      return el('span', { class: 'role-tag', title: role[0] },
        el('img', { class: 'role-icon', src: 'media/roles/' + role[1], alt: role[0] }));
    }
    return el('span', { class: 'role-tag sub', title: 'Suplente' }, 'SUB');
  }

  function row(t, i, names, editable) {
    var s = t.slots[i], name = s.n.trim();
    var st = name ? (SKEYS.indexOf(s.s) >= 0 ? s.s : DEFAULT_S) : '';
    var k = norm(name);
    var attrs = { class: 'row' + (name ? '' : ' empty') + (editable ? '' : ' history-row') };
    if (editable) { attrs['data-k'] = k; attrs['data-s'] = st; }
    var li = el('li', attrs);
    li.append(roleTag(i));
    if (editable) {
      li.append(el('button', {
        class: 'pname', type: 'button', title: 'Editar jugador',
        onclick: function (ev) { editText(ev.currentTarget, name, 24, function (v) { setName(t.id, i, v); }); }
      }, name || 'Libre'));
    } else {
      li.append(el('span', { class: 'pname' }, name || 'Libre'));
    }
    if (editable && name && names[k] > 1) li.append(el('span', { class: 'dupe', title: 'Aparece ' + names[k] + ' veces en el mercato' }, '×' + names[k]));
    if (editable && name) {
      var sel = el('select', {
        'aria-label': 'Estado de ' + name,
        onchange: function (ev) { setStatus(t.id, i, ev.target.value); }
      });
      STATUS.forEach(function (o) { sel.append(el('option', { value: o[0], selected: o[0] === st }, o[1])); });
      li.append(el('label', {
        class: 'status-marker',
        'data-s': st,
        title: 'Cambiar estado de ' + name
      }, el('span', { class: 'status-circle', 'aria-hidden': 'true' }), sel));
    }
    return li;
  }

  function rosterColumn(t, names, editable) {
    var section = el('section', { class: 'roster-column ' + (editable ? 'editable-roster' : 'historical-roster') });
    var ul = el('ul', { class: 'rows' });
    t.slots.forEach(function (_, i) { ul.append(row(t, i, names, editable)); });
    section.append(ul);
    if (editable && t.slots.length < MAX_SLOTS) {
      section.append(el('button', {
        class: 'addslot', type: 'button',
        onclick: function () { mutate(t.id, function (x) { x.slots.push({ n: '', s: '' }); }); }
      }, '+ Añadir cupo'));
    }
    return section;
  }

  function card(t, names, old, isCurrent) {
    var c = el('article', { class: 'card', 'data-team': t.id });
    c.style.setProperty('--accent', t.accent);

    var mono = el('span', { class: 'mono' }, monogram(t.name));
    var img = t.logo ? el('img', { src: t.logo, alt: 'Logo de ' + t.name, onerror: function (e) { e.target.remove(); } }) : null;
    var logo = el('button', {
      class: 'logo' + (t.logo ? '' : ' nologo'), type: 'button', title: 'Subir logo', 'aria-label': 'Subir logo de ' + t.name,
      onclick: function () { logoTarget = t.id; $('file').value = ''; $('file').click(); }
    }, mono, img, el('span', { class: 'up' }, icon(ICON_UP, 10)));

    var del = el('button', {
      class: 'del', type: 'button', title: 'Borrar equipo', 'aria-label': 'Borrar equipo ' + t.name,
      onclick: function (ev) {
        var b = ev.currentTarget;
        if (b.dataset.armed) { removeTeam(t.id); return; }
        b.dataset.armed = '1';
        b.classList.add('armed');
        b.textContent = '¿Borrar?';
        setTimeout(function () {
          if (!b.isConnected) return;
          delete b.dataset.armed;
          b.classList.remove('armed');
          b.textContent = '';
          b.append(icon(ICON_X, 14));
        }, 3000);
      }
    }, icon(ICON_X, 14));

    var coach = el('button', {
      class: 'coach' + (t.coach ? '' : ' empty'), type: 'button',
      title: t.coach ? 'Coach: ' + t.coach + ' (pulsa para editar)' : 'Añadir coach',
      'aria-label': 'Coach de ' + t.name,
      onclick: function (ev) {
        editText(ev.currentTarget, t.coach, 24, function (v) {
          if (v !== t.coach) setCoach(t.id, v); else render();
        });
      }
    }, icon(ICON_COACH, 13), el('span', null, t.coach || 'Añadir coach'));

    var coachRow = el('div', { class: 'coachrow' }, coach);
    if (t.coach) {
      var cst = SKEYS.indexOf(t.coachStatus) >= 0 ? t.coachStatus : DEFAULT_S;
      var csel = el('select', { 'aria-label': 'Estado del coach ' + t.coach, onchange: function (ev) { setCoachStatus(t.id, ev.target.value); } });
      STATUS.forEach(function (o) { csel.append(el('option', { value: o[0], selected: o[0] === cst }, o[1])); });
      coachRow.append(el('label', { class: 'cstate', 'data-s': cst, title: 'Estado del coach: ' + LABEL[cst] }, icon(ICON_DOT, 10), csel));
    }

    var head = el('div', { class: 'chead' }, logo,
      el('div', { class: 'tinfo' }, el('button', {
        class: 'tname', type: 'button', title: 'Editar nombre',
        onclick: function (ev) {
          editText(ev.currentTarget, t.name, 24, function (v) {
            if (v && v !== t.name) mutate(t.id, function (x) { x.name = v; }); else render();
          });
        }
      }, t.name)),
      coachRow);
    if (isCurrent) head.append(del);
    c.append(head);

    var comparison = el('div', { class: 'comparison' + (old ? '' : ' single') });
    if (old) comparison.append(rosterColumn(old, names, false));
    comparison.append(rosterColumn(t, names, true));
    c.append(comparison);
    return c;
  }

  function emptyState(h, p) { return el('div', { class: 'empty-state' }, el('h2', null, h), el('p', null, p)); }

  function cardTeams() {
    var cards = [], historicalById = Object.create(null);
    if (historicalState === 'loading') return cards;
    if (historicalState === 'ready') {
      historicalTeams.forEach(function (t) { historicalById[t.id] = t; });
      historicalTeams.forEach(function (old) {
        var current = teams.find(function (t) { return t.id === old.id; });
        cards.push({
          team: current || emptyTeamFromHistory(old.id),
          historical: old,
          isCurrent: !!current
        });
      });
    }
    teams.forEach(function (t) {
      if (!historicalById[t.id]) cards.push({ team: t, historical: null, isCurrent: true });
    });
    return cards;
  }

  function render() {
    var cards = cardTeams(), counts = {}, names = {}, players = 0, done = 0;
    SKEYS.forEach(function (k) { counts[k] = 0; });
    teams.forEach(function (t) {
      t.slots.forEach(function (s) {
        var n = s.n.trim();
        if (!n) return;
        players++;
        var st = SKEYS.indexOf(s.s) >= 0 ? s.s : DEFAULT_S;
        counts[st]++;
        if (st === 'confirmado') done++;
        var k = norm(n);
        names[k] = (names[k] || 0) + 1;
      });
    });

    $('stats').textContent = (historicalState === 'loading' ? teams.length : cards.length) + ' equipos · ' + players + ' jugadores · ' + done + ' confirmados';

    var chips = $('chips');
    chips.textContent = '';
    STATUS.forEach(function (o) {
      chips.append(el('button', {
        class: 'chip', type: 'button', 'data-s': o[0], 'aria-pressed': String(sf === o[0]),
        onclick: function () { sf = sf === o[0] ? '' : o[0]; syncChips(); applyFilters(); }
      }, el('span', { class: 'dot' }), o[1], el('b', null, String(counts[o[0]]))));
    });

    var frag = document.createDocumentFragment();
    if (historicalState === 'loading') {
      frag.append(emptyState('Cargando plantillas históricas', 'Un momento…'));
    } else {
      if (historicalState === 'error') {
        frag.append(emptyState('No se pudo cargar el histórico', historicalError));
      }
      if (!cards.length && historicalState !== 'error') {
        frag.append(emptyState('Todavía no hay equipos', 'Añade el primero y sube su logo.'));
      }
      cards.forEach(function (item) { frag.append(card(item.team, names, item.historical, item.isCurrent)); });
    }
    frag.append(el('button', { class: 'addcard', type: 'button', onclick: addTeam }, icon(ICON_PLUS, 22), 'Añadir equipo'));
    $('grid').replaceChildren(frag);
    hlKey = '';
    applyFilters();
  }

  function syncChips() {
    document.querySelectorAll('.chip').forEach(function (c) { c.setAttribute('aria-pressed', String(c.dataset.s === sf)); });
  }
  function applyFilters() {
    var nq = norm(q), active = !!nq || !!sf;
    document.querySelectorAll('.editable-roster .row').forEach(function (r) {
      var hit = !!r.dataset.k && (!nq || r.dataset.k.indexOf(nq) >= 0) && (!sf || r.dataset.s === sf);
      r.classList.toggle('hit', active && hit);
      r.classList.toggle('dim', active && !hit);
    });
    document.querySelectorAll('.card[data-team]').forEach(function (c) {
      c.classList.toggle('dim', active && !c.querySelector('.editable-roster .row.hit'));
    });
  }
  function highlight(k) {
    if (k === hlKey) return;
    hlKey = k;
    document.querySelectorAll('.editable-roster .row').forEach(function (r) {
      var on = !!k && r.dataset.k === k && r.querySelector('.dupe') !== null;
      r.classList.toggle('hl', on);
    });
  }

  /* ---------- arranque ---------- */
  $('q').addEventListener('input', function (e) { q = e.target.value; applyFilters(); });
  $('file').addEventListener('change', function (e) { handleLogo(e.target.files && e.target.files[0]); });
  $('importfile').addEventListener('change', function (e) { importJson(e.target.files && e.target.files[0]); e.target.value = ''; });
  $('btnexport').addEventListener('click', exportJson);
  $('btnimport').addEventListener('click', chooseImportJson);
  var grid = $('grid');
  grid.addEventListener('mouseover', function (e) { var r = e.target.closest('.editable-roster .row'); highlight(r ? r.dataset.k : ''); });
  grid.addEventListener('mouseleave', function () { highlight(''); });
  grid.addEventListener('focusin', function (e) { var r = e.target.closest('.editable-roster .row'); highlight(r ? r.dataset.k : ''); });
  grid.addEventListener('focusout', function () { highlight(''); });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden' && saveTimer) { clearTimeout(saveTimer); flush(); }
  });

  teams = [];
  render();
  updateSaveUI();
  loadHistorical();
  loadServer();
})();