// Makes the template's vault real: encrypted sync to the server, real app keys for the MCP connector (server-logged reads,
// revoke takes effect on the next request), real ravens, server Runestones, opening the vault on another device, and a
// legacy package an heir can open after the chosen silence. Idempotent: run on web/index.html.
const fs = require("fs"), path = require("path");
const f = path.resolve(__dirname, "../web/index.html");
let s = fs.readFileSync(f, "utf8");
if (s.includes("/* ---------- sync (server holds ciphertext only) ---------- */")) { console.log("already patched"); process.exit(0); }
const R = (a, b) => { const n = s.split(a).length - 1; if (n !== 1) throw new Error(`expected 1 match, got ${n}: ` + a.slice(0, 90)); s = s.replace(a, () => b); };

// chunked base64 (the spread version overflows the stack on a large vault)
R("const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));",
  "const b64 = buf => { const u = new Uint8Array(buf); let out = ''; for (let i = 0; i < u.length; i += 0x8000) out += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(out); };");

// ---- the sync layer, right after save() ----
R(`  if (!ok) toast('This browser blocked storage: the vault lives only until you close the page');
}`, `  if (!ok) toast('This browser blocked storage: the vault lives only until you close the page');
  push();
}

/* ---------- sync (server holds ciphertext only) ---------- */
// The secret gives three independent things: the AES key (PBKDF2 with the vault's own salt, as before), and, with a fixed
// salt, a vault id + an auth token for the server. The server stores the encrypted block and sha256(auth); it never sees the secret.
const API = location.protocol === 'file:' ? null : location.origin;
let SYNC = null, pushT = null, pulling = false, lastPull = 0;
async function syncIds(secret){
  const base = await crypto.subtle.importKey('raw', enc.encode(secret.normalize('NFKD').trim().toLowerCase()), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2', salt:enc.encode('ragnarok-vault-sync-v1'), iterations:250000, hash:'SHA-256'}, base, 512));
  return {id: hex(await crypto.subtle.digest('SHA-256', bits.slice(0, 32))), auth: hex(bits.slice(32))};
}
async function api(method, p, body, auth){
  if (!API) throw new Error('offline');
  const r = await fetch(API + p, {method, headers:Object.assign({'content-type':'application/json'}, auth ? {'x-vault-auth':auth} : {}), body:body ? JSON.stringify(body) : undefined});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || ('HTTP ' + r.status)), {status:r.status});
  return j;
}
// per-app keys: kid addresses the app's box on the server, the AES key encrypts it; both come from the app key alone
const appCrypto = {};
async function appKeys(appKey){
  if (appCrypto[appKey]) return appCrypto[appKey];
  const k = await crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', enc.encode('rgk-app-enc:' + appKey)), 'AES-GCM', false, ['encrypt','decrypt']);
  return appCrypto[appKey] = {kid: await sha('rgk-app-id:' + appKey), key: k};
}
async function appBoxes(){
  const out = [];
  for (const a of S.apps.filter(a => !a.revoked)){
    const {kid, key: k} = await appKeys(a.key);
    const mem = S.memories.filter(m => a.folders.includes(m.folder));
    const box = await seal(k, {v:1, app:a.name, halls:S.folders.filter(x => a.folders.includes(x.id)).map(x => ({id:x.id, name:x.name})),
      memories:mem.map(m => ({id:m.id, hall:m.folder, text:m.text, ts:m.ts})), self:S.self || '', updated:Date.now()});
    out.push({kid, box, ids:mem.map(m => m.id)});
  }
  return out;
}
function push(){
  if (!SYNC || !S || !API) return;
  clearTimeout(pushT);
  pushT = setTimeout(async () => {
    try {
      const raw = JSON.parse(store.get(KEY) || 'null') || {salt:b64(salt), ...(await seal(key, S))};
      await api('PUT', '/api/vault/' + SYNC.id, {salt:raw.salt, box:{iv:raw.iv, ct:raw.ct}, apps:await appBoxes()}, SYNC.auth);
      syncNote('Synced ' + new Date().toLocaleTimeString('en-GB', {hour:'2-digit', minute:'2-digit'}));
    } catch (e) { syncNote(e.status === 403 ? 'Sync refused: this key belongs to another vault on the server' : 'Not synced (offline). Saved on this device.'); }
  }, 700);
}
function syncNote(t){ syncNote.t = t; const el = document.getElementById('syncSt'); if (el) el.textContent = t; }
/** pull reads, Runestones and ravens written on the server into the local vault */
async function pull(){
  if (!SYNC || !S || !API || pulling) return;
  pulling = true;
  try {
    const d = await api('GET', '/api/vault/' + SYNC.id, null, SYNC.auth);
    const byKid = {};
    for (const a of S.apps) byKid[(await appKeys(a.key)).kid] = a;
    let changed = false;
    for (const r of d.reads || []){
      if (S.log.some(e => e.id === r.id)) continue;
      const a = byKid[r.kid], folders = [...new Set(r.ids.map(id => S.memories.find(m => m.id === id)?.folder).filter(Boolean))];
      S.log.push({id:r.id, ts:r.ts, app:a ? a.name : 'revoked app', kid:r.kid, folders, ids:r.ids, hash:r.hash, server:true}); changed = true;
    }
    S.log.sort((x, y) => y.ts - x.ts);
    for (const z of d.seals || []) if (!S.seals.some(x => x.id === z.id)){ S.seals.push({...z, server:true}); changed = true; }
    S.seals.sort((x, y) => y.ts - x.ts);
    const done = [];
    for (const rv of d.ravens || []){
      done.push(rv.id);
      const a = byKid[rv.kid]; if (!a) continue;
      try { const m = await open((await appKeys(a.key)).key, rv.box); if (S.inbox.some(x => x.id === rv.id)) continue;
        const hall = a.folders.includes(m.hall) ? m.hall : (a.folders[0] || 'personal');
        S.inbox.unshift({id:rv.id, from:a.name, folder:hall, text:String(m.text || '').slice(0, 4000), ts:rv.ts}); changed = true; } catch {}
    }
    if (done.length) await api('POST', '/api/vault/' + SYNC.id + '/ravens/ack', {ids:done}, SYNC.auth).catch(() => {});
    S.legacyServer = d.legacy;
    lastPull = Date.now();
    if (changed){ await save(); if ($('#vault').classList.contains('open')) render(); toast('New reads or ravens from your apps'); }
  } catch (e) { if (e.status === 404) push(); }
  finally { pulling = false; }
}
setInterval(() => { if (S && document.visibilityState === 'visible') pull(); }, 30000);
/** open a vault that lives on the server (new device): id + auth from the secret, then the salt, then the box */
async function openRemote(secret){
  const ids = await syncIds(secret);
  const d = await api('GET', '/api/vault/' + ids.id, null, ids.auth);
  const sl = unb64(d.salt), k = await deriveKey(secret, sl), st = await open(k, d.box);
  salt = sl; key = k; S = st; SYNC = ids;
  store.set(KEY, JSON.stringify({v:1, salt:d.salt, ...d.box})); writeMeta();
  pull();
}
async function legacyPackage(){
  const raw = crypto.getRandomValues(new Uint8Array(32)), k = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
  const lid = hex(crypto.getRandomValues(new Uint8Array(16)));
  const box = await seal(k, {v:1, heir:S.legacy.name, note:S.legacy.note, self:S.self || '', halls:S.folders.map(x => ({id:x.id, name:x.name})), memories:S.memories.map(m => ({hall:m.folder, text:m.text, ts:m.ts})), sealed:Date.now()});
  await api('PUT', '/api/vault/' + SYNC.id + '/legacy', {lid, days:S.legacy.days, box}, SYNC.auth);
  return location.origin + '/legacy#' + lid + '.' + b64(raw).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
}`);

