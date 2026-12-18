self.addEventListener("push", (event) => {
  let data = { titulo: "Jarvis", texto: "", url: "/avisos" };
  try {
    const parsed = event.data?.json();
    if (parsed && typeof parsed === "object") data = { titulo: parsed.titulo || "Jarvis", texto: parsed.texto || "", url: parsed.url || "/avisos" };
  } catch {}
  event.waitUntil(self.registration.showNotification(data.titulo, { body: data.texto, data: { url: data.url } }));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url || "/avisos";
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (clients.length) {
      try { await clients[0].navigate(url); await clients[0].focus(); return; }
      catch {}
    }
    await self.clients.openWindow(url);
  })());
});
