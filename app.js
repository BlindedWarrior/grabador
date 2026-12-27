"use strict";
const $ = id => document.getElementById(id);
const PARTE = 256 * 1024, ENVIO = 16, CABECERA = 44, VERSION_ACUERDO = "2026-12-27", ESPERA = "amigo" in document.documentElement.dataset ? 5 : 15;
const SONIDOS = ["Tráfico", "Personas lejos", "Pájaros o insectos", "Agua", "Lluvia", "Avión", "Helicóptero", "Motor o maquinaria", "Aire acondicionado", "Música"];
const MOVIL = "movil" in document.documentElement.dataset; // versión para iPhone: sin servidor, comparte a Drive
const AMIGO = "amigo" in document.documentElement.dataset; // página de un botón para quien graba sus propios drones
const DIRECTO = AMIGO && typeof Envio === "object" && !!Envio.codigo; // el enlace trae a dónde enviar: no hace falta compartir a mano
const mem = { leer(k) { try { return localStorage.getItem(k); } catch { return null; } }, poner(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { } } };

// ---------- pantallas
addEventListener("error", e => avisar("Error: " + (e.message || "desconocido")));
addEventListener("unhandledrejection", e => avisar("Error: " + (e.reason?.message || e.reason || "desconocido")));
let avisoT;
function avisar(t) {
  if (document.hidden) return document.addEventListener("visibilitychange", () => avisar(t), { once: true }); // con la pantalla apagada nadie lo vería
  $("aviso").textContent = t; $("aviso").hidden = false; clearTimeout(avisoT); avisoT = setTimeout(() => $("aviso").hidden = true, 6000); }
function ver(v) {
  if (AMIGO && (v === "inicio" || v === "datos")) v = "amigo";
  for (const s of document.querySelectorAll("main>section")) s.hidden = s.id !== "v-" + v;
  scrollTo(0, 0);
  if (v !== "revisar") { $("audio").pause(); if ($("audio").src) { URL.revokeObjectURL($("audio").src); $("audio").removeAttribute("src"); $("audio").load(); } }
}
function confirmar(texto, si) {
  const antes = document.querySelector("main>section:not([hidden])").id.slice(2);
  $("c-texto").textContent = texto; $("c-si").textContent = si; ver("confirmar");
  return new Promise(r => { $("c-si").onclick = () => { ver(antes); r(true); }; $("c-no").onclick = () => { ver(antes); r(false); }; });
}
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

// ---------- almacenamiento en el teléfono
const abrir = new Promise((ok, mal) => {
  const r = indexedDB.open("grabador", 1);
  r.onupgradeneeded = () => { r.result.createObjectStore("grab", { keyPath: "id" }); r.result.createObjectStore("partes", { keyPath: ["id", "n"] }); };
  r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error);
});
async function tx(tienda, modo, fn) {
  const t = (await abrir).transaction(tienda, modo), r = fn(t.objectStore(tienda));
  return new Promise((ok, mal) => { t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => mal(t.error || new Error("almacenamiento")); });
}
const rango = id => IDBKeyRange.bound([id, 0], [id, Infinity]);
const guardar = g => tx("grab", "readwrite", s => s.put(g));
const obtener = id => tx("grab", "readonly", s => s.get(id));
const todas = () => tx("grab", "readonly", s => s.getAll());
const guardarParte = (id, n, b) => tx("partes", "readwrite", s => s.put({ id, n, b }));
const partes = (id, a = 0, z = Infinity) => tx("partes", "readonly", s => s.getAll(IDBKeyRange.bound([id, a], [id, z])));
const borrarPartes = id => tx("partes", "readwrite", s => s.delete(rango(id)));
async function borrar(id) { await borrarPartes(id); await tx("grab", "readwrite", s => s.delete(id)); }

function cabecera(pcm, hz) {
  const v = new DataView(new ArrayBuffer(CABECERA)), t = (p, s) => [...s].forEach((c, i) => v.setUint8(p + i, c.charCodeAt(0)));
  t(0, "RIFF"); v.setUint32(4, 36 + pcm, true); t(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, hz, true); v.setUint32(28, hz * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); t(36, "data"); v.setUint32(40, pcm, true);
  return v.buffer;
}
// Una grabación es: cabecera WAV (solo si se grabó aquí) + partes de tamaño fijo.
const inicio = g => g.archivo ? [] : [cabecera(g.bytes - CABECERA, g.hz)];
const esM4a = g => g.archivo && /\.(m4a|mp4)$/i.test(g.datos.archivo), tipo = g => esM4a(g) ? "audio/mp4" : "audio/wav";
async function comoWav(g) { return new Blob([...inicio(g), ...(await partes(g.id)).map(p => p.b)], { type: tipo(g) }); }
async function trozo(g, desde) {
  const h = g.archivo ? 0 : CABECERA;
  if (desde < h) return new Blob([...inicio(g), ...(await partes(g.id, 0, ENVIO - 1)).map(p => p.b)]).slice(desde).arrayBuffer();
  const n = Math.floor((desde - h) / PARTE);
  return new Blob((await partes(g.id, n, n + ENVIO - 1)).map(p => p.b)).slice(desde - h - n * PARTE).arrayBuffer();
}

// ---------- servidor
let codigo = mem.leer("codigo"), persona = JSON.parse(mem.leer("persona") || "null");
async function api(ruta, op = {}) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), 90000);
  try {
    const r = await fetch("/api/" + ruta, { ...op, signal: c.signal, headers: { Authorization: "Bearer " + codigo, ...op.headers } });
    let d; try { d = await r.json(); } catch { throw Object.assign(new Error("El servidor no responde."), { red: true }); }
    if (!r.ok) throw Object.assign(new Error(d.error || "Error del servidor."), { estado: r.status, datos: d, red: r.status >= 500 || r.status === 429 });
    return d;
  } catch (e) { if (e.estado === undefined) e.red = true; throw e; } finally { clearTimeout(t); }
}
const conCandado = (n, fn) => navigator.locks ? navigator.locks.request(n, { ifAvailable: true }, l => l ? fn() : undefined) : fn();

