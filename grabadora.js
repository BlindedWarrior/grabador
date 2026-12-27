"use strict";
// Página para quien graba con una grabadora: convierte cada archivo a MP3 en el propio equipo y lo envía.
const $ = id => document.getElementById(id), ACUERDO = "2026-12-27", MIN_PARTE = 6, MAX_HORAS = 2;
const SITIOS = ["Sendero o campo", "Calle o ciudad", "Carretera", "Zona residencial", "Interior", "Varios sitios", "Otro"];
const mem = { leer(k) { try { return localStorage.getItem(k); } catch { return null; } }, poner(k, v) { try { localStorage.setItem(k, v); } catch { } } };
let avisoT;
function avisar(t) { $("aviso").textContent = t; $("aviso").hidden = false; clearTimeout(avisoT); avisoT = setTimeout(() => $("aviso").hidden = true, 7000); }
addEventListener("unhandledrejection", e => avisar("Algo falló: " + (e.reason?.message || "desconocido")));
function el(e, props = {}, ...hijos) { const x = Object.assign(document.createElement(e), props); x.append(...hijos); return x; }
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`, dos = x => String(x).padStart(2, "0");
$("sitios").append(...SITIOS.map(s => el("label", {}, el("input", { type: "radio", name: "sitio", value: s }), el("span", { textContent: s }))));

// ---------- lo pendiente queda en este equipo hasta que el receptor confirma cada parte
const abrir = new Promise((ok, mal) => { const r = indexedDB.open("grabadora", 1); r.onupgradeneeded = () => { r.result.createObjectStore("g", { keyPath: "id" }); r.result.createObjectStore("mp3", { keyPath: ["id", "n"] }); }; r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error); });
abrir.catch(() => avisar("Este navegador no deja guardar datos. Sal del modo privado."));
async function tx(tienda, modo, fn) { const x = (await abrir).transaction(tienda, modo), r = fn(x.objectStore(tienda)); return new Promise((ok, mal) => { x.oncomplete = () => ok(r.result); x.onerror = x.onabort = () => mal(x.error || new Error("almacenamiento")); }); }
const guardar = g => tx("g", "readwrite", s => s.put(g)), todas = () => tx("g", "readonly", s => s.getAll()), parte = (id, n) => tx("mp3", "readonly", s => s.get([id, n]));
const borrarMp3 = id => tx("mp3", "readwrite", s => s.delete(IDBKeyRange.bound([id, 0], [id, Infinity])));
async function quitar(id) { await borrarMp3(id); await tx("g", "readwrite", s => s.delete(id)); pintar(); }

// ---------- lectura del audio
const malo = t => Object.assign(new Error(t), { claro: true });
async function abrirWav(f) { // lee por trozos: un WAV largo no cabe en la memoria de un teléfono
  const ver = async (a, n) => new DataView(await f.slice(a, a + n).arrayBuffer()), tx4 = (v, p) => String.fromCharCode(v.getUint8(p), v.getUint8(p + 1), v.getUint8(p + 2), v.getUint8(p + 3));
  let p = 12, fmt, fecha = "";
  while (p + 8 <= f.size) {
    const h = await ver(p, 8), id = tx4(h, 0), n = h.getUint32(4, true);
    if (id === "fmt ") { const v = await ver(p + 8, Math.min(n, 40)); let t = v.getUint16(0, true); if (t === 0xFFFE && v.byteLength >= 26) t = v.getUint16(24, true); fmt = { t, canales: v.getUint16(2, true), hz: v.getUint32(4, true), paso: v.getUint16(12, true), bits: v.getUint16(14, true) }; }
    else if (id === "bext") { const s = new TextDecoder().decode(await f.slice(p + 8 + 320, p + 8 + 338).arrayBuffer()), m = /^(\d{4})\D(\d\d)\D(\d\d)(\d\d)\D(\d\d)\D(\d\d)$/.exec(s); if (m && +m[1] > 2000) fecha = new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]); }
    else if (id === "data") {
      if (!fmt || !fmt.canales || !((fmt.t === 1 && [16, 24, 32].includes(fmt.bits)) || (fmt.t === 3 && fmt.bits === 32)) || fmt.paso !== fmt.canales * fmt.bits / 8) throw malo("Este tipo de WAV no se puede leer.");
      const a = p + 8, bytes = Math.min(n && n !== 0xFFFFFFFF ? n : Infinity, f.size - a);
      return { ...fmt, fecha, total: Math.floor(bytes / fmt.paso), async leer(i, k) { // muestras en mono
        const v = await ver(a + i * fmt.paso, k * fmt.paso), y = new Float32Array(k), b = fmt.bits / 8, c = fmt.canales;
        for (let j = 0, q = 0; j < k; j++) { let s = 0; for (let m = 0; m < c; m++, q += b) s += fmt.t === 3 ? v.getFloat32(q, true) : b === 2 ? v.getInt16(q, true) / 32768 : b === 3 ? ((v.getUint8(q) | v.getUint16(q + 1, true) << 8) << 8 >> 8) / 8388608 : v.getInt32(q, true) / 2147483648; y[j] = s / c; }
        return y; } };
    }
    p += 8 + n + (n & 1);
  }
  throw malo("El archivo está incompleto.");
}
async function abrirOtro(f) { // MP3 o M4A: los abre el navegador, enteros
  if (f.size > 60e6) throw malo("Es demasiado grande para este formato. Usa el WAV original.");
  let b; try { b = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await f.arrayBuffer()); } catch { throw malo("Este archivo no se pudo abrir."); }
  const cs = Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i));
  return { t: 3, hz: 48000, total: b.length, fecha: "", canales: cs.length, bits: 0, async leer(i, k) { const y = new Float32Array(k); for (const c of cs) for (let j = 0; j < k; j++) y[j] += c[i + j] / cs.length; return y; } };
}
function reductor(d) { // 88,2/96/176,4/192 kHz: filtra y toma una de cada d muestras
  if (d === 1) return y => y;
  const N = 48 * d + 1, h = new Float32Array(N); let suma = 0, cola = new Float32Array(N - 1);
  for (let i = 0; i < N; i++) { const x = i - (N - 1) / 2, fc = .45 / d; h[i] = (x ? Math.sin(2 * Math.PI * fc * x) / (Math.PI * x) : 2 * fc) * (.42 - .5 * Math.cos(2 * Math.PI * i / (N - 1)) + .08 * Math.cos(4 * Math.PI * i / (N - 1))); suma += h[i]; }
  return y => { const z = new Float32Array(cola.length + y.length); z.set(cola); z.set(y, cola.length); const o = new Float32Array(y.length / d);
    for (let k = 0; k < o.length; k++) { let s = 0; for (let i = 0, q = k * d; i < N; i++) s += z[q + i] * h[i]; o[k] = s / suma; } cola = z.slice(z.length - cola.length); return o; };
}
function id3(datos) { // igual que en app.js: los datos viajan dentro del MP3 (etiqueta "dronehawk")
  const u16 = s => { const b = new Uint8Array(2 + s.length * 2), v = new DataView(b.buffer); v.setUint16(0, 0xFFFE); for (let i = 0; i < s.length; i++) v.setUint16(2 + i * 2, s.charCodeAt(i), true); return b; };
  const x = new Blob([new Uint8Array([1]), u16("dronehawk\0"), u16(JSON.stringify(datos))]), n = x.size, m = n + 10;
  return new Blob([new Uint8Array([73, 68, 51, 3, 0, 0, m >> 21 & 127, m >> 14 & 127, m >> 7 & 127, m & 127, 84, 88, 88, 88, n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255, 0, 0]), x]);
}
async function convertir(f, g, avance) {
  const c = String.fromCharCode(...new Uint8Array(await f.slice(0, 12).arrayBuffer())), a = /^(RIFF|RF64)....WAVE/s.test(c) ? await abrirWav(f) : await abrirOtro(f);
  const d = a.hz > 48000 ? Math.round(a.hz / (a.hz % 44100 ? 48000 : 44100)) : 1, hz = a.hz / d, seg = a.total / a.hz;
  if (![32000, 44100, 48000].includes(hz)) throw malo(`Está a ${a.hz} Hz. Usa 44.1 o 48 kHz.`);
  if (seg < 5) throw malo("Dura menos de 5 segundos.");
  if (seg > MAX_HORAS * 3600) throw malo(`Dura más de ${MAX_HORAS} horas. Divídela.`);
  const bloque = 10 * a.hz; let pico = 0, suma = 0, sat = 0, k = 1;
  for (let p = 0; p < a.total; p += bloque) { for (const v of await a.leer(p, Math.min(bloque, a.total - p))) { const x = Math.abs(v); if (x > pico) pico = x; if (x >= .999) sat++; suma += v * v; } avance(.2 * p / a.total); }
  if (!pico) throw malo("No tiene sonido.");
  if (pico > 1) k = .95 / pico; // WAV de 32 bits flotantes: puede pasar de 0 dB sin estar dañado
  const db = x => Math.round(200 * Math.log10(Math.max(x, 1e-6))) / 10, cuando = a.fecha || new Date(f.lastModified), por = MIN_PARTE * 60 * a.hz, n = Math.ceil(a.total / por);
  Object.assign(g.datos, { fecha: cuando.toISOString(), segundos: Math.round(seg * 10) / 10, hz, original: `${a.hz} Hz, ${a.bits || "?"} bits, ${a.canales} canales`, pico_db: db(pico), rms_db: db(Math.sqrt(suma / a.total)), saturado_pct: k < 1 ? 0 : Math.round(1e4 * sat / a.total) / 100, ...(k < 1 ? { ganancia: +k.toFixed(6) } : {}) });
  const limpio = s => (s || "").normalize("NFC").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 40);
  const base = [`${cuando.getFullYear()}-${dos(cuando.getMonth() + 1)}-${dos(cuando.getDate())}`, dos(cuando.getHours()) + dos(cuando.getMinutes()), { dron: "dron", fondo: "ambiente", mezcla: "por-revisar" }[g.datos.contenido], limpio(g.datos.colaborador), limpio(g.archivo.replace(/\.\w+$/, "")), g.id.slice(0, 4)].filter(Boolean).join("_");
  const w = new Worker("mp3.js"), pedir = (m, t) => new Promise((ok, mal) => { w.onmessage = ({ data: r }) => r.error ? mal(malo("No se pudo convertir a MP3.")) : ok(r); w.onerror = () => mal(malo("No se pudo convertir a MP3.")); w.postMessage(m, t); });
  g.nombres = [];
  try {
    const baja = reductor(d);
    for (let i = 0; i < n; i++) {
      await pedir({ nuevo: hz }); const fin = Math.min(a.total, (i + 1) * por);
      for (let p = i * por; p < fin; p += bloque) {
        const y = baja(await a.leer(p, Math.floor(Math.min(bloque, fin - p) / d) * d)), x = new Int16Array(y.length);
        for (let j = 0; j < y.length; j++) x[j] = Math.max(-32768, Math.min(32767, Math.round(y[j] * k * 32768)));
        await pedir({ pcm: x.buffer }, [x.buffer]); avance(.2 + .8 * p / a.total);
      }
      const { mp3 } = await pedir({ fin: true });
      g.nombres.push(`${base}${n > 1 ? `_parte${i + 1}de${n}` : ""}.mp3`);
      const b = await new Blob([id3({ ...g.datos, id: g.id, parte: i + 1, partes: n }), mp3]).arrayBuffer();
      await tx("mp3", "readwrite", s => s.put({ id: g.id, n: i, b }));
    }
  } finally { w.terminate(); }
}

// ---------- formulario
let elegidos = [], convirtiendo = null;
$("elegir").onclick = () => $("archivos").click(); $("elegir-carpeta").onclick = () => $("carpeta").click();
$("elegir-carpeta").hidden = !("webkitdirectory" in document.createElement("input")) || matchMedia("(hover:none)").matches;
for (const id of ["archivos", "carpeta"]) $(id).onchange = () => { const fs = [...$(id).files]; $(id).value = ""; recibir(fs); };
const rutas = new WeakMap(), ruta = f => rutas.get(f) || f.webkitRelativePath || f.name, huella = f => `${ruta(f)}|${f.size}|${f.lastModified}`;
async function desplegar(e, r = "") { // archivos y carpetas arrastrados
  if (e.isFile) { const f = await new Promise((ok, mal) => e.file(ok, mal)); rutas.set(f, r + f.name); return [f]; }
  const lector = e.createReader(), fs = []; for (let t; (t = await new Promise((ok, mal) => lector.readEntries(ok, mal))).length;) for (const x of t) fs.push(...await desplegar(x, r + e.name + "/")); return fs;
}
addEventListener("dragover", e => { e.preventDefault(); document.body.classList.add("encima"); });
addEventListener("dragleave", e => { if (!e.relatedTarget) document.body.classList.remove("encima"); });
addEventListener("drop", e => { e.preventDefault(); document.body.classList.remove("encima"); convirtiendo ? avisar("Espera a que termine el archivo anterior.") : Promise.all([...e.dataTransfer.items].map(i => i.webkitGetAsEntry?.()).filter(Boolean).map(x => desplegar(x))).then(x => recibir(x.flat()), () => avisar("No se pudo leer la carpeta.")); });
async function recibir(fs) {
  if (!fs.length) return;
  const audio = fs.filter(f => /\.(wav|bwf|mp3|m4a)$/i.test(f.name) && !f.name.startsWith(".")), ya = new Set((await todas()).filter(g => g.estado !== "error").map(g => g.huella)); // "._" son restos que deja el Mac en las tarjetas
  elegidos = audio.filter(f => !ya.has(huella(f))).sort((a, b) => ruta(a).localeCompare(ruta(b), "es", { numeric: true }));
  if (!elegidos.length) return avisar(audio.length ? "Esos audios ya están en la lista." : "Ahí no hay archivos WAV, MP3 ni M4A.");
  const repetidas = audio.length - elegidos.length, gb = elegidos.reduce((a, f) => a + f.size, 0) / 1e9;
  $("elegidos").textContent = `${elegidos.length === 1 ? elegidos[0].name : elegidos.length + " audios"}, ${gb < 1 ? Math.max(1, Math.round(gb * 1000)) + " MB" : gb.toFixed(1) + " GB"}.${repetidas ? ` Hay ${repetidas} que ya están en la lista y no se repiten.` : ""}${elegidos.length > 1 ? " Contesta una sola vez para todos. Si son muy distintos, súbelos por grupos." : ""}`;
  $("voces").checked = false; $("notas").value = ""; for (const r of document.querySelectorAll("[type=radio]")) r.checked = false; $("bloque-dron").hidden = true; mostrar(true);
}
function mostrar(si) { $("f").hidden = !si; $("soltar").hidden = si; document.querySelectorAll(".falta").forEach(x => x.remove()); scrollTo(0, 0); }
$("cancelar").onclick = () => { elegidos = []; mostrar(false); };
$("f").oninput = e => { $("bloque-dron").hidden = $("f").contenido.value !== "dron"; const c = e.target.closest("fieldset,.marca") || e.target; if (c.nextElementSibling?.className === "falta") c.nextElementSibling.remove(); };
$("f").onsubmit = async e => {
  e.preventDefault(); if ($("enviar").disabled || !elegidos.length) return;
  const f = $("f"), v = id => $(id).value.trim(), dron = f.contenido.value === "dron";
  document.querySelectorAll(".falta").forEach(x => x.remove());
  const faltan = [[!v("nombre"), "nombre", "Escribe tu nombre."], [!v("equipo"), "equipo", "Escribe la marca y el modelo."], [!f.contenido.value, "q-dron", "Elige sí o no."], [dron && !v("dron"), "dron", "Escribe qué dron es."],
    [!f.sitio.value, "q-sitio", "Elige dónde fue."], [!$("voces").checked, "q-voces", "Márcalo si es así. Si se entiende a alguien, no la envíes."], [!$("acepto").checked, "q-acepto", "Falta marcar que aceptas."]].filter(x => x[0]);
  for (const [, id, t] of faltan) $(id).after(el("p", { className: "falta", textContent: t }));
  if (faltan.length) return $(faltan[0][1]).scrollIntoView({ block: "center" });
  const previo = JSON.parse(mem.leer("grabadora") || "{}"), permiso = previo.nombre === v("nombre") && previo.permiso?.startsWith(ACUERDO) ? previo.permiso : `${ACUERDO}, ${v("nombre")} aceptó el uso comercial para entrenar el detector, ${new Date().toISOString()}`;
  mem.poner("grabadora", JSON.stringify({ nombre: v("nombre"), equipo: v("equipo"), permiso }));
  const datos = { contenido: f.contenido.value, sitio: f.sitio.value, colaborador: v("nombre"), equipo: v("equipo"), notas: v("notas"), ...(dron ? { dron: v("dron"), distancia_m: v("distancia") } : {}), sin_voces: true, origen: "grabadora", consentimiento: permiso, navegador: navigator.userAgent }, lote = elegidos;
  elegidos = []; mostrar(false); $("elegir").disabled = true;
  try {
    for (const g of (await todas()).filter(g => g.estado === "error" && lote.some(a => huella(a) === g.huella))) await quitar(g.id); // se vuelven a intentar
    for (const [i, a] of lote.entries()) {
      const g = { id: crypto.randomUUID(), creada: Date.now(), estado: "pendiente", archivo: a.name, huella: huella(a), enviadas: 0, datos: { ...datos, archivo: ruta(a) } };
      convirtiendo = { nombre: a.name, de: `${i + 1} de ${lote.length}`, x: 0 }; pintar();
      try { await convertir(a, g, x => { convirtiendo.x = x; const p = $("avance"); if (p) p.value = x; }); }
      catch (x) { await borrarMp3(g.id).catch(() => { }); g.estado = "error"; g.error = x.claro ? x.message : "No se pudo leer o guardar. Comprueba que la grabadora siga conectada y que haya espacio."; }
      await guardar(g); enviar();
    }
  } finally { convirtiendo = null; $("elegir").disabled = false; pintar(); }
};
addEventListener("beforeunload", e => { if (convirtiendo) e.preventDefault(); });

// ---------- envío y lista
let ocupado = false, otra = false, reintento, nota = "";
async function enviar() {
  if (!Envio.codigo) return pintar();
  if (ocupado) { otra = true; return; }
  ocupado = true; clearTimeout(reintento); nota = "";
  const trabajo = async () => {
    do {
      otra = false;
      for (const g of (await todas()).filter(g => g.estado === "pendiente")) {
        try {
          for (; g.enviadas < g.nombres.length; g.enviadas++, await guardar(g)) { pintar(); await Envio.mandar(g.id, g.enviadas + 1, g.nombres[g.enviadas], `${g.datos.colaborador}, ${g.datos.equipo}`, (await parte(g.id, g.enviadas)).b); }
          g.estado = "enviada";
        } catch (e) { if (!e.definitivo) throw e; g.estado = "error"; g.error = e.motivo; }
        await guardar(g); if (g.estado === "enviada") await borrarMp3(g.id); pintar();
      }
    } while (otra);
  };
  try { await (navigator.locks ? navigator.locks.request("envio-grabadora", { ifAvailable: true }, l => l && trabajo()) : trabajo()); }
  catch (e) { nota = e.motivo || "No se pudo enviar todavía."; reintento = setTimeout(enviar, e.message === "lleno" ? 36e5 : 30000); }
  finally { ocupado = false; pintar(); }
}
const listos = new Map();
async function compartir(g) { // si el enlace vino sin receptor, se envía a mano
  const fs = listos.get(g.id);
  if (navigator.canShare?.({ files: fs })) { try { await navigator.share({ files: fs }); } catch { return; } }
  else for (const f of fs) { const a = el("a", { href: URL.createObjectURL(f), download: f.name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
  g.estado = "enviada"; g.aMano = true; await guardar(g); pintar();
}
let vez = 0;
async function pintar() {
  const v = ++vez; let gs; try { gs = (await todas()).sort((a, b) => b.creada - a.creada); } catch { return; }
  if (v !== vez) return;
  $("bloque-lista").hidden = !gs.length && !convirtiendo; { const n = e => gs.filter(g => g.estado === e).length, x = [`${n("enviada")} enviadas`, n("pendiente") && `${n("pendiente")} por enviar`, n("error") && `${n("error")} con problemas`].filter(Boolean).join(", "); $("red").textContent = [gs.length > 1 ? x + "." : "", nota].filter(Boolean).join(" "); }
  const orden = { error: 0, pendiente: 1, enviada: 2 }; gs.sort((a, b) => orden[a.estado] - orden[b.estado]); const mas = gs.length - 40; gs = gs.slice(0, 40);
  const filas = gs.map(g => {
    const n = g.nombres?.length || 0, va = g.estado === "pendiente", a = el("div", { className: "acciones" });
    const li = el("li", {}, el("div", { className: "fila" }, el("span", { textContent: `${g.archivo}${g.datos.segundos ? ", " + mmss(g.datos.segundos) : ""}` }),
      el("span", { className: "estado " + ({ enviada: "ok", error: "mal" }[g.estado] || ""), textContent: g.estado === "enviada" ? "Enviada" : g.estado === "error" ? "No se envió" : ocupado ? (n > 1 ? `Enviando ${g.enviadas + 1} de ${n}` : "Enviando") : "Por enviar" })));
    if (g.error) li.append(el("div", { className: "nota", textContent: g.error }));
    if (g.datos.saturado_pct > .1) li.append(el("div", { className: "nota", textContent: "El sonido saturó en algunos momentos. La próxima vez, baja un poco el nivel." }));
    if (va && !Envio.codigo) {
      const b = el("button", { className: "chico principal", textContent: "Enviar", onclick: () => compartir(g) });
      if (!listos.has(g.id)) { b.disabled = true; Promise.all(g.nombres.map((_, i) => parte(g.id, i))).then(ps => { listos.set(g.id, ps.map((p, i) => new File([p.b], g.nombres[i], { type: "audio/mpeg" }))); b.disabled = false; }); }
      a.append(b);
    }
    if (g.estado === "error" || g.aMano || (va && !ocupado)) a.append(el("button", { className: "chico", textContent: va ? "Descartar" : "Quitar de la lista", onclick: () => quitar(g.id) }));
    li.append(a); return li;
  });
  if (convirtiendo) filas.unshift(el("li", {}, el("div", { className: "fila" }, el("span", { textContent: convirtiendo.nombre }), el("span", { className: "estado", textContent: "Preparando " + convirtiendo.de })), el("progress", { id: "avance", max: 1, value: convirtiendo.x, ariaLabel: "Preparando" }), el("div", { className: "nota", textContent: "No cierres la página ni desconectes la grabadora." })));
  if (mas > 0) filas.push(el("li", { className: "nota", textContent: `Y ${mas} más.` }));
  $("lista").replaceChildren(...filas);
}
const previo = JSON.parse(mem.leer("grabadora") || "{}");
$("nombre").value = previo.nombre || ""; $("equipo").value = previo.equipo || "";
if (previo.permiso?.startsWith(ACUERDO)) $("acepto").checked = true;
addEventListener("online", enviar); document.addEventListener("visibilitychange", () => { if (!document.hidden) enviar(); });
navigator.storage?.persist?.().catch(() => { }); navigator.serviceWorker?.register("sw.js").catch(() => { });
enviar(); pintar();