// ---- Runestone verify: server reads are hashed as [id, ts, kid, ids] ----
R("const recomputed = await sha(JSON.stringify([entries[i].id, entries[i].ts, entries[i].app, entries[i].folders, entries[i].ids]));",
  "const E = entries[i], recomputed = await sha(JSON.stringify(E.kid ? [E.id, E.ts, E.kid, E.ids] : [E.id, E.ts, E.app, E.folders, E.ids]));");

// ---- create / unlock / rekey / remote open / legacy / erase ----
R(`      salt = crypto.getRandomValues(new Uint8Array(16)); key = await deriveKey(secret, salt); S = freshState(); gate.phrase = null;
      await save(); tab = 'memories'; render(); toast('Vault forged');`,
`      salt = crypto.getRandomValues(new Uint8Array(16)); key = await deriveKey(secret, salt); S = freshState(); gate.phrase = null;
      SYNC = await syncIds(secret);
      await save(); tab = 'memories'; render(); toast('Vault forged');`);
R(`      try { S = await open(k, raw); key = k; render(); toast('Vault open'); } catch { err('That key does not open this vault.'); }`,
`      try { S = await open(k, raw); key = k; SYNC = await syncIds($('#uk').value); render(); toast('Vault open'); pull().then(push); } catch { err('That key does not open this vault.'); }`);
R(`    if (f.id === 'rekeyF'){ salt = crypto.getRandomValues(new Uint8Array(16)); key = await deriveKey($('#nk').value, salt); await save(); toast('Vault re-encrypted with the new key'); f.reset(); }`,
`    if (f.id === 'rekeyF'){ const old = SYNC; salt = crypto.getRandomValues(new Uint8Array(16)); key = await deriveKey($('#nk').value, salt); SYNC = await syncIds($('#nk').value); await save();
      if (old && API) api('DELETE', '/api/vault/' + old.id, null, old.auth).catch(() => {});
      toast('Vault re-encrypted with the new key'); f.reset(); }
    if (f.id === 'remoteF'){ try { await openRemote($('#rk').value); tab = 'memories'; render(); toast('Vault opened from the server'); } catch (x) { err(x.status === 404 ? 'No vault on this server opens with that key.' : x.status === 403 ? 'That key does not open this vault.' : 'Could not reach the server.'); } }
    if (f.id === 'addAppF'){ const n = $('#an').value.trim().slice(0, 40); if (n){ S.apps.push({id:'app-' + uid(), name:n, key:'rgk_' + uid() + uid() + uid(), folders:[], revoked:false}); await save(); render(); toast(n + ' added: switch on the halls it may read'); } }`);