let enviando = false, otraVez = false, reintento, progreso = {};
async function enviarPendientes() {
  if (MOVIL) return prepararPendientes();
  if (!codigo) return;
  if (enviando) { otraVez = true; return; }
  enviando = true; clearTimeout(reintento);
  let fallo = "";
  try {
    await conCandado("envio", async () => {
      do {
        otraVez = false;
        for (const g of (await todas()).filter(g => g.estado === "pendiente")) {
          try { await enviar(g); }
          catch (e) {
            if (e.red) throw e;
            if (e.estado === 401) throw e;
            g.estado = "error"; g.error = e.message; await guardar(g); await pintar();
          }
        }
      } while (otraVez);
    });
  } catch (e) {
    fallo = e.estado === 401 ? "Tu código ya no funciona. Pide otro; tus grabaciones siguen en el teléfono."
      : e.estado ? e.message : "Sin conexión con el servidor. Las grabaciones siguen en el teléfono y se envían cuando vuelvas a abrir la app con señal.";
    if (e.red) reintento = setTimeout(enviarPendientes, 30000);
  } finally { enviando = false; progreso = {}; $("red").textContent = fallo; await pintar(); }
}
async function enviar(g) {
  let r = await api("grabaciones", { method: "POST", body: JSON.stringify({ id: g.id, bytes: g.bytes, datos: g.datos }) }), saltos = 0;
  while (r.estado === "subiendo") {
    progreso[g.id] = r.recibidos / g.bytes; pintarProgreso(g.id);
    const b = await trozo(g, r.recibidos);
    if (!b.byteLength) throw Object.assign(new Error("Falta una parte del audio en el teléfono."), { estado: 0 });
    const h = [...new Uint8Array(await crypto.subtle.digest("SHA-256", b))].map(x => x.toString(16).padStart(2, "0")).join("");
    try { r = await api(`grabaciones/${g.id}/partes?desde=${r.recibidos}`, { method: "PUT", body: b, headers: { "X-Sha256": h, "Content-Type": "application/octet-stream" } }); }
    catch (e) { if (e.estado === 409 && e.datos.recibidos !== undefined && saltos++ < 5) r = { recibidos: e.datos.recibidos, estado: "subiendo" }; else throw e; }
  }
  // el servidor confirmó que tiene el audio completo: ahora sí se libera el teléfono
  g.estado = r.estado; await guardar(g); await borrarPartes(g.id); delete progreso[g.id]; await pintar();
}
async function actualizarEstados() {
  if (MOVIL) return;
  try {
    const m = new Map((await api("grabaciones")).map(x => [x.id, x]));
    for (const g of await todas()) {
      const s = m.get(g.id);
      if (!["recibida", "aprobada", "rechazada"].includes(g.estado) || !s || s.estado === "subiendo" || (s.estado === g.estado && s.nota === g.nota)) continue;
      g.estado = s.estado; g.nota = s.nota; await guardar(g);
    }
    await pintar();
  } catch { }
}

