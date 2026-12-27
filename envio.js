"use strict";
// Envío directo a la carpeta de Drive de quien organiza, a través de receptor/Codigo.gs.
// La dirección del receptor llega en el enlace (…/colabora.html#CODIGO) y se recuerda en el teléfono; no está escrita en la página.
const Envio = (() => {
  const vale = c => /^[A-Za-z0-9_-]{30,120}$/.test(c || "");
  let c = location.hash.slice(1);
  try { if (vale(c)) localStorage.setItem("destino", c); else c = localStorage.getItem("destino"); } catch { }
  const base64 = b => new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(",") + 1)); r.onerror = () => mal(r.error); r.readAsDataURL(new Blob([b])); });
  return {
    codigo: vale(c) ? c : "",
    // Devuelve solo si el receptor confirmó este archivo. Error con .definitivo: no sirve reintentar; .motivo: texto para la persona.
    async mandar(id, parte, nombre, resumen, mp3) {
      const corte = new AbortController(), t = setTimeout(() => corte.abort(), 180000);
      let r;
      try { // text/plain: Apps Script no responde a la consulta previa que exigen otros tipos
        r = await (await fetch(`https://script.google.com/macros/s/${c}/exec`, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, signal: corte.signal, body: JSON.stringify({ id, parte, nombre, resumen, mp3: await base64(mp3) }) })).json();
      } catch { throw Object.assign(new Error("red"), { motivo: "No se pudo enviar todavía. Se envía sola cuando haya señal; si cierras esta página, ábrela otra vez." }); }
      finally { clearTimeout(t); }
      if (r.ok && r.id === id && r.parte === parte) return;
      throw Object.assign(new Error(r.error || "fallo"), r.error === "invalida" ? { definitivo: true, motivo: "El receptor no aceptó el archivo." }
        : { motivo: r.error === "lleno" ? "La carpeta está llena por hoy. Se envía sola otro día, al abrir esta página." : "El receptor falló. Se intenta otra vez en un momento." });
    }
  };
})();
