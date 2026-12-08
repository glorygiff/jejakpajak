/* Service worker Jejak Pajak (versi web/PWA). Kerangka aplikasi disimpan supaya bisa dibuka tanpa internet.
   index.html diambil dari jaringan lebih dulu (maks. 4 detik) supaya perbaikan aplikasi langsung sampai;
   data aturan diambil aplikasi sendiri dari /data/ (cadangan: GitHub) dan disimpan di IndexedDB, tidak lewat sini. */
const CACHE = 'jejak-pajak-1768033108';
const INTI = ['./', './index.html', './manifest.webmanifest', './apple-touch-icon.png', './ikon-192.png', './ikon-512.png', './ikon-maskable-512.png', './tanya.js', './plex-cond-500.woff2', './plex-cond-600.woff2', './plex-cond-700.woff2', './plex-mono-400.woff2', './plex-mono-500.woff2', './plex-mono-600.woff2', './plex-sans-400.woff2', './plex-sans-400i.woff2', './plex-sans-500.woff2', './plex-sans-600.woff2'];
self.addEventListener('install', e => {
  // cache:'reload' supaya yang disimpan benar-benar versi terbaru, bukan salinan lama di cache browser
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(INTI.map(u => new Request(u, {cache: 'reload'})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('jejak-pajak-') && k !== CACHE && !k.endsWith('-vendor')).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
function dariJaringan(req){
  return new Promise((ok, gagal) => {
    const t = setTimeout(() => gagal(new Error('lambat')), 4000);
    // cache:'no-cache': selalu tanya server (ETag) supaya versi baru tidak tertahan cache browser GitHub Pages (10 menit)
    fetch(req.url, {cache: 'no-cache', credentials: 'same-origin'}).then(r => { clearTimeout(t); if(!r.ok) return gagal(new Error('HTTP ' + r.status));
      const salin = r.clone(); caches.open(CACHE).then(c => c.put('./index.html', salin)); ok(r); }, e => { clearTimeout(t); gagal(e); });
  });
}
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if(e.request.method !== 'GET' || u.origin !== location.origin) return;   // data GitHub dan huruf: langsung ke jaringan
  if(u.pathname.includes('/data/')) return;   // data aturan (Pages Function): langsung ke jaringan, tidak disimpan di sini
  if(u.pathname.includes('/tanya/')) return;   // Tanya AI (Pages Function ke Worker): selalu ke jaringan
  if(u.pathname.includes('/lampiran/')) return;   // lampiran PDF (Cloudflare R2): langsung ke jaringan, cache browser biasa
  if(u.pathname.includes('/vendor/')){   // pdf.js dan pdf-lib: nama folder memuat nomor versi, jadi aman disimpan permanen
    e.respondWith(caches.open('jejak-pajak-vendor').then(c => c.match(e.request).then(r => r || fetch(e.request).then(x => { if(x.ok) c.put(e.request, x.clone()); return x; }))));
    return;
  }
  // halaman lain (mis. privasi.html) langsung ke jaringan: Cloudflare Pages mengalihkan .html ke alamat tanpa .html,
  // dan jawaban hasil pengalihan tidak boleh dipakai untuk navigasi lewat respondWith (ERR_FAILED)
  if(e.request.mode === 'navigate' && !/\/(index\.html)?$/.test(u.pathname)) return;
  if(/\/(index\.html)?$/.test(u.pathname)){
    e.respondWith(dariJaringan(e.request).catch(() => caches.match('./index.html').then(r => r || caches.match('./'))));
    return;
  }
  e.respondWith(caches.match(e.request).then(r => r || fetch(e.request)));
});