// ---------- lista
const ESTADOS = { revisar: "Falta escucharla", pendiente: "Por enviar", error: "No se pudo enviar", recibida: "Enviada", aprobada: "Aprobada", rechazada: "Rechazada", lista: "Lista para Drive", compartida: "Compartida" };
if (MOVIL) Object.assign(ESTADOS, { pendiente: "Convirtiendo", error: "No se pudo convertir" });
if (AMIGO) Object.assign(ESTADOS, { lista: DIRECTO ? "Por enviar" : "Falta enviarla", compartida: "Enviada" });
function el(t, props = {}, ...hijos) { const e = Object.assign(document.createElement(t), props); e.append(...hijos); return e; }
let vezPintar = 0;
async function pintar() {
  const vez = ++vezPintar, gs = (await todas()).filter(g => g.estado !== "grabando").sort((a, b) => b.creada - a.creada);
  if (vez !== vezPintar) return;
  $("lista").replaceChildren(...(gs.length ? gs.map(g => {
    const boton = (t, f, c = "") => el("button", { className: "chico " + c, textContent: t, onclick: f });
    const li = el("li", {}, el("div", { className: "fila" },
      el("span", { textContent: `${AMIGO ? "Dron " + g.datos.dron : `${g.datos.contenido === "dron" ? "Dron" : "Ambiente"}, ${g.datos.sitio.toLowerCase()}`}${g.segundos ? ", " + mmss(g.segundos) : ""}` }),
      el("span", { className: "estado " + ({ aprobada: "ok", recibida: "ok", compartida: "ok", rechazada: "mal", error: "mal" }[g.estado] || ""), textContent: mandando && g.estado === "lista" ? "Enviando" : ESTADOS[g.estado] })),
      el("div", { className: "nota", textContent: new Date(g.creada).toLocaleString("es", { dateStyle: "medium", timeStyle: "short" }) + (g.datos.lugar ? " · " + g.datos.lugar : "") }));
    if (g.error || g.nota) li.append(el("div", { className: "nota", textContent: g.error || g.nota }));
    if (AMIGO && g.datos.interrumpida) li.append(el("div", { className: "estado mal", textContent: `Se cortó a los ${mmss(g.segundos)}. ${g.datos.interrumpida} Lo grabado hasta ahí está guardado.` }));
    if (progreso[g.id] !== undefined) li.append(el("progress", { id: "p-" + g.id, max: 1, value: progreso[g.id], ariaLabel: "Envío" }));
    const a = el("div", { className: "acciones" });
    if (g.estado === "revisar") a.append(boton("Escuchar y enviar", () => revisar(g)));
    if (g.estado === "error") a.append(boton("Reintentar", async () => { g.estado = "pendiente"; delete g.error; await guardar(g); await pintar(); enviarPendientes(); }));
    if (["lista", "compartida"].includes(g.estado) && !g.directo && !(DIRECTO && g.estado === "lista")) {
      const b = boton(g.estado === "lista" ? (AMIGO ? "Enviar" : "Guardar en Drive") : AMIGO ? "Enviar otra vez" : "Compartir otra vez", () => compartir(g), g.estado === "lista" ? "principal" : "");
      // el iPhone exige compartir en el mismo toque: los archivos tienen que estar ya en memoria
      if (!listos.has(g.id)) { b.disabled = true; cargarMp3(g).then(() => b.disabled = false, () => avisar("No se pudo abrir el MP3.")); }
      a.append(b);
      if (g.estado === "compartida") li.append(el("div", { className: "nota", textContent: AMIGO ? "Confirma que llegó antes de borrarla de aquí." : "Comprueba en Drive que llegó antes de borrarla de aquí." }));
    }
    if (!AMIGO && ["revisar", "pendiente", "error", ...(MOVIL ? ["lista", "compartida"] : [])].includes(g.estado)) a.append(boton(MOVIL ? "Original" : "Guardar copia", () => copia(g)));
    if (["pendiente", "error", "lista", "compartida"].includes(g.estado) && !(mandando && g.estado === "lista") && progreso[g.id] === undefined) a.append(boton(MOVIL ? "Borrar del teléfono" : "Descartar", () => descartar(g), "rojo"));
    if (g.estado === "recibida") a.append(boton("Retirar", () => retirar(g), "rojo"));
    if (["aprobada", "rechazada"].includes(g.estado)) a.append(boton("Quitar de la lista", async () => { await borrar(g.id); pintar(); }));
    li.append(a); return li;
  }) : [el("li", { className: "nota", textContent: "Aún no hay ninguna. La primera puede ser corta, para probar." })]));
}
function pintarProgreso(id) { const p = $("p-" + id); p ? p.value = progreso[id] : pintar(); }
async function copia(g) {
  const f = new File([await comoWav(g)], `dronehawk_${g.id.slice(0, 8)}.${esM4a(g) ? "m4a" : "wav"}`, { type: tipo(g) });
  if (navigator.canShare?.({ files: [f] })) {
    try { return await navigator.share({ files: [f] }); } catch (e) { if (e.name === "AbortError") return; }
  }
  const a = el("a", { href: URL.createObjectURL(f), download: f.name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
async function descartar(g) {
  if (!await confirmar("¿Descartar esta grabación? No se puede recuperar.", "Sí, descartar")) return false;
  if (g.estado !== "revisar" && !MOVIL) { try { await api("grabaciones/" + g.id, { method: "DELETE" }); } catch { } } // por si una parte ya se envió
  await borrarPartes(g.id + "/mp3"); listos.delete(g.id); await borrar(g.id); await pintar(); return true;
}
async function retirar(g) {
  if (!await confirmar("¿Retirar esta grabación? Se borra del servidor.", "Sí, retirar")) return;
  try { await api("grabaciones/" + g.id, { method: "DELETE" }); }
  catch (e) { if (e.estado !== 404) return avisar(e.red ? "Necesitas señal para retirarla." : e.message); }
  await borrar(g.id); pintar();
}

// ---------- versión iPhone: MP3 con los datos dentro, para compartir a Drive
const listos = new Map(), MIN_PARTE = 6;
let preparando = false;
async function prepararPendientes() {
  if (preparando) return; preparando = true;
  try {
    for (let g; g = (await todas()).find(g => g.estado === "pendiente");) {
      try { await preparar(g); g.estado = "lista"; } catch (e) { g.estado = "error"; g.error = e.message; }
      delete progreso[g.id]; await guardar(g); await pintar();
    }
  } finally { preparando = false; }
  if (DIRECTO) enviarDirecto();
}
let mandando = false, otroEnvio = false;
async function enviarDirecto() {
  if (mandando) { otroEnvio = true; return; }
  mandando = true; clearTimeout(reintento); $("a-red").textContent = "";
  try {
    await conCandado("envio-directo", async () => {
      do {
        otroEnvio = false;
        for (const g of (await todas()).filter(g => g.estado === "lista")) {
          await pintar(); const ps = await partes(g.id + "/mp3");
          try { for (g.enviadas ??= 0; g.enviadas < ps.length; g.enviadas++, await guardar(g)) await Envio.mandar(g.id, g.enviadas + 1, g.mp3[g.enviadas], g.datos.equipo, ps[g.enviadas].b); g.estado = "compartida"; g.directo = true; }
          catch (e) { if (!e.definitivo) throw e; g.estado = "error"; g.error = e.motivo; }
          if (!await obtener(g.id)) continue; // la borraron mientras se enviaba
          await guardar(g); if (g.directo) { await borrarPartes(g.id); await borrarPartes(g.id + "/mp3"); listos.delete(g.id); }
        }
      } while (otroEnvio);
    });
  } catch (e) { $("a-red").textContent = e.motivo || "No se pudo enviar todavía."; reintento = setTimeout(enviarDirecto, e.message === "lleno" ? 36e5 : 30000); }
  finally { mandando = false; await pintar(); }
}
async function preparar(g) {
  const w = new Worker("mp3.js"), pedir = (m, t) => new Promise((ok, mal) => { w.onmessage = ({ data: d }) => d.error ? mal(new Error("No se pudo convertir a MP3.")) : ok(d); w.onerror = () => mal(new Error("No se pudo convertir a MP3.")); w.postMessage(m, t); });
  const avance = x => { progreso[g.id] = x; pintarProgreso(g.id); };
  try {
    avance(0);
    let hz = g.hz, total, leer;
    if (g.archivo) {
      let b; hz = 48000;
      try { b = await new OfflineAudioContext(1, 1, hz).decodeAudioData(await (await comoWav(g)).arrayBuffer()); } catch { throw new Error("El teléfono no pudo abrir este audio."); }
      total = b.length; g.segundos = b.duration;
      const cs = Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i));
      let pico = 0; for (let i = 0; i < total; i++) { let v = 0; for (const c of cs) v += c[i]; v = Math.abs(v / cs.length); if (v > pico) pico = v; }
      const k = Math.min(1, 0.95 / (pico || 1)); if (k < 1) g.datos.ganancia = +k.toFixed(6);
      leer = async (a, z) => { const x = new Int16Array(z - a); for (let i = a; i < z; i++) { let v = 0; for (const c of cs) v += c[i]; x[i - a] = Math.max(-32768, Math.min(32767, Math.round(v / cs.length * k * 32768))); } return x.buffer; };
    } else {
      total = (g.bytes - CABECERA) / 2; const pp = PARTE / 2;
      leer = async (a, z) => new Blob((await partes(g.id, Math.floor(a / pp), Math.ceil(z / pp) - 1)).map(p => p.b)).slice((a % pp) * 2, (a % pp + z - a) * 2).arrayBuffer();
    }
    if (![32000, 44100, 48000].includes(hz)) throw new Error(`El micrófono graba a ${hz} Hz y no se puede pasar a MP3. Usa "Original".`);
    const largo = MIN_PARTE * 60 * hz, n = Math.max(1, Math.ceil(total / largo)), bloque = 10 * hz, f = new Date(g.datos.fecha || g.creada), dos = x => String(x).padStart(2, "0");
    const limpio = s => (s || "").normalize("NFC").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 40);
    const base = [`${f.getFullYear()}-${dos(f.getMonth() + 1)}-${dos(f.getDate())}`, dos(f.getHours()) + dos(f.getMinutes()), g.datos.contenido === "dron" ? "dron" : "ambiente", ...(AMIGO ? [limpio(g.datos.colaborador), limpio(g.datos.dron)] : [limpio(g.datos.lugar || g.datos.sitio), limpio(g.datos.equipo)]), g.id.slice(0, 4)].filter(Boolean).join("_");
    await borrarPartes(g.id + "/mp3"); g.mp3 = [];
    for (let k = 0; k < n; k++) {
      await pedir({ nuevo: hz });
      const fin = Math.min(total, (k + 1) * largo);
      for (let p = k * largo; p < fin; p += bloque) { const b = await leer(p, Math.min(fin, p + bloque)); await pedir({ pcm: b }, [b]); avance(p / total); }
      const { mp3 } = await pedir({ fin: true });
      const datos = { ...g.datos, id: g.id, segundos: Math.round(g.segundos * 10) / 10, hz, parte: k + 1, partes: n };
      g.mp3.push(`${base}${n > 1 ? `_parte${k + 1}de${n}` : ""}.mp3`);
      await guardarParte(g.id + "/mp3", k, await new Blob([id3(datos), mp3]).arrayBuffer());
    }
  } finally { w.terminate(); }
}
function id3(datos) { // los datos viajan dentro del MP3 (etiqueta ID3 "dronehawk"), así no se separan del audio
  const u16 = s => { const b = new Uint8Array(2 + s.length * 2), v = new DataView(b.buffer); v.setUint16(0, 0xFFFE); for (let i = 0; i < s.length; i++) v.setUint16(2 + i * 2, s.charCodeAt(i), true); return b; };
  const texto = new Blob([new Uint8Array([1]), u16("dronehawk\0"), u16(JSON.stringify(datos))]), n = texto.size, t = n + 10;
  return new Blob([new Uint8Array([73, 68, 51, 3, 0, 0, t >> 21 & 127, t >> 14 & 127, t >> 7 & 127, t & 127, 84, 88, 88, 88, n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255, 0, 0]), texto]);
}
async function cargarMp3(g) { listos.set(g.id, (await partes(g.id + "/mp3")).map((p, i) => new File([p.b], g.mp3[i], { type: "audio/mpeg" }))); }
async function compartir(g) {
  const fs = listos.get(g.id);
  if (navigator.canShare?.({ files: fs })) {
    try { await navigator.share({ files: fs }); } catch (e) { if (e.name !== "AbortError") avisar("No se pudo compartir. Toca otra vez."); return; }
  } else for (const f of fs) { const a = el("a", { href: URL.createObjectURL(f), download: f.name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
  g.estado = "compartida"; await guardar(g); await pintar();
}

// ---------- formulario
let archivo = null, ubicacion = null;
$("sonidos").append(...SONIDOS.map(s => el("label", {}, el("input", { type: "checkbox", name: "sonidos", value: s }), el("span", { textContent: s }))));
function equipoLocal() {
  const u = navigator.userAgent;
  if (MOVIL) return /iPhone/.test(u) ? "iPhone" : "Este equipo";
  return /iPhone/.test(u) ? "iPhone de " + persona.nombre : /Android/.test(u) ? "Android de " + persona.nombre : "Computador de " + persona.nombre;
}
const claveEquipo = f => !f ? "equipo" : /\.(m4a|mp4)$/i.test(f.name) ? "equipo-m4a" : "equipo-archivo";
function formulario(f) {
  document.querySelectorAll(".falta").forEach(x => x.remove()); archivo = f; ubicacion = null; $("f-datos").reset(); if (MOVIL) $("duracion").value = "300"; $("gps").textContent = ""; $("bloque-dron").hidden = true;
  $("t-datos").textContent = f ? "¿Qué grabaste?" : "¿Qué vas a grabar?";
  $("n-archivo").hidden = !f; $("n-archivo").textContent = f ? `${f.name}, ${(f.size / 1e6).toFixed(0)} MB` : "";
  $("bloque-fecha").hidden = !f; $("bloque-duracion").hidden = !!f; $("b-seguir").textContent = f ? "Continuar" : "Empezar"; $("b-gps").hidden = !!f;
  $("equipo").value = mem.leer(claveEquipo(f)) || (f && !/\.(m4a|mp4)$/i.test(f.name) ? "" : equipoLocal());
  $("equipo").placeholder = f ? "Dayton con SSL 12, iPhone, Zoom H1" : "";
  if (f) { const d = new Date(f.lastModified); $("fecha").value = new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); }
  ver("datos"); if (!f) listarMicros();
}
async function listarMicros() { // con un micrófono externo conectado (por ejemplo, el receptor de los Rode) deja elegirlo
  let ms = []; try { ms = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === "audioinput" && d.deviceId && d.label); } catch { }
  $("bloque-mic").hidden = ms.length < 2; const antes = $("mic").value;
  $("mic").replaceChildren(el("option", { value: "", textContent: "El que elija el teléfono" }), ...ms.map(d => el("option", { value: d.deviceId, textContent: d.label }))); $("mic").value = ms.some(d => d.deviceId === antes) ? antes : "";
}
navigator.mediaDevices?.addEventListener?.("devicechange", () => { if (!sesion) listarMicros(); });
$("f-datos").onchange = () => { $("bloque-dron").hidden = $("f-datos").contenido.value !== "dron"; };
$("b-gps").onclick = () => {
  if (!navigator.geolocation) return $("gps").textContent = "Este teléfono no da la ubicación. Escribe el lugar.";
  $("gps").textContent = "Buscando...";
  const bien = p => {
    ubicacion = { lat: +p.coords.latitude.toFixed(5), lon: +p.coords.longitude.toFixed(5), precision_m: Math.round(p.coords.accuracy) };
    $("gps").textContent = `Agregada, con unos ${ubicacion.precision_m} m de margen.`;
  };
  const mal = e => $("gps").textContent = e.code === 1
    ? "El teléfono no dio permiso. Revisa Ajustes, Privacidad y seguridad, Localización: activa Localización y, en \"Sitios web de Safari\", elige \"Al usar la app\". Si sigue igual, escribe el lugar arriba."
    : "No hubo señal para ubicarte. Prueba al aire libre o escribe el lugar arriba.";
  // primero GPS; si no llega a tiempo, la ubicación aproximada
  navigator.geolocation.getCurrentPosition(bien, e => e.code === 1 ? mal(e) : navigator.geolocation.getCurrentPosition(bien, mal, { timeout: 15000, maximumAge: 300000 }), { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
};
function revisarFormulario() {
  const f = $("f-datos");
  return marcarFaltas([[!f.contenido.value, f.contenido[0].closest("fieldset"), "Elige si hay un dron o no."], [!$("sitio").value, $("sitio"), "Elige el tipo de sitio."],
    [!f.viento.value, f.viento[0].closest("fieldset"), "Elige cómo está el viento."], [!$("equipo").value.trim(), $("equipo"), "Escribe con qué equipo se graba."]]);
}
function marcarFaltas(lista) { // aviso propio: el del iPhone para estos botones casi no se ve
  document.querySelectorAll(".falta").forEach(x => x.remove());
  const faltan = lista.filter(x => x[0]);
  for (const [, e, t] of faltan) e.after(el("p", { className: "falta", textContent: t }));
  if (!faltan.length) return true;
  faltan[0][1].scrollIntoView({ block: "center" }); avisar(faltan.length > 1 ? `Faltan ${faltan.length} datos, marcados en rojo.` : faltan[0][2]);
  return false;
}
$("f-datos").addEventListener("input", e => { const c = e.target.closest("fieldset") || e.target; if (c.nextElementSibling?.className === "falta") c.nextElementSibling.remove(); });
function leerDatos() {
  const f = $("f-datos"), dron = f.contenido.value === "dron", d = {
    contenido: f.contenido.value, sitio: $("sitio").value, lugar: $("lugar").value.trim(), viento: f.viento.value,
    sonidos: [...document.querySelectorAll("[name=sonidos]:checked")].map(x => x.value).join("; "), equipo: $("equipo").value.trim(),
    notas: $("notas").value.trim(), origen: archivo ? "archivo" : "telefono", navegador: navigator.userAgent, consentimiento: persona.acuerdo, ...ubicacion
  };
  if (dron) for (const k of ["dron", "distancia_m", "altura_m"]) d[k] = $(k).value.trim();
  const cuando = archivo && $("fecha").value ? new Date($("fecha").value) : new Date();
  d.fecha = isNaN(cuando) ? "" : cuando.toISOString();
  return d;
}
$("f-datos").onsubmit = async e => {
  e.preventDefault();
  if ($("b-seguir").disabled) return;
  if (!revisarFormulario()) return;
  const datos = leerDatos(), f = archivo, texto = $("b-seguir").textContent;
  mem.poner(claveEquipo(f), datos.equipo);
  $("b-seguir").disabled = true; if (!f) $("b-seguir").textContent = "Abriendo el micrófono...";
  try { f ? await importar(f, datos) : await grabar(datos, +$("duracion").value); }
  catch (x) { avisar("No se pudo empezar: " + x.message); }
  finally { $("b-seguir").disabled = false; $("b-seguir").textContent = texto; }
};
async function importar(f, datos) {
  const id = crypto.randomUUID(), g = { id, creada: Date.now(), estado: "grabando", archivo: true, bytes: f.size, datos: { ...datos, archivo: f.name } };
  await conCandadoFijo("grabando", async () => {
    try {
      await guardar(g); avisar("Copiando el archivo...");
      for (let p = 0, n = 0; p < f.size; p += PARTE, n++) await guardarParte(id, n, await f.slice(p, p + PARTE).arrayBuffer());
      g.estado = "revisar"; await guardar(g); $("aviso").hidden = true; await revisar(g);
    } catch { await borrar(id).catch(() => { }); avisar("No se pudo copiar. Puede que falte espacio en el teléfono."); }
  });
}
const conCandadoFijo = (n, fn) => navigator.locks ? navigator.locks.request(n, fn) : fn();

// ---------- grabación
let sesion = null;
// Mantiene la pantalla encendida: si se apaga, el teléfono corta el micrófono. El iPhone solo lo concede dentro de un toque
// (después de la primera vez ya se puede volver a pedir), así que se pide lo primero de todo, antes del permiso del micrófono.
const pantalla = {
  quiere: false, candado: null, pidiendo: false,
  async pedir() {
    if (!this.quiere || this.pidiendo || document.hidden || (this.candado && !this.candado.released)) return;
    this.pidiendo = true;
    try { const c = await navigator.wakeLock.request("screen"); if (this.quiere) this.candado = c; else c.release().catch(() => { }); } catch { this.candado = null; } finally { this.pidiendo = false; }
  },
  encender() { this.quiere = true; return this.pedir(); },
  soltar() { this.quiere = false; this.candado?.release().catch(() => { }); this.candado = null; },
  get activa() { return !!this.candado && !this.candado.released; }
};
async function grabar(datos, meta) {
  pantalla.encender();
  try { await grabarYa(datos, meta); } finally { pantalla.soltar(); }
}
async function grabarYa(datos, meta) {
  let flujo, ctx;
  // el iPhone solo activa el audio dentro del toque: se pide antes de esperar el permiso del micrófono
  try { ctx = new (window.AudioContext || window.webkitAudioContext)(); ctx.resume().catch(() => { }); } catch { return avisar("Este navegador no puede grabar. Actualízalo y prueba otra vez."); }
  if (!navigator.mediaDevices?.getUserMedia) { ctx.close(); return avisar("Aquí no se puede usar el micrófono. Abre la app en Safari o desde el ícono de inicio."); }
  try {
    // se piden apagados los filtros del teléfono; queda anotado qué respondió el equipo en "ajustes"
    flujo = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1, ...($("mic").value && !$("bloque-mic").hidden ? { deviceId: { exact: $("mic").value } } : {}) } });
  } catch (e) { ctx.close().catch(() => { }); return avisar(e.name === "NotAllowedError" ? "Falta el permiso del micrófono. En el iPhone: Ajustes, Apps, Safari, Micrófono, Permitir. Luego cierra la app y vuelve a abrirla." : `No se pudo abrir el micrófono (${e.name}).`); }
  const pista = flujo.getAudioTracks()[0], aj = pista.getSettings?.() || {};
  try {
    const activar = () => Promise.race([ctx.resume(), new Promise(r => setTimeout(r, 2500))]).catch(() => { });
    await ctx.audioWorklet.addModule("captura.js"); if (ctx.state !== "running") await activar();
    // si aun así sigue dormido, hace falta otro toque
    while (ctx.state !== "running") {
      if (!await confirmar("Falta un toque para activar el micrófono.", "Activar y empezar")) { flujo.getTracks().forEach(t => t.stop()); ctx.close().catch(() => { }); return; }
      await activar();
    }
  } catch { ctx.close().catch(() => { }); flujo.getTracks().forEach(t => t.stop()); return avisar("Este navegador no puede grabar. Actualízalo y prueba otra vez."); }

  const g = { id: crypto.randomUUID(), creada: Date.now(), estado: "grabando", hz: ctx.sampleRate, bytes: CABECERA,
    datos: { ...datos, ajustes: JSON.stringify({ eco: aj.echoCancellation, ruido: aj.noiseSuppression, ganancia: aj.autoGainControl, hz: aj.sampleRate, mic: pista.label }) } };
  const s = sesion = { activa: false, fin: false }, hz = ctx.sampleRate, total = meta * hz;
  let buf = new Int16Array(PARTE / 2), n = 0, np = 0, cola = Promise.resolve(), muestras = 0, recibidas = 0, pico = 0, suma = 0, t0 = 0, faltan = ESPERA, saturadas = 0;
  const fuente = ctx.createMediaStreamSource(flujo), nodo = new AudioWorkletNode(ctx, "captura", { numberOfInputs: 1, numberOfOutputs: 1 });
  fuente.connect(nodo); nodo.connect(ctx.destination); // la salida es silencio; conectarla mantiene vivo el proceso

  $("reloj").textContent = ESPERA; $("t-grabando").textContent = "Deja el teléfono quieto y aléjate"; $("falta").textContent = "Empieza sola en unos segundos.";
  $("b-parar").hidden = true; $("t-nivel").textContent = ""; $("t-mic").textContent = pista.label ? "Micrófono: " + pista.label : ""; ver("grabando");
  const vigilar = () => {
    pantalla.pedir(); $("t-pantalla").className = pantalla.activa ? "nota" : "estado mal";
    $("t-pantalla").textContent = pantalla.activa ? "La pantalla queda encendida. No toques el botón lateral: si se apaga, el teléfono corta la grabación."
      : "Este teléfono puede apagar la pantalla y cortar la grabación. Toca la pantalla de vez en cuando, o pon Bloqueo automático en Nunca (Ajustes, Pantalla y brillo).";
  };
  vigilar(); const vigia = setInterval(vigilar, 1000);

  await conCandadoFijo("grabando", () => new Promise(listo => {
    let cuenta;
    const soltar = () => { clearInterval(vigia); nodo.port.onmessage = null; pista.onended = ctx.onstatechange = null; clearInterval(cuenta); document.removeEventListener("visibilitychange", oculta);
      flujo.getTracks().forEach(t => t.stop()); ctx.close().catch(() => { }); $("b-parar").onclick = $("b-cancelar").onclick = null; sesion = null; };
    const escribir = b => { const k = np++; cola = cola.then(() => guardarParte(g.id, k, b)); cola.catch(() => parar("El teléfono se quedó sin espacio.")); };
    async function parar(motivo) {
      if (s.fin) return; s.fin = true; soltar();
      if (n) escribir(buf.slice(0, n).buffer);
      try { await cola; } catch { }
      if (!muestras) { await borrar(g.id).catch(() => { }); ver("datos"); avisar(motivo || "No se grabó nada."); return listo(); }
      const guardadas = (await partes(g.id)).reduce((a, p) => a + p.b.byteLength, 0), db = x => Math.round(200 * Math.log10(Math.max(x, 1e-6))) / 10;
      g.bytes = CABECERA + guardadas; g.segundos = guardadas / 2 / hz; g.estado = "revisar";
      Object.assign(g.datos, { pico_db: db(pico), rms_db: db(Math.sqrt(suma / muestras)) });
      const hueco = (Date.now() - t0) / 1000 - muestras / hz;
      if (hueco > 1.5) g.datos.hueco_s = Math.round(hueco);
      if (motivo) g.datos.interrumpida = motivo;
      g.problema = pico === 0 ? "El micrófono no captó nada. Descártala y prueba otra vez." : motivo || (hueco > 1.5 ? `Faltan unos ${Math.round(hueco)} s: el teléfono pausó el micrófono.` : saturadas > hz / 100 ? "El sonido fue demasiado fuerte para el micrófono en algunos momentos." : "");
      await guardar(g).catch(() => { }); try { navigator.vibrate?.(400); } catch { }
      await revisar(g); listo();
    }
    const cancelar = async motivo => { if (s.fin) return; s.fin = true; soltar(); try { await cola; } catch { } await borrar(g.id).catch(() => { }); await pintar(); ver("inicio"); if (typeof motivo === "string") avisar(motivo); listo(); };
    function oculta() { if (document.hidden) { if (s.activa) parar("Se apagó la pantalla o cambiaste de app, y el teléfono cortó el micrófono."); else cancelar("No empezó a grabar: se apagó la pantalla o cambiaste de app."); } }

    nodo.port.onmessage = ({ data: x }) => {
      if (s.fin) return;
      recibidas++; let p = 0;
      const usar = s.activa ? Math.min(x.length, total - muestras) : x.length;
      for (let i = 0; i < usar; i++) {
        const v = x[i], a = Math.abs(v); if (a > p) p = a;
        if (!s.activa) continue;
        suma += v * v; if (a >= 0.99) saturadas++;
        buf[n++] = Math.max(-32768, Math.min(32767, Math.round(v * 32768)));
        if (n === buf.length) { escribir(buf.buffer); buf = new Int16Array(PARTE / 2); n = 0; }
      }
      const dbp = 20 * Math.log10(Math.max(p, 1e-4));
      $("nivel").firstElementChild.style.transform = `scaleX(${Math.max(0, Math.min(1, (dbp + 70) / 70))})`; $("nivel").classList.toggle("alto", p >= 0.99);
      $("t-nivel").textContent = p >= 0.99 ? "Demasiado fuerte" : "Nivel del micrófono";
      if (!s.activa) return;
      pico = Math.max(pico, p); muestras += usar; s.t = muestras / hz;
      $("reloj").textContent = mmss(muestras / hz);
      if (AMIGO) guiar(muestras / hz);
      if (muestras >= total) parar("");
    };
    cuenta = setInterval(async () => {
      if (faltan === Math.max(1, ESPERA - 5) && !recibidas) return cancelar("El micrófono no entrega sonido. Cierra la app del todo y vuelve a abrirla.");
      if (--faltan > 0) return void ($("reloj").textContent = faltan);
      clearInterval(cuenta);
      g.creada = Date.now(); g.datos.fecha = new Date().toISOString();
      try { await guardar(g); } catch { avisar("El teléfono no tiene espacio."); return cancelar(); }
      if (s.fin) return borrar(g.id).catch(() => { });
      t0 = Date.now(); s.activa = true;
      $("t-grabando").textContent = "Grabando"; $("falta").textContent = `Se detiene sola a los ${mmss(meta)}.`; $("reloj").textContent = "0:00"; $("b-parar").hidden = false;
    }, 1000);
    pista.onended = () => s.activa ? parar("Se perdió el micrófono.") : cancelar("Se perdió el micrófono.");
    ctx.onstatechange = () => { if (ctx.state !== "running") s.activa ? parar("Una llamada u otra app interrumpió la grabación.") : cancelar("Otra app o una llamada tomó el micrófono."); };
    document.addEventListener("visibilitychange", oculta);
    $("b-parar").onclick = () => parar(""); $("b-cancelar").onclick = cancelar;
  }));
}
async function recuperar() { // si la app se cerró a mitad de una grabación, rescata lo que alcanzó a guardar
  await conCandado("grabando", async () => {
    for (const g of (await todas()).filter(g => g.estado === "grabando")) {
      const t = (await partes(g.id)).reduce((a, p) => a + p.b.byteLength, 0);
      if (!t || g.archivo) { await borrar(g.id); continue; }
      Object.assign(g, { estado: "revisar", bytes: CABECERA + t, segundos: t / 2 / g.hz, problema: "La app se cerró a mitad. Se rescató lo grabado hasta ahí." });
      g.datos.interrumpida = "La app se cerró."; await guardar(g);
    }
  });
}

