/* Cloudflare Pages Function: meneruskan https://jejakpajak.pages.dev/tanya/... ke Worker "jejak-tanya".
   Dengan begini aplikasi web cukup memanggil alamatnya sendiri (diizinkan Content-Security-Policy 'self'),
   dan alamat workers.dev tidak terlihat di kode halaman. Kuota, API key, dan prompt tetap diurus Worker. */
const WORKER = 'https://jejak-tanya.jjkpjk.workers.dev';   // ganti bila alamat dari "wrangler deploy" berbeda
const ASAL_SITUS = 'https://jejakpajak.pages.dev';         // harus tercantum di ASAL_DIIZINKAN pada wrangler.toml
const BOLEH = { kuota: 'GET', tanya: 'POST', kunci: 'POST' };
// Halaman di dalam APK Android dimuat dari alamat ini (WebViewAssetLoader), jadi panggilannya lintas-asal dan butuh izin CORS.
const ASAL_APK = 'https://appassets.androidplatform.net';
function cors(request) {
  return request.headers.get('Origin') === ASAL_APK
    ? { 'Access-Control-Allow-Origin': ASAL_APK, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-Perangkat', 'Access-Control-Max-Age': '86400', 'Vary': 'Origin' }
    : { 'Vary': 'Origin' };
}

/* ---------- Laporan jawaban AI dari pengguna (tombol "Laporkan jawaban") ----------
   Disimpan di Workers KV: buat namespace (mis. "jejak-laporan") lalu ikat ke proyek Pages dengan nama variabel LAPORAN
   (Settings > Bindings > KV namespace). Laporan terlihat di dasbor Cloudflare: Storage & Databases > KV > jejak-laporan,
   atau lewat GET /tanya/daftar-laporan dengan header "Authorization: Bearer <ADMIN_LAPOR>" (variabel rahasia di Pages).
   Disimpan 180 hari. Tidak ada nama/akun; hanya ID acak perangkat yang sama dengan penghitung jatah. */
const ALASAN = ['tidak-pantas', 'keliru', 'rujukan', 'lain'];
const BATAS_LAPOR_HARIAN = 20;
const json = (obj, status, request) => new Response(JSON.stringify(obj), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...cors(request) },
});
const teks = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, n);

async function terimaLapor(request, env) {
  if (!env || !env.LAPORAN) return json({ ok: false, kode: 'belum-aktif', pesan: 'Fitur laporan belum aktif. Coba lagi nanti.' }, 503, request);
  const perangkat = teks(request.headers.get('X-Perangkat'), 64);
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(perangkat)) return json({ ok: false, pesan: 'Permintaan tidak dikenali.' }, 400, request);
  const mentah = await request.text();
  if (mentah.length > 20000) return json({ ok: false, pesan: 'Laporan terlalu panjang.' }, 413, request);
  let d; try { d = JSON.parse(mentah); } catch (e) { return json({ ok: false, pesan: 'Isi laporan tidak terbaca.' }, 400, request); }
  if (!d || !ALASAN.includes(d.alasan) || !teks(d.jawaban, 10)) return json({ ok: false, pesan: 'Isi laporan tidak lengkap.' }, 400, request);
  const kini = new Date(), hari = new Date(kini.getTime() + 7 * 3600e3).toISOString().slice(0, 10);   // hari WIB
  const kunciBatas = `batas:${hari}:${perangkat}`;
  const n = +(await env.LAPORAN.get(kunciBatas)) || 0;
  if (n >= BATAS_LAPOR_HARIAN) return json({ ok: false, pesan: 'Batas laporan hari ini sudah tercapai. Terima kasih.' }, 429, request);
  const isi = {
    diterima: kini.toISOString(), alasan: d.alasan, catatan: teks(d.catatan, 500), pertanyaan: teks(d.pertanyaan, 600),
    jawaban: teks(d.jawaban, 8000), sumber: [].concat(d.sumber || []).slice(0, 6).map(x => teks(x, 80)),
    waktuJawaban: teks(d.waktu, 40), aplikasi: d.aplikasi === 'android' ? 'android' : 'web', perangkat: perangkat.slice(0, 8) + '…',
  };
  const kunci = `lapor:${kini.toISOString()}:${crypto.randomUUID().slice(0, 8)}`;
  await env.LAPORAN.put(kunci, JSON.stringify(isi), { expirationTtl: 180 * 86400, metadata: { alasan: isi.alasan, pertanyaan: isi.pertanyaan.slice(0, 120) } });
  await env.LAPORAN.put(kunciBatas, String(n + 1), { expirationTtl: 2 * 86400 });
  return json({ ok: true }, 200, request);
}

async function daftarLaporan(request, env) {
  const kunci = env && env.ADMIN_LAPOR, minta = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!env || !env.LAPORAN || !kunci || minta !== kunci) return new Response('Tidak ditemukan', { status: 404 });
  const daftar = await env.LAPORAN.list({ prefix: 'lapor:', limit: 1000 });
  const terbaru = daftar.keys.map(k => k.name).sort().reverse().slice(0, 50);
  const isi = await Promise.all(terbaru.map(async k => ({ kunci: k, ...(JSON.parse(await env.LAPORAN.get(k) || '{}')) })));
  return new Response(JSON.stringify({ jumlah: daftar.keys.length, terbaru: isi }, null, 1), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}

export async function onRequest({ request, params, env }) {
  const jalur = [].concat(params.jalur || []).join('/');
  if (jalur === 'lapor') {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(request) });
    if (request.method !== 'POST') return new Response('Metode tidak didukung', { status: 405, headers: cors(request) });
    try { return await terimaLapor(request, env); }
    catch (e) { return json({ ok: false, pesan: 'Laporan belum tersimpan. Coba lagi nanti.' }, 500, request); }
  }
  if (jalur === 'daftar-laporan' && request.method === 'GET') return daftarLaporan(request, env);
  const metode = BOLEH[jalur];
  if (!metode) return new Response('Tidak ditemukan', { status: 404 });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(request) });   // preflight dari APK
  if (request.method !== metode) return new Response('Metode tidak didukung', { status: 405, headers: cors(request) });

  const kepala = new Headers({ 'Origin': ASAL_SITUS, 'X-Perangkat': request.headers.get('X-Perangkat') || '' });
  if (metode === 'POST') kepala.set('Content-Type', 'application/json');
  let jawab;
  try {
    jawab = await fetch(`${(env && env.TANYA_WORKER) || WORKER}/${jalur}`, {
      method: metode, headers: kepala, body: metode === 'POST' ? await request.text() : undefined,
    });
  } catch (e) {
    return new Response(JSON.stringify({ kode: 'koneksi', pesan: 'Layanan tanya tidak bisa dihubungi. Coba lagi sebentar lagi.' }),
      { status: 502, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors(request) } });
  }
  return new Response(jawab.body, {
    status: jawab.status,
    headers: { 'Content-Type': jawab.headers.get('Content-Type') || 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...cors(request) },
  });
}
