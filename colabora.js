for (const a of document.querySelectorAll("[data-ir]")) a.href = a.dataset.ir + (Envio.codigo ? "#" + Envio.codigo : "");
navigator.serviceWorker?.register("sw.js").catch(() => { });
