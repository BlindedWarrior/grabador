// Convierte a MP3 fuera de la pantalla, para que la app no se congele.
importScripts("lame.js");
let enc, trozos;
onmessage = ({ data: d }) => {
  try {
    if (d.nuevo) { enc = new lamejs.Mp3Encoder(1, d.nuevo, 128); trozos = []; }
    if (d.pcm) { const x = new Int16Array(d.pcm); for (let i = 0; i < x.length; i += 1152) { const b = enc.encodeBuffer(x.subarray(i, i + 1152)); if (b.length) trozos.push(b.slice()); } }
    if (d.fin) { const b = enc.flush(); if (b.length) trozos.push(b.slice()); postMessage({ mp3: new Blob(trozos) }); trozos = []; return; }
    postMessage({});
  } catch (e) { postMessage({ error: String(e) }); }
};