// ---------- guía de vuelo (página de un botón)
// Los pasos avanzan solos por tiempo, porque quien vuela no puede mirar el teléfono; quien lo tenga cerca puede adelantarlos.
const PASOS = [["fondo", 30, "No enciendas el dron todavía"], ["despegue", 15, "Despega y acércate"], ["quieto a 10 m", 30, "Quieto a unos 10 m"], ["quieto a 20 m", 30, "Quieto a unos 20 m"], ["vuelo libre", Infinity, "Vuelo libre"]];
let paso = 0, marcas = [];
function guiar(t, toque) {
  if (!marcas.length) { paso = 0; marcas = [{ paso: PASOS[0][0], desde: 0, marca: "auto" }]; }
  const queda = marcas[paso].desde + PASOS[paso][1] - t;
  if (paso < PASOS.length - 1 && (toque || queda <= 0)) {
    marcas[paso].hasta = Math.round(t * 10) / 10; paso++; marcas.push({ paso: PASOS[paso][0], desde: marcas[paso - 1].hasta, marca: toque ? "toque" : "auto" });
    return guiar(t);
  }
  $("t-grabando").textContent = PASOS[paso][2]; $("a-siguiente").hidden = $("a-sigue").hidden = paso === PASOS.length - 1;
  $("a-sigue").textContent = paso < PASOS.length - 1 ? `Sigue en ${Math.ceil(queda)} s: ${PASOS[paso + 1][2].toLowerCase()}.` : "";
}