R(`    if (f.id === 'legF'){ S.legacy = {name:$('#ln').value.trim(), contact:$('#lc').value.trim(), days:+$('#ld').value || 180, note:$('#lt').value}; await save(); toast('Legacy saved'); }`,
`    if (f.id === 'legF'){ S.legacy = {name:$('#ln').value.trim(), contact:$('#lc').value.trim(), days:Math.min(3650, Math.max(30, +$('#ld').value || 180)), note:$('#lt').value, link:S.legacy.link || ''};
      if (SYNC && API){ try { S.legacy.link = await legacyPackage(); toast('Legacy sealed on the server'); } catch { toast('Saved here, but the server could not be reached'); } } else toast('Legacy saved');
      await save(); render(); }`);

// ---- UI: gate gets "open from another device"; apps get add-app + real connector; legacy shows the heir link; settings get server erase ----
R(`'<p class="note" id="gErr" role="alert"></p><p class="note">A wallet or passkey sign-in needs a hosted service; this vault uses a key only you`,
`'<form id="remoteF" class="card" style="margin-top:18px"><label class="kick2" for="rk">Already have a vault on another device?</label><input class="vin" id="rk" type="password" autocomplete="current-password" placeholder="Rune key or recovery phrase" style="width:100%" required><button class="vbtn alt" style="margin-top:10px">Open it here</button></form>' +
    '<p class="note" id="gErr" role="alert"></p><p class="note">A wallet or passkey sign-in needs a hosted service; this vault uses a key only you`);