// ---------- revisar
let actual = null;
async function revisar(g) {
  if (AMIGO) { // sin pasos de más: se convierte sola y queda el botón de enviar
    if (marcas.length) { marcas.at(-1).hasta = Math.round(g.segundos * 10) / 10; g.datos.pasos = marcas; marcas = []; }
    g.estado = "pendiente"; await guardar(g); await pintar(); ver("amigo"); $("a-lista").scrollIntoView();
    if (g.problema) avisar(g.problema);
    return void prepararPendientes();
  }
  actual = g; await pintar(); ver("revisar");
  $("sin-voces").checked = false; $("b-enviar").disabled = true;
  $("resumen").textContent = `${g.datos.contenido === "dron" ? "Dron" : "Ambiente"}, ${g.datos.sitio.toLowerCase()}${g.segundos ? ", " + mmss(g.segundos) : ""}, ${(g.bytes / 1e6).toFixed(1)} MB`;
  $("t-revisar").textContent = g.datos.interrumpida ? `La grabación se cortó a los ${mmss(g.segundos)}` : "Escúchala antes de enviar";
  $("problema").textContent = g.datos.interrumpida ? `${g.problema} Lo grabado hasta ahí está guardado. Si necesitas más, graba otra.` : g.problema || "";
  try { $("audio").src = URL.createObjectURL(await comoWav(g)); } catch { avisar("No se pudo abrir el audio."); }
}
$("audio").onloadedmetadata = () => { const s = $("audio").duration; if (actual?.archivo && !actual.segundos && isFinite(s)) { actual.segundos = s; guardar(actual); } };
$("audio").onerror = () => { if ($("audio").getAttribute("src")) $("problema").textContent = "Este navegador no reproduce este formato. Escúchala en Notas de Voz o abre la app en Safari."; };
$("sin-voces").onchange = () => $("b-enviar").disabled = !$("sin-voces").checked;
$("b-enviar").onclick = async () => {
  $("b-enviar").disabled = true; const g = actual;
  g.datos.sin_voces = true; g.estado = "pendiente"; delete g.problema; await guardar(g); await pintar(); ver("inicio"); enviarPendientes();
};
if (AMIGO) {
  const f = $("f-amigo"), previo = JSON.parse(mem.leer("amigo") || "{}");
  $("a-lista").append($("lista")); $("a-final").hidden = DIRECTO; $("b-parar").textContent = "Terminar";
  $("a-nombre").value = previo.nombre || ""; $("a-detalle").value = previo.detalle || ""; if (previo.tamano) f.tamano.value = previo.tamano; if (previo.palas) f.palas.value = previo.palas;
  $("a-siguiente").onclick = () => { if (sesion?.activa) guiar(sesion.t, true); };
  $("a-marca").hidden = previo.permiso?.startsWith(VERSION_ACUERDO); $("a-acepto").checked = $("a-marca").hidden;
  f.onsubmit = async e => {
    e.preventDefault(); if ($("a-grabar").disabled) return;
    const nombre = $("a-nombre").value.trim(), tamano = f.tamano.value, palas = f.palas.value, detalle = $("a-detalle").value.trim();
    if (!marcarFaltas([[!nombre, $("a-nombre"), "Escribe tu nombre."], [!tamano, $("a-tamano"), "Elige el tamaño del dron."], [!palas, $("a-palas"), "Elige cuántas palas, o \"No sé\"."], [!$("a-acepto").checked, $("a-marca"), "Falta marcar que aceptas."]])) return;
    const previo = JSON.parse(mem.leer("amigo") || "{}");
    const permiso = previo.nombre === nombre && previo.permiso?.startsWith(VERSION_ACUERDO) ? previo.permiso : `${VERSION_ACUERDO}, ${nombre} aceptó el uso comercial para entrenar el detector, ${new Date().toISOString()}`;
    mem.poner("amigo", JSON.stringify({ nombre, tamano, palas, detalle, permiso })); $("a-marca").hidden = true;
    marcas = []; $("a-siguiente").hidden = $("a-sigue").hidden = true; $("a-grabar").disabled = true; $("a-grabar").textContent = "Abriendo el micrófono...";
    const u = navigator.userAgent, tel = /iPhone/.test(u) ? "iPhone" : /Android/.test(u) ? "Android" : "Equipo";
    try {
      await grabar({ contenido: "dron", sitio: "Otro", dron: "FPV " + tamano, palas, detalle, colaborador: nombre, equipo: `${tel} de ${nombre}`, consentimiento: permiso, origen: "telefono", navegador: u }, 300);
    } catch (x) { avisar("No se pudo empezar: " + x.message); }
    finally { $("a-grabar").disabled = false; $("a-grabar").textContent = "Grabar"; }
  };
  f.addEventListener("input", e => { const c = e.target.closest("fieldset, .marca") || e.target; if (c.nextElementSibling?.className === "falta") c.nextElementSibling.remove(); });
}
$("b-despues").onclick = () => ver("inicio");
$("b-descartar").onclick = async () => { if (await descartar(actual)) ver("inicio"); };