R(`'<div class="card" style="margin-top:18px"><h3>Connect over MCP</h3><p class="note">Point your app at a local connector with its key. Tools: search, list halls, read memory, recent, suggest to Ravens, ask your AI self.</p>`,
`'<form id="addAppF" class="card" style="margin-top:18px"><label class="kick2" for="an">Add an app</label><div class="vrow" style="margin:6px 0 0"><input class="vin" id="an" maxlength="40" required placeholder="App name, e.g. Windsurf"><button class="vbtn alt">Add</button></div></form>' +
    '<div class="card" style="margin-top:18px"><h3>Connect over MCP</h3><p class="note">Add this to your app\\'s MCP config with that app\\'s key. Tools: search, list halls, read memory, recent, suggest to Ravens, ask your AI self. Every fetch is logged by the server in your Saga log; revoking the key stops it on its next request. <span id="syncSt">' + esc(syncNote.t || (SYNC ? 'Sync on' : '')) + '</span></p>`);
R(`const mcpConfig = a => JSON.stringify({mcpServers:{ragnarok:{command:'npx', args:['-y','ragnarok-vault-mcp'], env:{RAGNAROK_APP_KEY:a ? a.key : 'rgk_…'}}}}, null, 2);`,
`const mcpConfig = a => JSON.stringify({mcpServers:{ragnarok:{command:'npx', args:['-y','ragnarok-vault-mcp'], env:Object.assign({RAGNAROK_APP_KEY:a ? a.key : 'rgk_…'}, API && !/ragnarokforge\\.xyz$/.test(location.host) ? {RAGNAROK_URL:location.origin} : {})}}}, null, 2);`);
R(`<p class="note">Saved, encrypted, in your vault. Delivering it automatically needs a hosted service watching the timer.</p></form>';`,
`<p class="note">Saving seals a copy for your heir on the server, encrypted with a key that exists only in the link below. The server releases it after that many days without this vault being opened; opening the vault resets the timer.</p></form>' +
    (L.link ? '<div class="card" style="margin-top:12px"><h3>Heir link</h3><p class="note">Give this link to ' + esc(L.name || 'your heir') + ' now. Until the silence passes it only says the vault is sealed.</p><div class="code"><pre id="legLink" style="white-space:pre-wrap;word-break:break-all">' + esc(L.link) + '</pre><button data-act="copyLeg">Copy</button></div></div>' : '');`);
R(`    case 'backup': copy(store.get(KEY) || '', 'Encrypted backup copied'); break;`,
`    case 'backup': copy(store.get(KEY) || '', 'Encrypted backup copied'); break;
    case 'copyLeg': copy(S.legacy.link || '', 'Heir link copied'); break;
    case 'eraseServer': if (!SYNC) break; if (b.dataset.sure){ try { await api('DELETE', '/api/vault/' + SYNC.id, null, SYNC.auth); SYNC = null; toast('Erased from the server. This device keeps its copy until you forget it.'); render(); } catch { toast('Could not reach the server'); } } else { b.dataset.sure = 1; b.textContent = 'Press again to erase from the server'; } break;`);
R(`'<div class="card" style="margin-top:12px"><h3>What the server would see</h3>`,
`'<div class="card" style="margin-top:12px"><h3>Server copy</h3><p class="note">' + (SYNC ? 'Synced to this site as ciphertext, so the same key opens it on any device. Erasing removes the vault, app keys, reads, ravens and the legacy package from the server.' : 'Not synced from this device.') + '</p>' + (SYNC ? '<button class="vbtn alt sm" data-act="eraseServer">Erase from the server</button>' : '') + '</div>' +
    '<div class="card" style="margin-top:12px"><h3>What the server sees</h3>`);
// wording that was only true for the demo
s = s.replace("No reads yet. Open Apps and press Simulate read.", "No reads yet. Connect an app with its key, or press Simulate read in Apps.");
fs.writeFileSync(f, s);
console.log("vault sync patched");