// ---------- entrada
$("f-entrar").onsubmit = async e => {
  e.preventDefault(); const antes = codigo; codigo = $("codigo").value.toUpperCase().replace(/[^A-Z0-9]/g, "");
  try {
    const p = await api("yo"), previa = JSON.parse(mem.leer("acuerdos") || "{}");
    persona = { ...p, acuerdo: previa[codigo] }; mem.poner("codigo", codigo); mem.poner("persona", JSON.stringify(persona)); $("codigo").value = ""; entrar();
  } catch (x) { codigo = antes; avisar(x.red ? "No hay conexión con el servidor." : x.message); }
};
$("acepto").onchange = () => $("b-acepto").disabled = !$("acepto").checked;
$("b-acepto").onclick = () => {
  persona.acuerdo = `${VERSION_ACUERDO}, aceptado ${new Date().toISOString()}`;
  mem.poner("persona", JSON.stringify(persona)); mem.poner("acuerdos", JSON.stringify({ ...JSON.parse(mem.leer("acuerdos") || "{}"), [codigo]: persona.acuerdo })); entrar();
};
$("b-salir").onclick = () => { codigo = persona = null; mem.poner("codigo"); mem.poner("persona"); $("ir-panel").hidden = true; ver("entrar"); };
$("b-grabar").onclick = $("b-grabar2").onclick = () => formulario(null);
$("b-archivo").onclick = () => $("archivo").click();
$("archivo").onchange = async () => {
  const f = $("archivo").files[0]; $("archivo").value = ""; if (!f) return;
  let c = ""; try { c = String.fromCharCode(...new Uint8Array(await f.slice(0, 12).arrayBuffer())); } catch { }
  if (!(c.slice(0, 4) === "RIFF" && c.slice(8) === "WAVE") && !(c.slice(4, 8) === "ftyp" && /\.(m4a|mp4)$/i.test(f.name))) return avisar("Ese archivo no es WAV ni M4A.");
  if (f.size > 2 * 1024 ** 3) return avisar("El archivo pasa de 2 GB. Divídelo en partes.");
  formulario(f);
};
for (const b of document.querySelectorAll("[data-inicio]")) b.onclick = () => ver("inicio");
function entrar() {
  if (MOVIL) { codigo = "local"; persona = { nombre: "", rol: "", acuerdo: VERSION_ACUERDO + ", uso propio" }; }
  if (!codigo || !persona) return ver("entrar");
  $("ir-panel").hidden = persona.rol !== "admin";
  if (!persona.acuerdo?.startsWith(VERSION_ACUERDO)) { $("acepto").checked = false; $("b-acepto").disabled = true; return ver("acuerdo"); }
  $("nombre").textContent = persona.nombre; ver("inicio"); navigator.storage?.persist?.().catch(() => { });
  pintar().then(enviarPendientes).then(actualizarEstados);
}
addEventListener("online", enviarPendientes);
document.addEventListener("visibilitychange", () => { if (!document.hidden && persona?.acuerdo && !sesion) enviarPendientes().then(actualizarEstados); });
if (MOVIL) { $("b-enviar").textContent = "Preparar para Drive"; $("b-archivo").className = ""; }
$("instalar2").hidden = $("instalar").hidden = !/iPhone|iPad/.test(navigator.userAgent) || navigator.standalone === true;
navigator.serviceWorker?.register("sw.js").catch(() => { });
recuperar().then(entrar).catch(() => { entrar(); avisar("Este navegador no deja guardar grabaciones. Sal del modo privado."); });
