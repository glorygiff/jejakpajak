/* Jejak Pajak — tab "Tanya AI" (versi web dan APK).
 *
 * Dimuat SETELAH skrip utama index.html dan memakai fungsi/data milik skrip itu (ALL, BYID, NASKAH, cite, mdLite, …).
 * Cukup satu baris sebelum </body>:   <script src="tanya.js"></script>
 * Permintaan dikirim ke /tanya/... di situs sendiri (Pages Function functions/tanya/[[jalur]].js), yang meneruskannya
 * ke Worker "jejak-tanya". Alamat lain bisa dipaksa dengan window.JEJAK_TANYA; APK memakainya untuk menunjuk ke
 * https://jejakpajak.pages.dev/tanya (Pages Function yang sama, dengan izin CORS untuk alamat halaman APK).
 *
 * Alur: cari potongan pasal yang relevan di data aplikasi sendiri (maks. 6) → kirim pertanyaan + potongan ke perantara
 * → perantara memotong kuota, menyusun prompt, dan memanggil DeepSeek → jawaban dialirkan ke sini beserta rujukannya.
 * API key DeepSeek tidak ada di aplikasi.
 */
(function () {
  'use strict';
  const ALAMAT = String(window.JEJAK_TANYA || 'tanya').trim().replace(/\/+$/, '');
  if (!ALAMAT || typeof ALL === 'undefined' || typeof NASKAH === 'undefined') return;

  /* ---------- Batas (harus sama atau lebih kecil dari batas di Worker) ---------- */
  const AMBANG = 0.5, MAKS_TANYA = 500, MAKS_POTONGAN = 6, MAKS_PER_ATURAN = 2, MAKS_TEKS = 2400, MAKS_TOTAL = 15000;
  // Tambahan sesudah pencarian: bunyi pasal dari aturan pengubah dan ringkasan AI aturan inti.
  // Biasa: maks. 8 potongan / 20.000 huruf. Mode luas (pertanyaan "aspek apa saja"): maks. 14 potongan / 34.000 huruf.
  const BIASA = { maks: 8, total: 19500, ubah: 2 }, LUAS = { maks: 22, isi: 20, total: 44000, ubah: 2, jangkar: 3 }, MAKS_RINGKAS = 1400, MAKS_RINGKAS_UBAH = 2400;
  // G. Aspek baku untuk pertanyaan luas tentang usaha/sektor: pasal pasti yang selalu ikut, supaya cakupan tidak bergantung
  //    pada aspek yang dipilih AI. "pilih": pilih potongan yang memuat pola ini (pasal panjang yang terpecah).
  const POLA_USAHA = /usaha|bisnis|perusahaan|sektor|industri|dagang|toko|pabrik|umkm|peternak|pertani|perkebun|perikan|kehutan|tambak|restoran|kontraktor|ternak|tani|kebun/i;
  // Penanda pertanyaan yang meminta gambaran luas (dipakai bersama POLA_USAHA sebagai cadangan penilaian AI)
  const POLA_LUAS = /\baspek\b|apa saja|apa aja|pajak apa|jenis(-jenis)? pajak|perlakuan (perpajakan|pajak)|kewajiban (perpajakan|pajak)\b(?!\s*(pph|ppn|spt|pasal))/i;
  const POLA_PRIMER = /ternak|peternak|tani|pertanian|kebun|perkebunan|ikan|perikanan|tambak|hutan|kehutanan|sawit|padi|unggas|sapi|ayam|kambing|nelayan/i;
  const ASPEK_BAKU = [
    { nama: 'Kewajiban umum: tarif PPh badan dan orang pribadi (Pasal 17)', pasal: [['uu-7-2021', /Pasal 17 \(1\/2\)$/]] },
    { nama: 'Kewajiban umum: pengurangan tarif 50% untuk badan beromzet sampai Rp50 miliar (UU PPh Pasal 31E)', pasal: [['uu-36-2008', /› Pasal 31E$/]], tetap: true },
    { nama: 'Kewajiban umum: PPh final omzet (peredaran bruto) tertentu 0,5% dan siapa yang boleh memakainya',
      pasal: [['pp-20-2026', /› Pasal 56$/], ['pp-20-2026', /› Pasal 57$/]] },
    { nama: 'Kewajiban umum: PPh final 0,5% saat dipotong/dipungut pembeli (Surat Keterangan)', pasal: [['pmk-164-2023', /^Pasal 8 \(1\/2\)$/]] },
    { nama: 'Kewajiban umum: PPh final persewaan tanah/bangunan (10%)', pasal: [['pp-34-2017', /^Pasal 4$/]] },
    { nama: 'Kewajiban umum: PPh final jasa konstruksi', pasal: [['pp-9-2022', /Pasal 3$/]] },
    { nama: 'Kewajiban umum: PPh Pasal 23 atas jasa lain', pasal: [['pmk-141-2015', /^Pasal 1 \(1\/5\)$/]] },
    { nama: 'Kewajiban umum: PPh Pasal 21 karyawan, tarif efektif bulanan/TER (PP 58/2023 Pasal 2)', pasal: [['pp-58-2023', /^Pasal 2$/]] },
    { nama: 'Kewajiban umum: tarif PPN 12% dengan DPP nilai lain 11/12 untuk barang/jasa non-mewah (PMK 131/2024)', bukanPrimer: true,
      pasal: [['pmk-131-2024', /^Pasal 2$/], ['pmk-131-2024', /^Pasal 3$/]] },
    { nama: 'Kewajiban umum: pembukuan atau pencatatan (UU KUP Pasal 28)', pasal: [['uu-28-2007', /› Pasal 28$/]] },
    { nama: 'Sektor primer: penyusutan bidang usaha tertentu (kehutanan, perkebunan tanaman keras, peternakan)', primer: true,
      pasal: [['pmk-72-2023', /^Pasal 12$/], ['pmk-72-2023', /^Pasal 13$/]] },
    { nama: 'Khusus peternakan: kriteria ternak yang PPN-nya dibebaskan', syarat: /ternak/i,
      pasal: [['pmk-142-2017', /› Pasal 5$/], ['pmk-267-2015', /^Pasal 5$/]] },
    { nama: 'Sektor primer: PPh Pasal 22 atas pembelian hasil pertanian/perkebunan/peternakan/perikanan (0,25%)', primer: true,
      pasal: [['pmk-51-2025', /^Pasal 3/, /hasil kehutanan, perkebunan, pertanian, peternakan/]] },
    { nama: 'Sektor primer: PPN dibebaskan atas barang hasil/sarana sektor ini (PP 49/2022 Pasal 6)', primer: true, pasal: [['pp-49-2022', /^Pasal 6/, 'sektor']] },
    { nama: 'Sektor primer: PPN dibebaskan: kebutuhan pokok (beras, daging, telur, susu, buah, sayur)', primer: true, pasal: [['pp-49-2022', /^Pasal 7$/]] },
    { nama: 'Sektor primer: Pajak Masukan atas penyerahan yang dibebaskan PPN', primer: true, pasal: [['pp-49-2022', /^Pasal 29$/]] },
  ];
  // Pasal yang menyesatkan bila dibaca tanpa pasangannya: [id, label pasal, label pasangan].
  // PMK 131/2024 Pasal 2 (12% x harga jual) hanya untuk barang mewah; barang/jasa lain memakai Pasal 3 (12% x 11/12).
  const PASANGAN = [['pmk-131-2024', 'Pasal 2', 'Pasal 3'], ['pmk-131-2024', 'Pasal 3', 'Pasal 2']];
  function tambahPasangan(pot, maks, batasHuruf) {
    const hasil = pot.slice();
    const huruf = () => hasil.reduce((t, p) => t + p.teks.length, 0);
    for (const [id, a, b] of PASANGAN) {
      const i = hasil.findIndex(p => p.id === id && p.label === a);
      if (i < 0 || hasil.some(p => p.id === id && p.label === b)) continue;
      const r = BYID[id], N = NASKAH[id], g = N && N.segs.find(x => x.l === b);
      if (!r || !g) continue;
      if (hasil.length >= maks || huruf() + Math.min(g.t.length, MAKS_TEKS) > batasHuruf) {
        const j = hasil.map(p => !p.baku).lastIndexOf(true); if (j <= i) continue; hasil.splice(j, 1);
        if (huruf() + Math.min(g.t.length, MAKS_TEKS) > batasHuruf) continue;
      }
      hasil.splice(i + 1, 0, { ...buatPot(r, b, g.t.slice(0, MAKS_TEKS), '', hasil[i].aspek), ...(hasil[i].baku ? { baku: true } : {}) });
    }
    return hasil;
  }
  const KUNCI_PERANGKAT = 'jejak-aturan-pajak:perangkat:v1';
  const KUNCI_RIWAYAT = 'jejak-aturan-pajak:tanya-riwayat:v1';
  const CONTOH = [
    'Berapa batas lebih bayar untuk restitusi dipercepat?',
    'Siapa saja yang boleh menjadi kuasa wajib pajak?',
    'Bagaimana menghitung PPh Pasal 21 bulanan dengan tarif efektif rata-rata?',
    'Apa sanksi bila terlambat menyampaikan SPT Masa?',
  ];

  /* ---------- Identitas perangkat (acak, hanya untuk menghitung jatah harian) ---------- */
  function idPerangkat() {
    let id = '';
    try { id = localStorage.getItem(KUNCI_PERANGKAT) || ''; } catch (e) {}
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(id)) {
      id = (crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')).replace(/-/g, '');
      try { localStorage.setItem(KUNCI_PERANGKAT, id); } catch (e) {}
    }
    return id;
  }
  const PERANGKAT = idPerangkat();

  /* ---------- Pencarian potongan pasal ---------- */
  const KATA_UMUM = new Set(('apa apakah bagaimana bagaimanakah berapa berapakah kapan siapa mengapa kenapa dimana mana manakah di ke dari yang dan atau ' +
    'untuk dengan pada dalam oleh itu ini adalah ialah ada jika kalau bila apabila saya aku kami kita anda kamu bisa dapat sudah belum akan masih juga saja ' +
    'tersebut tentang terkait menurut aturan peraturan ketentuan tolong jelaskan jelaskanlah sebutkan mohon seperti sebagai karena maka lebih per nya lah kah ' +
    'dong ya tidak bukan boleh sama antara setelah sebelum sampai hingga terhadap bagi para hal cara jadi tadi agar supaya serta namun tetapi tapi saat ketika ' +
    'secara sesuai berdasarkan apa saja dimaksud maksud arti pengertian berlaku sekarang terbaru baru lama bagaimanakah gimana berapakah adakah apakah ' +
    'dibaca baca membaca detil detail rinci rinciannya step langkah langkahnya tahapan memiliki punya mempunyai kemudian lalu melalui langsung perlu ' +
    'mana dan/atau contoh misal misalnya kasus sebuah suatu seorang ingin mau bantu tolong kira kira-kira ' +
    'juta miliar milyar ribu rupiah setahun sebulan sehari tahun bulan sekaligus ' +
    // kata umum bahasa Inggris
    'what which who whom whose when where why how the and for are was were with from this that these those does did have has had ' +
    'can could should would will shall may might must into onto about there their they them your you our its not any all some ' +
    'please explain tell much many also than then just only per ' +
    'aspek unsur hal terkait sekalian dasar aturannya ketentuannya jenis apa').split(' '));
  const POLA_NOMOR = /\b(uu|pp|perppu|perpu|perpres|pmk|kmk|per|kep|se|peng)\s*[-.]?\s*(?:nomor\s*|no\.?\s*)?(\d+[a-z]?)(?:\s*\/\s*pj(?:\.\d+)?)?\s*(?:\/|\s+tahun\s+|\s+)\s*(\d{4})\b|\b(\d+)\s*\/\s*(pmk|kmk)(?:\.\d+)?\s*\/\s*(\d{4})\b/gi;

  // Cocokkan bentuk singkat ("PMK 164/2023", "PER 11/PJ/2025") dengan kutipan aturan di database
  let PETA_KUTIPAN = null;
  const kunciKutipan = t => norm(String(t)).replace(/nomor|no\.|tahun/g, ' ').replace(/[^a-z0-9]+/g, '');
  function cariKutipan(t) {
    if (!PETA_KUTIPAN || PETA_KUTIPAN.n !== ALL.length) { PETA_KUTIPAN = { n: ALL.length, m: new Map() }; ALL.forEach(r => PETA_KUTIPAN.m.set(kunciKutipan(cite(r)), r.id)); }
    return PETA_KUTIPAN.m.get(kunciKutipan(t)) || null;
  }
  function rujukanDalam(q) {
    const ids = new Set(); let m; POLA_NOMOR.lastIndex = 0;
    while ((m = POLA_NOMOR.exec(q))) {
      const teks = m[1] ? `${m[1].toUpperCase()} ${m[2]}${/^(per|se|kep|peng)$/i.test(m[1]) ? '/PJ' : ''}/${m[3]}` : `${m[4]}/${m[5].toUpperCase()}/${m[6]}`;
      const id = (typeof resolveRef === 'function' && resolveRef(teks)) || (m[1] && resolveRef(`${m[1].toUpperCase()} ${m[2]}/${m[3]}`)) || cariKutipan(teks) || (m[1] && cariKutipan(`${m[1]} ${m[2]}/${m[3]}`));
      if (id) ids.add(id);
    }
    return ids;
  }
  function istilahDari(q) {
    const bersih = norm(q).replace(POLA_NOMOR, ' ').replace(/[^a-z0-9%\s]/g, ' ');
    const semua = bersih.split(/\s+/).filter(Boolean);
    const AWAL_ANGKA = /^(pph|pasal|ppn|ayat|huruf|pmk|pp|uu|per|se|kep)$/;
    const kata = semua.map(w => w.replace(/(nya|kah|lah)$/, ''))
      .filter((w, i) => w && !KATA_UMUM.has(w) && (/^\d+$/.test(w) ? AWAL_ANGKA.test(semua[i - 1] || '') : w.length >= 3));
    const unik = [...new Set(kata)].slice(0, 16);
    // frasa dua kata yang berdampingan memberi bobot tambahan (mis. "lebih bayar", "kuasa wajib")
    const frasa = [];
    for (let i = 0; i < kata.length - 1; i++) frasa.push(kata[i] + ' ' + kata[i + 1]);
    return { kata: unik, frasa: [...new Set(frasa)].slice(0, 8) };
  }
  // Singkatan yang lazim ditanyakan tetapi ditulis lengkap di naskah (melengkapi SYNONYMS milik aplikasi)
  const SINGKATAN = {
    spt: ['spt', 'surat pemberitahuan'], sp2dk: ['sp2dk', 'permintaan penjelasan atas data'], pkp: ['pkp', 'pengusaha kena pajak'],
    wp: ['wajib pajak'], dpp: ['dpp', 'dasar pengenaan pajak'], stp: ['stp', 'surat tagihan pajak'], skp: ['skp', 'surat ketetapan pajak'],
    skpkb: ['skpkb', 'surat ketetapan pajak kurang bayar'], skplb: ['skplb', 'surat ketetapan pajak lebih bayar'], lhp: ['lhp', 'laporan hasil pemeriksaan'],
    ptkp: ['ptkp', 'penghasilan tidak kena pajak'], bupot: ['bupot', 'bukti pemotongan'], nik: ['nik', 'nomor induk kependudukan'],
    nitku: ['nitku', 'nomor identitas tempat kegiatan usaha'], efaktur: ['e faktur', 'faktur pajak elektronik'], terlambat: ['terlambat', 'jangka waktu', 'tidak disampaikan'],
    bayar: ['bayar', 'pembayaran'], lapor: ['lapor', 'pelaporan', 'disampaikan'], restitusi: ['restitusi', 'pengembalian pendahuluan', 'kelebihan pembayaran'],
  };
  SINGKATAN.telat = ['telat', 'terlambat', 'jangka waktu', 'tidak disampaikan'];
  Object.assign(SINGKATAN, {
    omset: ['omset', 'omzet', 'peredaran bruto'], omzet: ['omzet', 'omset', 'peredaran bruto'],
    changer: ['changer', 'penukaran mata uang', 'valuta asing', 'pedagang valuta asing'], valas: ['valas', 'valuta asing'],
    kupva: ['kupva', 'penukaran valuta asing', 'pedagang valuta asing'],
    marketplace: ['marketplace', 'lokapasar', 'perdagangan melalui sistem elektronik', 'pmse', 'penyelenggara sistem elektronik'],
    online: ['online', 'daring', 'sistem elektronik', 'pmse'], ecommerce: ['perdagangan melalui sistem elektronik', 'pmse', 'lokapasar'],
    menjual: ['menjual', 'penjualan', 'penyerahan'], jualan: ['penjualan', 'penyerahan'], dagang: ['perdagangan', 'pedagang'],
    gaji: ['gaji', 'penghasilan sehubungan dengan pekerjaan'], karyawan: ['karyawan', 'pegawai'],
  });
  // Kata yang menandai pertanyaan perpajakan. Bila ada, pertanyaan panjang berisi banyak kata cerita tetap diproses.
  // Penanda pertanyaan pajak berbahasa asing: langsung lewat tahap kata kunci supaya diterjemahkan ke istilah peraturan.
  const JANGKAR_ASING = new Set(('tax taxes taxation taxable taxpayer taxpayers vat gst withholding income dividend dividends royalty royalties ' +
    'pricing deductible deduction deductions payroll refund penalty penalties invoice invoices treaty expatriate expat').split(' '));
  const JANGKAR = new Set(([...JANGKAR_ASING].join(' ') + ' ' + 'pajak perpajakan pph ppn ppnbm spt npwp nitku nik pkp faktur efaktur bupot omset omzet peredaran umkm restitusi sp2dk ' +
    'pemeriksaan keberatan banding gugatan sanksi denda bunga tarif coretax djp kpp meterai pbb bphtb natura tunjangan penghasilan dividen royalti ' +
    'pemotongan pemungutan potong pungut setor penyetoran lapor pelaporan kup ptkp skp skpkb skplb stp lhp dpp ' +
    'pmse pembukuan pencatatan').split(' '));
  const altIstilah = w => SINGKATAN[w] || ((typeof SYNONYMS !== 'undefined' && SYNONYMS[w]) ? SYNONYMS[w] : [w]);

  // Imbuhan sederhana: pertanyaan memakai kata kerja ("menyampaikan", "menghitung"), naskah memakai kata benda
  // ("penyampaian", "penghitungan"). Kata dipangkas ke kemungkinan kata dasarnya, lalu dicocokkan dengan imbuhan apa pun.
  function akarKata(w) {
    if (w.length < 6 || /[\d\s]/.test(w)) return [];
    const hasil = new Set();
    const pre = [[/^meny(?=[aiueo])/, 's'], [/^peny(?=[aiueo])/, 's'], [/^meng(?=[aiueo])/, ['k', '']], [/^peng(?=[aiueo])/, ['k', '']],
      [/^meng/, ''], [/^peng/, ''], [/^mem(?=[aiueo])/, 'p'], [/^pem(?=[aiueo])/, 'p'], [/^mem/, ''], [/^pem/, ''],
      [/^men(?=[aiueo])/, 't'], [/^pen(?=[aiueo])/, 't'], [/^men/, ''], [/^pen/, ''], [/^me/, ''], [/^pe/, ''], [/^per/, ''],
      [/^di/, ''], [/^ter/, ''], [/^ber/, '']];
    let dasar = [];
    for (const [re, ganti] of pre) if (re.test(w)) { (Array.isArray(ganti) ? ganti : [ganti]).forEach(g => dasar.push(w.replace(re, g))); break; }
    const adaAwalan = dasar.length > 0;
    if (!adaAwalan) dasar = [w];
    for (let d of dasar) {
      d = d.replace(/nya$/, '');
      const pangkas = adaAwalan ? d.replace(/(kan|an|i)$/, '') : d.replace(/(kan|an)$/, '');
      [d, pangkas].forEach(x => { if (x.length >= 4) hasil.add(x); });
    }
    hasil.delete(w);
    return [...hasil];
  }
  function regexAkar(r) {
    const s = r.replace(/[^a-z]/g, ''); if (s.length < 4) return null;
    const alt = [`(?:me|mem|men|meng|pe|pem|pen|peng|per|di|ter|ber|ke|se)?${s}`];
    const nasal = { s: 'ny', p: 'm', t: 'n', k: 'ng' }[s[0]];
    if (nasal) alt.push(`(?:me|pe)${nasal}${s.slice(1)}`);
    const re = new RegExp(`(^|[^a-z0-9])((?:${alt.join('|')}))`, 'g'); re.word = r; return re;
  }
  function regexIstilah(w) {
    const re = altIstilah(w).map(altRegex);
    akarKata(w).forEach(a => { const x = regexAkar(a); if (x) re.push(x); });
    return re;
  }
  const polosIstilah = w => [...altIstilah(w), ...akarKata(w).map(a => a.slice(1))];
  function teksRingkas(r) {
    return [r.ringkasan, ...(r.poin || []), ...(r.isi_pokok || []), (RINGKASAN[r.id] && RINGKASAN[r.id].teks) || ''].filter(Boolean).join('\n').trim();
  }
  // ringkasan AI terbitan (dibuat pengelola data) untuk potongan tambahan "Ringkasan AI"
  function teksRingkasAI(r) {
    const ai = (typeof RINGKASAN !== 'undefined' && RINGKASAN[r.id]) || (typeof RING_DATA !== 'undefined' && RING_DATA[r.id]);
    return String((ai && ai.teks) || '').replace(/\*\*/g, '').trim() || teksRingkas(r);
  }
  function statusTeks(r) {
    let s = STATUS[r.status] || r.status || '';
    const oleh = (ids) => ids.map(id => BYID[id] ? cite(BYID[id]) : id).join(', ');
    if (r._dicabutOleh && r._dicabutOleh.length) s += `, dicabut oleh ${oleh(r._dicabutOleh)}`;
    if (r._diubahOleh && r._diubahOleh.length) s += `, diubah oleh ${oleh(r._diubahOleh)}`;
    return s.slice(0, 80);
  }
  function jendela(teks, pos, lebar) {
    if (teks.length <= lebar) return teks;
    let s = Math.max(0, Math.min(teks.length - lebar, pos - Math.floor(lebar / 3)));
    if (s > 0) { const sp = teks.indexOf(' ', s); if (sp > 0 && sp < s + 40) s = sp + 1; }
    const e = Math.min(teks.length, s + lebar);
    return (s > 0 ? '… ' : '') + teks.slice(s, e).trim() + (e < teks.length ? ' …' : '');
  }

  /* ---------- Potongan tambahan: pasal pengubah (B), ringkasan AI (C), mode luas per aspek (A) ---------- */
  // Istilah sektor dari pertanyaan (mis. "peternakan" -> "ternak"), untuk memastikan jangkar benar-benar tentang sektornya.
  const KATA_PERTANYAAN = new Set(['aspek','perpajakan','pajak','dasar','dasarnya','hukum','hukumnya','aturan','aturannya','terkait','usaha','masukkan',
    'jawaban','saja','sekalian','kewajiban','bisnis','sektor','kegiatan','ketentuan','perusahaan','apa','berapa','bagaimana','dengan','tolong','mohon',
    'jelaskan','sebutkan','lengkap','lengkapnya','beserta','serta','dan','yang','untuk','atas','juga','dalam','mana','jenis','macam']);
  // Akar kata sektor/kegiatan dari pertanyaan (mis. "peternakan" -> "ternak"). Hanya kata yang JARANG di database
  // yang dianggap sektor: kata perintah/umum ("berikan" -> "beri", "tuliskan", "tunjukkan") muncul di hampir semua
  // aturan sehingga tidak boleh ikut menentukan bagian pasal yang dipilih. Dengan begitu hasil tidak bergantung pada
  // susunan kata pertanyaan.
  const reAkar = a => new RegExp('(?:^|[^a-z])(?:pe[rnm]?|peng|pem|di|ber)?' + a.replace(/[^a-z]/g, ''), 'i');
  const _dfAkar = new Map();
  function rasioAkar(a) {
    if (_dfAkar.has(a)) return _dfAkar.get(a);
    const re = reAkar(a), polos = a.replace(/[^a-z]/g, '');
    let df = 0;
    for (const r of ALL) { const f = NASKAH[r.id] ? NASKAH[r.id].full : ''; if ((r._idx.includes(polos) || f.includes(polos)) && (re.test(r._idx) || re.test(f))) df++; }
    const v = ALL.length ? df / ALL.length : 0; _dfAkar.set(a, v); return v;
  }
  function akarSektor(q) {
    return [...new Set(istilahDari(q).kata.filter(w => !KATA_PERTANYAAN.has(w) && !/^\d/.test(w))
      .map(w => w.replace(/^(pe[rnm]?|peng|pem)(?=[a-z]{4})/, '').replace(/(an|kan)$/, ''))
      .filter(w => w.length >= 4))].filter(a => rasioAkar(a) <= 0.3);
  }
  const reSektor = akar => akar.length ? new RegExp('(?:^|[^a-z])(?:pe[rnm]?|peng|pem|di|ber)?(?:' + akar.map(a => a.replace(/[^a-z]/g, '')).join('|') + ')', 'i') : null;
  function nomorPasal(label) {
    const m = [...String(label || '').matchAll(/Pasal\s+(\d+[A-Z]?)/g)];
    return m.length ? m[m.length - 1][1] : '';
  }
  function buatPot(r, label, teks, kunci, aspek) {
    return { id: r.id, sumber: `${cite(r)} tentang ${r.judul}`.slice(0, 150), label: String(label || '').slice(0, 110), status: statusTeks(r),
      teks: String(teks || '').replace(/[ \t]+/g, ' ').trim(), kunci: kunci || '', ...(aspek ? { aspek: String(aspek).slice(0, 70) } : {}) };
  }
  function potRingkas(r, label, aspek, maks) {
    const t = teksRingkasAI(r), m = maks || MAKS_RINGKAS;
    if (!t) return null;
    return buatPot(r, label || 'Ringkasan AI (bukan naskah pasal)', t.length > m ? t.slice(0, m).replace(/\s+\S*$/, '') + ' …' : t, '', aspek);
  }
  const pengubahDari = r => (r._diubahOleh || []).map(id => BYID[id]).filter(x => x && x.status !== 'dicabut').sort((a, b) => (+b.th || 0) - (+a.th || 0));
  const lemah = t => String(t || '').toLowerCase();
  // Bila potongan berasal dari aturan berstatus "diubah": ambil bunyi baru pasal yang sama dari aturan pengubah terbaru
  // (mis. PP 55/2022 Pasal 57 -> PP 20/2026 Pasal I › Pasal 57). Bila pasal itu tidak diubah (F): ambil pasal pengubah yang
  // paling cocok dengan istilah pertanyaan (mis. PP 20/2026 Pasal 57 untuk "peredaran bruto"), lalu ringkasan AI pengubah
  // utuh (E, sampai 2.400 huruf).
  function potonganPengubah(p, istilah) {
    const r = BYID[p.id];
    if (!r || r.status !== 'diubah' || /^Ringkasan/.test(p.label)) return [];
    const pengubah = pengubahDari(r), no = nomorPasal(p.label), out = [];
    for (const y of pengubah) {
      const N = NASKAH[y.id];
      const g = no && N ? N.segs.find(s => /›/.test(s.l) && nomorPasal(s.l) === no) : null;
      if (g) return [buatPot(y, `${g.l} (mengubah ${cite(r)} Pasal ${no})`, jendela(g.t.replace(/[ \t]+/g, ' ').trim(), 0, MAKS_TEKS), p.kunci, p.aspek)];
    }
    const y = pengubah[0];
    if (!y) return [];
    const N = NASKAH[y.id];
    // hanya untuk aturan pengubah yang ringkas (bukan undang-undang omnibus seperti UU HPP yang mengubah banyak UU sekaligus)
    if (N && N.segs.length <= 40 && istilah && istilah.length) {
      const skor = g => istilah.reduce((t, k) => t + (lemah(g.t).includes(k) ? 1 : 0), 0);
      const terbaik = N.segs.filter(g => /›/.test(g.l)).map(g => ({ g, n: skor(g) })).filter(x => x.n >= 2).sort((a, b) => b.n - a.n)[0];
      if (terbaik) out.push(buatPot(y, `${terbaik.g.l} (mengubah ${cite(r)})`, jendela(terbaik.g.t.replace(/[ \t]+/g, ' ').trim(), 0, MAKS_TEKS), p.kunci, p.aspek));
    }
    const rk = potRingkas(y, `Ringkasan AI (mengubah ${cite(r)}; bukan naskah pasal)`, p.aspek, MAKS_RINGKAS_UBAH);
    if (rk) out.push(rk);
    return out;
  }
  // Tambahkan potongan pengubah (B) tepat sesudah potongan asalnya, lalu ringkasan AI aturan inti (C), dalam batas jumlah/huruf.
  function lengkapiPotongan(potongan, batas, intiIds, istilah) {
    // E. ringkasan dari aturan berstatus "diubah" bisa usang (mis. jangka waktu PPh final lama): buang bila aturan pengubahnya ada
    let hasil = potongan.filter(p => !(/^Ringkasan/.test(p.label) && (BYID[p.id] || {}).status === 'diubah' && pengubahDari(BYID[p.id]).length));
    const ada = new Set(hasil.map(p => p.id + '|' + p.label));
    let total = hasil.reduce((t, p) => t + p.teks.length, 0), nUbah = 0;
    for (const p of [...hasil]) {
      if (nUbah >= batas.ubah || hasil.length >= batas.maks) break;
      if (p.baku) continue;   // pasal aspek baku sudah dipilih tepat (versi yang berlaku)
      let posisi = hasil.indexOf(p) + 1;
      for (const x of potonganPengubah(p, istilah)) {
        if (nUbah >= batas.ubah || hasil.length >= batas.maks) break;
        if (ada.has(x.id + '|' + x.label) || hasil.some(h => h.id === x.id && /^Ringkasan/.test(h.label) && /^Ringkasan/.test(x.label))) continue;
        if (hasil.some(h => h.id === x.id && h.label.split(' (')[0] === x.label.split(' (')[0])) continue;   // pasal yang sama sudah ada
        if (total + x.teks.length > batas.total) continue;
        hasil.splice(posisi++, 0, x); ada.add(x.id + '|' + x.label); total += x.teks.length; nUbah++;
      }
    }
    for (const id0 of intiIds) {
      if (hasil.length >= batas.maks) break;
      let r = BYID[id0];
      if (r && r.status === 'diubah' && pengubahDari(r).length) r = pengubahDari(r)[0];   // ringkasan versi terbaru
      const id = r && r.id;
      if (!r || r.status === 'dicabut' || hasil.some(h => h.id === id && /^Ringkasan/.test(h.label))) continue;
      const x = potRingkas(r, 'Ringkasan AI (bukan naskah pasal)', (hasil.find(h => h.id === id || h.id === id0) || {}).aspek);
      if (!x || total + x.teks.length > batas.total) continue;
      const akhir = Math.max(hasil.map(h => h.id).lastIndexOf(id), hasil.map(h => h.id).lastIndexOf(id0));   // di samping aturan yang sama
      hasil.splice(akhir >= 0 ? akhir + 1 : hasil.length, 0, x); total += x.teks.length;
    }
    return hasil;
  }
  // aturan yang disebut AI dan ada di database (urutan sesuai saran)
  function aturanTerverifikasi(daftar) {
    const out = [];
    (daftar || []).forEach(a => {
      const t = String(a), ids = rujukanDalam(t);
      (ids.size ? [...ids] : [resolveRef(t) || cariKutipan(t)]).forEach(id => { if (id && BYID[id] && !out.includes(id)) out.push(id); });
    });
    return out;
  }
  // Mode luas: cari per aspek (kata kunci dan aturan per aspek), maks. 2 potongan per aspek, lalu B dan C.
  function kumpulkanLuas(q, ekstra) {
    const aspek = ekstra.aspek.slice(0, 6), hasil = [], ada = new Set(), inti = [];
    let total = 0;
    const dicabut = p => (BYID[p.id] || {}).status === 'dicabut';
    // 1) jangkar: pencarian atas pertanyaan asli (dengan istilah topik, mis. "peternakan") supaya aturan KHUSUS sektor
    //    (mis. PP 49/2022 Pasal 6 pembebasan PPN ternak/pakan) selalu ikut, walau nama aspek dari AI bersifat umum
    const nama0 = 'Ketentuan khusus yang menyebut kegiatan/sektor dalam pertanyaan';
    const akar = akarSektor(q), reSek = reSektor(akar), memuatSektor = t => !reSek || reSek.test(lemah(t));
    //    Calon jangkar dikumpulkan dulu, tetapi baru dimasukkan SETELAH aspek baku, supaya pasal pasti tidak tergeser oleh
    //    batas huruf (hasil pencarian bergantung pada susunan kata pertanyaan; aspek baku tidak).
    const calonJangkar = cariPotongan(q, ekstra).potongan
      .filter(p => !dicabut(p) && !/^Ringkasan/.test(p.label) && memuatSektor(p.teks));   // jangkar harus menyebut sektornya
    // 2) aspek baku (G) untuk pertanyaan tentang usaha/sektor: pasal pasti (tarif badan, sewa 10%, konstruksi, PPh 23,
    //    dan untuk sektor primer: PPh 22 0,25%, PPN bahan pokok, pajak masukan)
    const baku = POLA_USAHA.test(q) ? ASPEK_BAKU.filter(b => (!b.primer || POLA_PRIMER.test(q)) && (!b.bukanPrimer || !POLA_PRIMER.test(q)) && (!b.syarat || b.syarat.test(q))) : [];
    for (const b of baku) {
      for (const [id, pola, isi] of b.pasal) {
        const r = BYID[id], N = NASKAH[id];
        if (!r || !N || r.status === 'dicabut') continue;
        const pilih = isi === 'sektor' ? reSek : isi;
        if (isi === 'sektor' && !pilih) continue;
        const cocok = N.segs.filter(x => pola.test(x.l) && !ada.has(id + '|' + x.l) && (!pilih || pilih.test(x.t.replace(/\s+/g, ' '))));
        // Untuk pelaku usaha, yang lazim relevan adalah PENYERAHAN (penjualan) di dalam negeri, bukan impor: bila ada
        // beberapa bagian pasal yang memuat sektornya, utamakan bagian yang istilah sektornya berada di bawah ketentuan
        // "atas penyerahannya" (mis. PP 49/2022 Pasal 6 ayat (2), bukan ayat (1) tentang impor).
        const posPenyerahan = x => { const tt = x.t.replace(/\s+/g, ' '), ps = pilih ? tt.search(pilih) : -1, pp = tt.search(/atas penyerahannya|yang diserahkan|atas penyerahan/i);
          return pilih && pp >= 0 && ps > pp && ps - pp < MAKS_TEKS - 400 ? pp : -1; };
        const g = (pilih && cocok.find(x => posPenyerahan(x) >= 0)) || cocok[0];
        if (!g) continue;
        const tg = g.t.replace(/\s+/g, ' '), pp = posPenyerahan(g);
        const t = g.t.replace(/[ \t]+/g, ' ').trim(), m = pp >= 0 ? Math.max(0, pp - 120) : pilih ? Math.max(0, tg.search(pilih) - 300) : 0;
        const p = { ...buatPot(r, g.l, jendela(t.replace(/\s+/g, ' '), Math.max(0, m), MAKS_TEKS), '', b.nama.slice(0, 70)), baku: true };
        // pasal yang diketahui belum pernah diubah walau aturannya berstatus "diubah" (mis. UU PPh Pasal 31E)
        if (b.tetap) p.status = 'pasal ini masih berlaku (tidak ikut diubah)';
        const key = p.id + '|' + p.label;
        if (ada.has(key) || total + p.teks.length > LUAS.total - 6000) continue;
        ada.add(key); hasil.push(p); total += p.teks.length;
      }
    }
    // 1b) jangkar dimasukkan dengan sisa batas huruf
    let nJangkar = 0;
    for (const p of calonJangkar) {
      if (nJangkar >= LUAS.jangkar) break;
      const key = p.id + '|' + p.label;
      if (ada.has(key) || total + p.teks.length > LUAS.total - 6000) continue;
      ada.add(key); hasil.push({ ...p, aspek: nama0 }); total += p.teks.length; nJangkar++;
    }
    // 3) per aspek dari AI: kumpulkan calon tiap aspek, lalu isi bergiliran (1 per aspek per putaran, maks. 3 per aspek)
    //    sampai LUAS.isi potongan, sehingga sisa 2 tempat untuk pasal pengubah / ringkasan AI
    const calon = aspek.map(a => cariPotongan(a.nama, { kata_kunci: a.kata_kunci || [], aturan: a.aturan || [] }, { tanpaTopik: true }).potongan
      .filter(p => !dicabut(p)).map(p => ({ ...p, aspek: a.nama.slice(0, 70) })));
    const dipakai = aspek.map(() => 0);
    for (let putaran = 0; putaran < 3; putaran++) {
      for (let k = 0; k < aspek.length; k++) {
        if (hasil.length >= LUAS.isi) break;
        while (calon[k].length) {
          const p = calon[k].shift(), key = p.id + '|' + p.label;
          if (ada.has(key) || total + p.teks.length > LUAS.total - 6000) continue;
          ada.add(key); hasil.push(p); total += p.teks.length; dipakai[k]++; break;
        }
      }
    }
    // urutkan menurut aspek (jangkar dulu), urutan di dalam aspek tetap
    const urut = [nama0, ...aspek.map(a => a.nama.slice(0, 70)), ...baku.map(b => b.nama.slice(0, 70))];
    hasil.sort((x, y) => urut.indexOf(x.aspek) - urut.indexOf(y.aspek));
    aspek.forEach(a => {
      const v = aturanTerverifikasi(a.aturan).find(id => BYID[id].status !== 'dicabut' && hasil.some(h => h.id === id));
      if (v && !inti.includes(v)) inti.push(v);
    });
    const istilah = [...new Set([...istilahDari(q).kata, ...aspek.flatMap(a => (a.kata_kunci || []).flatMap(k => lemah(k).split(/\s+/)))])]
      .filter(k => k.length >= 4);
    return lengkapiPotongan(hasil, LUAS, inti, istilah);
  }

  function cariPotongan(q, ekstra, opsi) {
    let { kata, frasa } = istilahDari(q);
    const kataPengguna = new Set(kata);
    const rujuk = rujukanDalam(q);
    // Saran dari tahap kata kunci AI: hanya aturan yang benar-benar ada di database yang dipakai.
    const saran = new Set();
    if (ekstra) {
      (ekstra.aturan || []).forEach(a => {
        const t = String(a), ids = rujukanDalam(t);
        if (ids.size) ids.forEach(id => saran.add(id)); else { const id = resolveRef(t) || cariKutipan(t); if (id) saran.add(id); }
      });
      rujuk.forEach(id => saran.delete(id));
      const tambahan = (ekstra.kata_kunci || []).map(x => norm(String(x)).replace(/[^a-z0-9%\s]/g, ' ').replace(/\s+/g, ' ').trim())
        .filter(x => x.length >= 3 && !KATA_UMUM.has(x));
      kata = [...new Set([...tambahan, ...kata])].slice(0, 22);
    }
    if (!kata.length && !rujuk.size && !saran.size) return { potongan: [], kata };
    const grup = kata.map(w => ({ w, re: regexIstilah(w), polos: polosIstilah(w) }));
    // frasa dua kata, termasuk bentuk panjangnya ("spt masa" → "surat pemberitahuan masa")
    const reFrasa = frasa.map(f => {
      const [a, b] = f.split(' ');
      const varian = [];
      altIstilah(a).forEach(x => altIstilah(b).forEach(y => varian.push(`${x} ${y}`)));
      return { f, re: varian.slice(0, 12).map(altRegex) };
    });
    const isiPenuh = r => (NASKAH[r.id] ? NASKAH[r.id].full : '');

    // 1) bobot istilah (idf) — hitung kasar dengan includes supaya cepat di 30 MB teks
    const nDok = ALL.length;
    grup.forEach(g => {
      let df = 0;
      for (const r of ALL) if (g.polos.some(a => r._idx.includes(a) || isiPenuh(r).includes(a))) df++;
      g.df = df; g.bobot = df ? Math.log(1 + nDok / df) : 0;
    });
    const aktif = grup.filter(g => g.df > 0);
    if (!aktif.length && !rujuk.size && !saran.size) return { potongan: [], kata };
    // Bobot seluruh istilah pertanyaan; istilah yang tidak ada di database sama sekali dihitung bobot maksimal,
    // supaya pertanyaan di luar topik ("resep nasi goreng") tidak lolos hanya karena satu kata kebetulan cocok.
    const bobotSemua = grup.reduce((t, g) => t + (g.df ? g.bobot : Math.log(1 + nDok)), 0) || 1;
    const bobotAktif = aktif.reduce((t, g) => t + g.bobot, 0) || 1;
    const adaJangkar = !!ekstra || kata.some(w => JANGKAR.has(w));
    // Istilah topik: kata dari pertanyaan pengguna sendiri yang jarang muncul di database (mis. "peternakan", "kripto").
    // Aturan pajak yang memuatnya dijamin ikut dibaca, supaya tidak tergeser aturan umum yang disarankan AI.
    // Kelangkaan dihitung dari kemunculan kata itu sendiri (tanpa variasi imbuhan), supaya "peternakan" tidak dianggap umum.
    // Hanya untuk pertanyaan kasus (yang lewat tahap kata kunci AI): pertanyaan singkat sudah tertangani penilaian biasa.
    // Mode luas tidak memakai istilah topik: tiap aspek dicari dengan kata kunci dan aturannya sendiri.
    const topik = !ekstra || (opsi && opsi.tanpaTopik) ? [] : aktif.filter(g => kataPengguna.has(g.w) && !JANGKAR.has(g.w) && !/\s/.test(g.w)).map(g => {
      const akar = akarKata(g.w).filter(a => a.length >= 5), cari = [g.w, ...akar];
      const reT = cari.map(altRegex);
      let dfT = 0;
      for (const r of ALL) { const f = isiPenuh(r); if (cari.some(a => r._idx.includes(a) || f.includes(a)) && reT.some(a => matchAlt(r._idx, a) || (f && matchAlt(f, a)))) dfT++; }
      return { g, dfT };
    }).filter(x => x.dfT > 0 && x.dfT / nDok <= 0.04).sort((a, b) => a.dfT - b.dfT).slice(0, 2).map(x => x.g);
    // Database juga memuat undang-undang non-pajak sebagai rujukan (UU Peternakan, UU Pangan); bobotnya diturunkan.
    const AT_PAJAK = /pajak|pph|ppn|ppnbm|penghasilan|perpajakan|meterai|pabean|fiskal|harmonisasi|penyusutan/;
    const aturanPajak = r => /^(PMK|KMK|PER|SE|KEP|PENG)$/i.test(String(r.jenis)) || AT_PAJAK.test(norm(r.judul || ''));

    // 2) nilai tiap aturan
    const kandidat = [];
    for (const r of ALL) {
      let skor = 0, cocok = 0, kenaTopik = 0;
      const full = isiPenuh(r);
      for (const g of aktif) {
        const diKepala = g.re.some(a => matchAlt(r._head, a));
        const diIdx = diKepala || g.re.some(a => matchAlt(r._idx, a));
        const diIsi = !diIdx && full && g.polos.some(a => full.includes(a)) && g.re.some(a => matchAlt(full, a));
        if (diKepala) { skor += g.bobot * 3; cocok++; } else if (diIdx) { skor += g.bobot * 1.6; cocok++; } else if (diIsi) { skor += g.bobot * 0.35; cocok++; }
        if (topik.includes(g) && (diKepala || diIdx || diIsi)) kenaTopik += full ? Math.min(20, g.re.reduce((t, a) => t + hitung(full, a, 20), 0)) + (diIdx ? 5 : 0) : (diIdx ? 5 : 1);
      }
      const dirujuk = rujuk.has(r.id), disarankan = saran.has(r.id);
      if (!cocok && !dirujuk && !disarankan) continue;
      skor *= 0.5 + cocok / Math.max(1, aktif.length);
      skor += ({ berlaku: 1.2, diubah: 0.5, belum: 0.2, dicabut: -1.2 })[r.status] || 0;
      skor += Math.max(0, Math.min(1, ((+r.th || 1983) - 1983) / 43)) * 0.8;
      if (dirujuk) skor += 100;
      if (disarankan) skor += 30;
      if (!aturanPajak(r) && !dirujuk) skor *= 0.5;
      kandidat.push({ r, skor, kenaTopik });
    }
    kandidat.sort((a, b) => b.skor - a.skor);
    const atas = kandidat.slice(0, 24);
    // tambahkan aturan pajak (tidak dicabut) yang paling banyak memuat istilah topik, walau nilainya di luar 24 besar
    if (topik.length) kandidat.filter(k => k.kenaTopik >= 5 && !atas.includes(k) && aturanPajak(k.r) && k.r.status !== 'dicabut')
      .sort((a, b) => b.kenaTopik - a.kenaTopik).slice(0, 6).forEach(k => atas.push(k));
    const skorAturanMaks = atas.length ? Math.max(1, atas[0].skor) : 1;

    // 3) nilai tiap pasal/bagian di aturan teratas
    const calon = [];
    for (const { r, skor: skorAturan } of atas) {
      const N = NASKAH[r.id];
      const bagian = N ? N.segs.map(g => ({ l: g.l, t: g.t, n: g.n })) : [];
      const ring = teksRingkas(r);
      if (ring) bagian.push({ l: 'Ringkasan', t: ring, n: norm(ring), ringkasan: true });
      for (const b of bagian) {
        let s = 0, cocok = 0, liput = 0, pos = -1, kunciTerbaik = null, bobotTerbaik = 0, adaTopik = false;
        for (const g of aktif) {
          let c = 0;
          for (const a of g.re) {
            const h = hitung(b.n, a, 20);
            if (h) { c += h; if (pos < 0) { a.lastIndex = 0; const m = a.exec(b.n); if (m) pos = m.index; } }
          }
          if (c) { cocok++; liput += g.bobot; s += g.bobot * (1 + Math.log(c)); if (g.bobot > bobotTerbaik) { bobotTerbaik = g.bobot; kunciTerbaik = g.w; } if (topik.includes(g)) adaTopik = true; }
        }
        for (const f of reFrasa) if (f.re.some(a => matchAlt(b.n, a))) s += 3;
        const dirujuk = rujuk.has(r.id), disarankan = saran.has(r.id);
        if (!cocok && !((dirujuk || disarankan) && b.ringkasan)) continue;
        s *= 0.4 + cocok / Math.max(1, aktif.length);
        if (b.ringkasan) s *= 0.9;
        if (b.t.length < 120) s *= 0.6;   // potongan sangat pendek (judul bab, dsb.) jarang menjawab
        if (!dirujuk) s *= ({ dicabut: 0.55, diubah: 0.85 })[r.status] || 1;   // utamakan aturan yang masih berlaku
        if (!dirujuk && !aturanPajak(r)) s *= 0.6;
        const panjang = aktif.length >= 5;
        if (panjang && /^(Pasal I › )?Pasal 1\b(?! *\d)/.test(String(b.l || ''))) s *= 0.5;   // pasal definisi memuat banyak istilah tapi jarang menjawab
        s += (panjang ? 5 : 2.5) * ((dirujuk || disarankan) ? 1 : skorAturan / skorAturanMaks);
        if (dirujuk) s += 6;
        if (disarankan) s += 3;
        else if (saran.size && !dirujuk) s *= 0.7;   // ada saran aturan yang terverifikasi: aturan lain diberi bobot lebih kecil
        calon.push({ r, l: b.l, t: b.t, pos, s, kunci: kunciTerbaik, liputan: liput / bobotSemua, liputanA: liput / bobotAktif, dirujuk, disarankan, adaTopik });
      }
    }
    calon.sort((a, b) => b.s - a.s);
    // Ambang relevansi: potongan terbaik harus memuat istilah yang mewakili ≥50% bobot pertanyaan
    // (kecuali pengguna menyebut nomor aturan yang ada). Di bawah itu pertanyaan tidak dikirim, jatah tidak terpakai.
    // Pertanyaan perpajakan (ada kata jangkar) cukup ≥30% dari istilah yang dikenal database, supaya pertanyaan
    // skenario panjang ("WP jual skincare impor lewat marketplace…") tetap diproses.
    const liputanTerbaik = calon.reduce((m, c) => Math.max(m, c.liputan), 0);
    const liputanATerbaik = calon.reduce((m, c) => Math.max(m, c.liputanA), 0);
    const lolos = rujuk.size || saran.size || (adaJangkar ? liputanATerbaik >= 0.3 : liputanTerbaik >= AMBANG);
    if (!lolos) return { potongan: [], kata, liputan: liputanTerbaik };

    // 4) pilih maks. 6 potongan, maks. 2 per aturan (4 bila aturannya disebut), total ≤ 15.000 huruf
    const dipilih = [], perAturan = {};
    let total = 0;
    // Aturan yang disarankan AI dan terbukti ada di database mendapat jatah tempat (maks. 4, satu potongan terbaik masing-masing),
    // sisanya diisi menurut nilai. Dengan begitu aturan inti tidak tergeser aturan lain yang kebetulan memuat istilah sama.
    const cadangan = [], sudah = new Set();
    // istilah topik dari pertanyaan pengguna: maks. 2 aturan pajak (tidak dicabut) yang paling banyak membahas topik itu,
    // masing-masing dengan potongan terbaiknya yang memuat istilah topik
    atas.filter(k => k.kenaTopik >= 5 && k.r.status !== 'dicabut' && aturanPajak(k.r)).sort((a, b) => b.kenaTopik - a.kenaTopik).some(k => {
      const c = calon.find(x => x.r.id === k.r.id && x.adaTopik);
      if (c) { cadangan.push(c); sudah.add(c.r.id); }
      return cadangan.length >= 2;
    });
    for (const c of calon) {   // aturan yang disarankan AI: maks. 3
      if (cadangan.length >= 5) break;
      if (c.disarankan && !sudah.has(c.r.id) && c.r.status !== 'dicabut') { cadangan.push(c); sudah.add(c.r.id); }
    }
    const urutan = [...cadangan, ...calon.filter(c => !cadangan.includes(c))];
    for (const c of urutan) {
      if (dipilih.length >= MAKS_POTONGAN) break;
      if ((perAturan[c.r.id] || 0) >= (c.dirujuk ? 4 : MAKS_PER_ATURAN)) continue;
      if (c.liputanA < 0.15 && !c.dirujuk && !c.disarankan) continue;
      const teks = jendela(c.t.replace(/[ \t]+/g, ' ').trim(), Math.max(0, c.pos), MAKS_TEKS);
      if (total + teks.length > MAKS_TOTAL) continue;
      total += teks.length; perAturan[c.r.id] = (perAturan[c.r.id] || 0) + 1;
      dipilih.push({ id: c.r.id, sumber: `${cite(c.r)} tentang ${c.r.judul}`.slice(0, 150), label: String(c.l || '').slice(0, 100), status: statusTeks(c.r), teks, kunci: c.kunci });
    }
    return { potongan: dipilih, kata, liputan: liputanTerbaik, topik: topik.map(g => g.w), _calon: calon.slice(0, 40).map(c => [cite(c.r), c.l, +c.s.toFixed(2), +c.liputan.toFixed(2)]) };
  }

  /* ---------- Riwayat (supaya pertanyaan yang sama tidak memakai jatah lagi) ---------- */
  const muatRiwayat = () => { try { const v = JSON.parse(localStorage.getItem(KUNCI_RIWAYAT) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
  const simpanRiwayat = v => { try { localStorage.setItem(KUNCI_RIWAYAT, JSON.stringify(v.slice(0, 20))); } catch (e) {} };
  const kunciTanya = q => norm(q).replace(/[^a-z0-9]+/g, ' ').trim();

  /* ---------- Tampilan ---------- */
  const gaya = document.createElement('style');
  gaya.textContent = `
#p-tanya{display:grid;gap:14px}
#p-tanya[hidden]{display:none!important}
#tq-form textarea{min-height:84px}
.tq-bar{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.tq-bar .tq-kuota{margin-left:auto}
.tq-privasi{margin:0;font-size:12.5px;color:var(--warn);background:var(--warn-soft);border-radius:var(--r);padding:8px 10px}
.tq-jawab{display:grid;gap:14px}
.tq-q{margin:0;font-weight:600}
.tq-ref{display:inline-block;min-width:1.6em;padding:0 5px;margin:0 1px;border:1px solid var(--accent);border-radius:999px;background:var(--accent-soft);color:var(--accent);font:600 11.5px/1.5 var(--f-mono);cursor:pointer;vertical-align:1px}
.tq-awas{border-radius:var(--r);padding:9px 11px;background:var(--bad-soft);color:var(--bad);font-size:13.5px}
.tq-catat{border-radius:var(--r);padding:9px 11px;background:var(--warn-soft);color:var(--warn);font-size:13.5px}
.tq-sumber{display:grid;gap:0;border-top:1px solid var(--line)}
.tq-src{display:grid;grid-template-columns:auto 1fr;gap:4px 10px;padding:10px 0;border-bottom:1px solid var(--line);text-align:left;background:none;border-left:0;border-right:0;border-top:0;cursor:pointer;width:100%}
.tq-src .tq-n{font:600 12px/1.6 var(--f-mono);color:var(--accent)}
.tq-src .cite{font-size:13px}
.tq-src .tq-l{font-size:13px;color:var(--muted)}
.tq-src:hover .cite{text-decoration:underline}
.tq-aksi{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.tq-lapor{display:grid;gap:10px;border:1px solid var(--line);border-radius:var(--r);padding:12px;background:var(--surface)}
.tq-lapor-pilih{display:grid;gap:6px;font-size:14px}
.tq-lapor-pilih label{display:flex;gap:8px;align-items:center;cursor:pointer}
.tq-lapor textarea{width:100%;font:inherit;font-size:14px}
.tq-riwayat summary{cursor:pointer}
.tq-riwayat ul{list-style:none;margin:8px 0 0;padding:0;display:grid;gap:0}
.tq-riwayat li button{width:100%;text-align:left;background:none;border:0;border-top:1px solid var(--line);padding:9px 0;cursor:pointer;display:grid;gap:2px}
.tq-riwayat li small{color:var(--muted)}
`;
  document.head.appendChild(gaya);

  const tombolTab = document.createElement('button');
  tombolTab.setAttribute('role', 'tab'); tombolTab.id = 'tab-tanya';
  tombolTab.setAttribute('aria-controls', 'p-tanya'); tombolTab.setAttribute('aria-selected', 'false');
  tombolTab.textContent = 'Tanya AI';
  $('#tab-cari').after(tombolTab);

  const panel = document.createElement('section');
  panel.setAttribute('role', 'tabpanel'); panel.id = 'p-tanya'; panel.setAttribute('aria-labelledby', 'tab-tanya'); panel.hidden = true;
  panel.innerHTML = `
    <p class="lead">Tulis pertanyaan tentang peraturan perpajakan. Jejak Pajak mencari pasal yang relevan di databasenya, lalu AI menyusun jawaban <b>hanya dari pasal-pasal itu</b>, lengkap dengan rujukannya.</p>
    <form class="panel" id="tq-form" novalidate>
      <label style="display:grid;gap:6px"><span class="label">Pertanyaan</span>
        <textarea id="tq" rows="3" maxlength="${MAKS_TANYA}" placeholder="mis. Berapa batas lebih bayar untuk restitusi dipercepat?"></textarea></label>
      <div class="tq-bar"><button class="btn" type="submit" id="tq-kirim">Tanya</button><span class="chain" id="tq-hitung">0/${MAKS_TANYA}</span><span class="chain tq-kuota" id="tq-kuota" role="status"></span></div>
      <p class="tq-privasi">Pertanyaan diproses oleh layanan AI di luar aplikasi ini. Jangan cantumkan nama, NPWP, atau nilai transaksi wajib pajak.</p>
    </form>
    <div class="beranda-contoh"><span class="label">Contoh</span>${CONTOH.map(c => `<button class="chip" type="button" data-tq-contoh="${esc(c)}">${esc(c)}</button>`).join('')}</div>
    <div id="tq-hasil" aria-live="polite"></div>
    <details class="tq-riwayat" id="tq-riwayat" hidden><summary class="label">Pertanyaan sebelumnya di perangkat ini</summary><ul id="tq-riwayat-list"></ul></details>`;
  $('#p-cari').after(panel);
  TABS.push('tanya');

  const el = {
    form: $('#tq-form'), tanya: $('#tq'), kirim: $('#tq-kirim'), hitung: $('#tq-hitung'), kuota: $('#tq-kuota'),
    hasil: $('#tq-hasil'), riwayat: $('#tq-riwayat'), riwayatList: $('#tq-riwayat-list'),
  };
  const ST = { jalan: null, sisa: null, sisaGlobal: null, potongan: [], terakhir: null };

  function tampilKuota() {
    if (ST.sisaGlobal === 0) { el.kuota.textContent = 'Kuota semua pengguna hari ini habis (dibuka 00.00 WIB)'; return; }
    if (ST.sisa == null) { el.kuota.textContent = ''; return; }
    el.kuota.textContent = `Sisa jatah hari ini: ${ST.sisa} pertanyaan`;
  }
  async function segarkanKuota() {
    try {
      const r = await fetch(ALAMAT + '/kuota', { headers: { 'X-Perangkat': PERANGKAT }, cache: 'no-store' });
      if (!r.ok) return;
      const d = await r.json(); ST.sisa = d.sisaPerangkat; ST.sisaGlobal = d.sisaGlobal; tampilKuota();
    } catch (e) {}
  }

  function htmlSumber(pot, adaJawaban) {
    // Catatan status digabung per aturan (satu aturan bisa muncul di dua potongan) dan hanya tampil bila ada jawaban.
    const perAturan = new Map();
    const tetap = p => /^pasal ini masih berlaku/.test(p.status || '');   // pasal yang tidak ikut diubah (mis. UU PPh Pasal 31E)
    pot.forEach((p, i) => { const r = BYID[p.id]; if (r && (r.status === 'dicabut' || (r.status === 'diubah' && !tetap(p)))) { if (!perAturan.has(r.id)) perAturan.set(r.id, { r, no: [] }); perAturan.get(r.id).no.push(i + 1); } });
    // cukup sebut pengubah/pencabut TERBARU (UU KUP misalnya sudah belasan kali diubah)
    const terbaru = ids => (ids || []).map(id => BYID[id]).filter(Boolean).sort((a, b) => (+b.th || 0) - (+a.th || 0));
    const oleh = (kata, ids) => { const rs = terbaru(ids); return !rs.length ? '' : rs.length > 1 ? `${kata} beberapa kali, terakhir oleh ${cite(rs[0])}` : `${kata} oleh ${cite(rs[0])}`; };
    const sebut = (x, kata, ids) => `${x.no.map(n => `[${n}]`).join('')} ${esc(cite(x.r))}${oleh(kata, ids) ? ` (${esc(oleh(kata, ids))})` : ''}`;
    // aturan yang diubah tetapi bunyi barunya (aturan pengubah terbaru) sudah ikut dibaca AI: tidak perlu peringatan
    const sudahBaru = x => { const y = terbaru(x.r._diubahOleh)[0]; return y && pot.some(p => p.id === y.id); };
    const cabut = [...perAturan.values()].filter(x => x.r.status === 'dicabut').map(x => sebut(x, 'dicabut', x.r._dicabutOleh));
    const ubah = [...perAturan.values()].filter(x => x.r.status === 'diubah' && !sudahBaru(x)).map(x => sebut(x, 'diubah', x.r._diubahOleh));
    const catatan = !adaJawaban ? '' : (cabut.length ? `<div class="tq-awas">${cabut.length === 1
        ? `Dasar ${cabut[0]} sudah dicabut, jadi tidak bisa dipakai sebagai dasar saat ini. Buka aturan penggantinya.`
        : `Beberapa dasar sudah dicabut, jadi tidak bisa dipakai sebagai dasar saat ini: ${cabut.join('; ')}. Buka aturan penggantinya.`}</div>` : '')
      + (ubah.length ? `<div class="tq-catat">${ubah.length === 1
        ? `Catatan: ${ubah[0]} pernah diubah. Bunyi pasal yang dikutip mungkin sudah berbeda, periksa versi terbarunya.`
        : `Catatan: beberapa dasar pernah diubah, bunyi pasalnya mungkin sudah berbeda: ${ubah.join('; ')}. Periksa versi terbarunya.`}</div>` : '');
    return `${catatan}
      <div style="display:grid;gap:6px"><span class="label">${adaJawaban ? 'Dasar yang dibaca AI' : 'Pasal yang ditemukan di database'} (ketuk untuk membuka naskah)</span>
      <div class="tq-sumber">${pot.map((p, i) => { const r = BYID[p.id]; return `<button type="button" class="tq-src" data-tq-buka="${i}">
        <span class="tq-n">[${i + 1}]</span><span><span class="cite">${esc(r ? cite(r) : p.sumber)}</span> <span class="tq-l">· ${esc(p.label)}</span>
        ${r ? (tetap(p) && r.status === 'diubah' ? '<span class="pill berlaku" style="margin-left:6px">Pasal masih berlaku</span>'
          : `<span class="pill ${esc(r.status)}" style="margin-left:6px">${esc(STATUS[r.status] || r.status)}</span>`) : ''}<br><span class="tq-l">${esc(r ? r.judul : '')}</span></span></button>`; }).join('')}</div></div>
      ${adaJawaban ? '<p class="chain" style="margin:0">Jawaban disusun AI dari aturan di atas dan bisa keliru. Sebelum digunakan, cocokkan dengan naskah.</p>' : ''}`;
  }
  function htmlJawaban(teks, pot) {
    return mdLite(teks).replace(/\[(\d{1,2})\]/g, (m, n) => (+n >= 1 && +n <= pot.length) ? `<button type="button" class="tq-ref" data-tq-buka="${+n - 1}" aria-label="Buka sumber ${n}">${n}</button>` : m);
  }
  function tampilHasil(q, teks, pot, catatan, sedang, waktu) {
    ST.potongan = pot;
    const selesai = !!teks && !sedang && !ST.jalan;
    const bisaUnduh = selesai && typeof unduhJawabanPdf === 'function';
    ST.terakhir = selesai ? { q, jawaban: teks, potongan: pot, waktu: waktu || new Date().toISOString() } : null;
    const sudahLapor = selesai && laporanTerkirim(q, teks);
    el.hasil.innerHTML = `<div class="panel tq-jawab">
      <p class="tq-q">${esc(q)}</p>
      <div class="md-out" id="tq-teks">${teks ? htmlJawaban(teks, pot) : ''}${sedang ? `<p class="chain thinking">${esc(sedang)}</p>` : ''}</div>
      ${ST.jalan ? '<div><button class="btn ghost small" type="button" data-tq-stop>Hentikan</button></div>' : ''}
      ${catatan ? `<p class="chain" style="margin:0">${catatan}</p>` : ''}
      ${pot.length ? htmlSumber(pot, !!teks) : ''}
      ${selesai ? `<div class="tq-aksi">${bisaUnduh ? '<button class="btn ghost small" type="button" data-tq-pdf>Unduh jawaban (PDF)</button>' : ''}
        ${sudahLapor ? '<span class="tq-l">Laporan untuk jawaban ini sudah terkirim. Terima kasih.</span>' : '<button class="btn ghost small" type="button" data-tq-lapor>Laporkan jawaban</button>'}</div>
      <div id="tq-lapor-wadah"></div>` : ''}
    </div>`;
  }

  /* ---------- Laporan jawaban AI (kebijakan Google Play: konten AI wajib bisa dilaporkan dari dalam aplikasi) ---------- */
  const KUNCI_LAPOR = 'jejak-aturan-pajak:tanya-lapor:v1';
  const ALASAN_LAPOR = [
    ['tidak-pantas', 'Isi tidak pantas atau menyinggung'],
    ['keliru', 'Informasi keliru atau menyesatkan'],
    ['rujukan', 'Rujukan aturan salah atau tidak relevan'],
    ['lain', 'Lainnya'],
  ];
  const sidikLapor = (q, teks) => { const t = kunciTanya(q) + '|' + kunciTanya(String(teks || '').slice(0, 4000)); return typeof hash === 'function' ? hash(t) : t.slice(0, 200); };
  function laporanTerkirim(q, teks) {
    try { return (JSON.parse(localStorage.getItem(KUNCI_LAPOR) || '[]') || []).includes(sidikLapor(q, teks)); } catch (e) { return false; }
  }
  function catatLaporan(q, teks) {
    try {
      const v = JSON.parse(localStorage.getItem(KUNCI_LAPOR) || '[]') || [];
      v.unshift(sidikLapor(q, teks));
      localStorage.setItem(KUNCI_LAPOR, JSON.stringify(v.slice(0, 50)));
    } catch (e) {}
  }
  function bukaFormLapor() {
    const w = document.getElementById('tq-lapor-wadah'); if (!w || !ST.terakhir) return;
    if (w.firstChild) { w.innerHTML = ''; return; }
    w.innerHTML = `<form class="tq-lapor" data-tq-lapor-form>
      <p class="tq-q" style="font-size:14px">Laporkan jawaban ini</p>
      <div class="tq-lapor-pilih">${ALASAN_LAPOR.map(([v, t]) => `<label><input type="radio" name="tq-alasan" value="${v}"> ${esc(t)}</label>`).join('')}</div>
      <textarea name="tq-catatan" rows="3" maxlength="500" placeholder="Keterangan tambahan (boleh kosong). Jangan tulis data pribadi atau data wajib pajak."></textarea>
      <p style="margin:0;font-size:13px;color:var(--muted)">Pertanyaan dan jawaban ini ikut terkirim agar bisa ditinjau. Laporan tidak memuat nama atau akun Anda.</p>
      <div class="tq-aksi"><button class="btn small" type="submit">Kirim laporan</button><button class="btn ghost small" type="button" data-tq-lapor-batal>Batal</button></div>
    </form>`;
    const f = w.querySelector('form');
    f.addEventListener('submit', kirimLapor);
    f.querySelector('[data-tq-lapor-batal]').onclick = () => { w.innerHTML = ''; };
    f.scrollIntoView({ block: 'nearest' });
  }
  async function kirimLapor(e) {
    e.preventDefault();
    const f = e.currentTarget, d = ST.terakhir; if (!d) return;
    const pilih = f.querySelector('input[name="tq-alasan"]:checked');
    if (!pilih) { toast('Pilih alasan laporan.'); return; }
    const tombol = f.querySelector('button[type="submit"]'); tombol.disabled = true; tombol.textContent = 'Mengirim…';
    const sumber = (d.potongan || []).map(p => { const r = BYID[p.id]; return r ? cite(r) : String(p.sumber || ''); }).slice(0, 6);
    try {
      const r = await fetch(ALAMAT + '/lapor', {
        method: 'POST', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-Perangkat': PERANGKAT },
        body: JSON.stringify({ alasan: pilih.value, catatan: String(f.querySelector('textarea').value || '').slice(0, 500),
          pertanyaan: String(d.q || '').slice(0, MAKS_TANYA), jawaban: String(d.jawaban || '').slice(0, 8000), sumber,
          waktu: d.waktu, aplikasi: typeof ANDROID !== 'undefined' && ANDROID ? 'android' : 'web' }),
      });
      let j = {}; try { j = await r.json(); } catch (x) {}
      if (!r.ok || !j.ok) throw new Error(j.pesan || 'Laporan belum terkirim. Coba lagi nanti.');
      catatLaporan(d.q, d.jawaban);
      const w = document.getElementById('tq-lapor-wadah');
      if (w) w.innerHTML = '<p class="tq-catat" style="margin:0">Laporan terkirim. Terima kasih, jawaban ini akan ditinjau.</p>';
      const t = el.hasil.querySelector('[data-tq-lapor]'); if (t) t.remove();
    } catch (x) {
      toast(x && x.message && x.message !== 'Failed to fetch' ? x.message : 'Laporan belum terkirim. Periksa koneksi internet.');
      tombol.disabled = false; tombol.textContent = 'Kirim laporan';
    }
  }
  function renderRiwayat() {
    const v = muatRiwayat();
    el.riwayat.hidden = !v.length;
    el.riwayatList.innerHTML = v.map((x, i) => `<li><button type="button" data-tq-riwayat="${i}"><span>${esc(x.q)}</span><small>${esc(fmtTgl(x.waktu))}</small></button></li>`).join('');
  }

  async function tanya(q, paksa) {
    q = String(q || '').trim().slice(0, MAKS_TANYA);
    if (q.length < 5) { toast('Tulis pertanyaan yang lebih lengkap.'); return; }
    if (ST.jalan) return;
    const k = kunciTanya(q), lama = muatRiwayat().find(x => x.k === k);
    if (lama && !paksa) {
      tampilHasil(lama.q, lama.jawaban, lama.potongan, `Jawaban tersimpan dari ${esc(fmtTgl(lama.waktu))}, tidak memakai jatah. <button class="linkish" type="button" data-tq-ulang>Tanya ulang</button>`, '', lama.waktu);
      return;
    }
    if (NASKAH_ST.status === 'memuat') { toast('Data naskah masih dimuat. Coba lagi sebentar.'); return; }

    // Pertanyaan kasus/bebas seputar pajak (≥60 huruf atau ≥4 kata bermakna, tanpa nomor aturan): minta AI menerjemahkan dulu ke istilah peraturan (1 jatah untuk kedua tahap).
    let ekstra = null;
    const ist = istilahDari(q);
    const asing = ist.kata.some(w => JANGKAR_ASING.has(w));
    // Tahap pemahaman pertanyaan oleh AI dipakai untuk SEMUA pertanyaan pajak/usaha, tidak bergantung panjang kalimat:
    // "aspek pajak usaha peternakan" (pendek) dan "Apa saja aspek perpajakan terkait usaha peternakan?" (panjang)
    // harus diperlakukan sama. Jatah tidak bertambah (tiket dari /kunci dipakai untuk /tanya).
    // Dilewati hanya bila pertanyaan sudah menyebut nomor aturan (pencarian langsung lebih tepat).
    if ((asing || ist.kata.some(w => JANGKAR.has(w)) || POLA_USAHA.test(q)) && ist.kata.length >= 1 && !rujukanDalam(q).size) {
      el.kirim.disabled = true;
      tampilHasil(q, '', [], '', 'Menerjemahkan pertanyaan ke istilah peraturan…');
      try {
        const r = await fetch(ALAMAT + '/kunci', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-Perangkat': PERANGKAT }, body: JSON.stringify({ pertanyaan: q }) });
        const d = await r.json().catch(() => ({}));
        if (d.sisaPerangkat != null) ST.sisa = d.sisaPerangkat;
        if (d.sisaGlobal != null) ST.sisaGlobal = d.sisaGlobal;
        if (d.kode === 'kuota_global') ST.sisaGlobal = 0;
        tampilKuota();
        if (!r.ok) { el.kirim.disabled = false; tampilHasil(q, '', [], esc(d.pesan || `Layanan tanya sedang tidak tersedia (kode ${r.status}). Coba lagi nanti.`)); return; }
        ekstra = d;
      } catch (e) {
        el.kirim.disabled = false; tampilHasil(q, '', [], 'Tidak bisa terhubung ke layanan tanya. Periksa internet, lalu coba lagi.'); return;
      }
    }

    // Mode luas: AI menilai pertanyaan meminta gambaran luas (>= 2 aspek), ATAU pertanyaan jelas meminta gambaran
    // kewajiban pajak suatu usaha/sektor (cadangan bila AI keliru menilai), selama tahap pemahaman berhasil (ada tiket).
    const nAspek = ekstra && Array.isArray(ekstra.aspek) ? ekstra.aspek.length : 0;
    const luas = !!(ekstra && ekstra.tiket && (nAspek >= 2 || (POLA_LUAS.test(q) && POLA_USAHA.test(q))));
    if (luas && !Array.isArray(ekstra.aspek)) ekstra.aspek = [];
    let potongan;
    if (luas) {
      potongan = kumpulkanLuas(q, ekstra);
      if (!potongan.length) potongan = cariPotongan(q, ekstra).potongan;
    } else {
      potongan = cariPotongan(q, ekstra).potongan;
      // ringkasan AI untuk aturan teratas hanya pada pertanyaan kasus (sudah lewat tahap kata kunci)
      potongan = lengkapiPotongan(potongan, BIASA, ekstra && potongan.length ? [potongan[0].id] : [],
        [...istilahDari(q).kata, ...((ekstra && ekstra.kata_kunci) || []).flatMap(k => lemah(k).split(/\s+/))].filter(k => k.length >= 4));
    }
    potongan = tambahPasangan(potongan, luas ? LUAS.maks : BIASA.maks, luas ? LUAS.total : BIASA.total);
    if (!potongan.length && !ekstra) {
      tampilHasil(q, '', [], 'Tidak ditemukan pasal yang cocok dengan pertanyaan ini di database, jadi pertanyaan tidak dikirim ke AI dan jatah tidak terpakai. Coba kata kunci yang lebih spesifik, misalnya istilah atau nomor aturannya.');
      return;
    }

    const ctl = new AbortController(); ST.jalan = ctl;
    el.kirim.disabled = true;
    let teks = '', terakhir = 0;
    tampilHasil(q, '', potongan, '', luas && nAspek ? `Membaca ${potongan.length} pasal dari ${nAspek} aspek…` : `Membaca ${potongan.length} pasal aturan…`);
    try {
      const kirimTanya = (pot, modeLuas) => fetch(ALAMAT + '/tanya', {
        method: 'POST', signal: ctl.signal, cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-Perangkat': PERANGKAT },
        body: JSON.stringify({ pertanyaan: q, potongan: pot.map(({ sumber, label, status, teks, aspek }) => ({ sumber, label, status, teks, ...(modeLuas && aspek ? { aspek } : {}) })),
          tiket: ekstra ? ekstra.tiket : undefined, ...(modeLuas ? { luas: true } : {}) }),
      });
      let res = await kirimTanya(potongan, luas);
      // layanan versi lama hanya menerima 6 potongan: kirim ulang 6 potongan pertama (tiket belum terpakai)
      if (res.status === 400 && potongan.length > 6) {
        potongan = potongan.filter(p => !/^Ringkasan AI/.test(p.label)).slice(0, 6);
        tampilHasil(q, '', potongan, '', `Membaca ${potongan.length} pasal aturan…`);
        res = await kirimTanya(potongan, false);
      }
      if (!res.ok || !res.body) {
        let d = {}; try { d = await res.json(); } catch (e) {}
        if (d.sisaPerangkat != null) ST.sisa = d.sisaPerangkat;
        if (d.kode === 'kuota_global') ST.sisaGlobal = 0;
        tampilKuota();
        ST.jalan = null;
        tampilHasil(q, '', potongan, esc(d.pesan || `Layanan tanya sedang tidak tersedia (kode ${res.status}). Coba lagi nanti.`));
        return;
      }
      const baca = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let sisa = '', selesai = null, galat = '';
      for (;;) {
        const { value, done } = await baca.read();
        if (done) break;
        sisa += value;
        let i;
        while ((i = sisa.indexOf('\n\n')) >= 0) {
          const blok = sisa.slice(0, i); sisa = sisa.slice(i + 2);
          const baris = blok.split('\n').find(b => b.startsWith('data:'));
          if (!baris) continue;
          let d; try { d = JSON.parse(baris.slice(5)); } catch (e) { continue; }
          if (d.mulai) { ST.sisa = d.sisaPerangkat; ST.sisaGlobal = d.sisaGlobal; tampilKuota(); }
          if (d.t) teks += d.t;
          if (d.selesai) selesai = d;
          if (d.galat) galat = d.galat;
        }
        if (teks && Date.now() - terakhir > 80) { terakhir = Date.now(); tampilHasil(q, teks, potongan, ''); }
      }
      ST.jalan = null;
      const catatan = galat ? esc(galat)
        : !teks ? 'AI tidak mengembalikan jawaban. Coba lagi.'
        : selesai && selesai.ditolak ? 'Jawaban dihentikan oleh penyaring konten penyedia AI.'
        : selesai && selesai.terpotong ? 'Jawaban terpotong karena batas panjang. Persempit pertanyaannya bila perlu.' : '';
      tampilHasil(q, teks, potongan, catatan);
      if (teks && !galat) {
        const v = muatRiwayat().filter(x => x.k !== k);
        v.unshift({ k, q, jawaban: teks, potongan: potongan.map(({ id, sumber, label, status, kunci }) => ({ id, sumber, label, status, kunci })), waktu: new Date().toISOString() });
        simpanRiwayat(v); renderRiwayat();
      }
    } catch (e) {
      ST.jalan = null;
      if (e && e.name === 'AbortError') tampilHasil(q, teks, potongan, 'Dihentikan.');
      else tampilHasil(q, teks, potongan, 'Tidak bisa terhubung ke layanan tanya. Periksa internet, lalu coba lagi.');
    } finally {
      ST.jalan = null; el.kirim.disabled = false;
    }
  }

  /* ---------- Peristiwa ---------- */
  el.tanya.addEventListener('input', () => { el.hitung.textContent = `${el.tanya.value.length}/${MAKS_TANYA}`; });
  el.tanya.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); tanya(el.tanya.value); } });
  el.form.addEventListener('submit', e => { e.preventDefault(); tanya(el.tanya.value); });
  panel.addEventListener('click', e => {
    const c = e.target.closest('[data-tq-contoh]'); if (c) { el.tanya.value = c.dataset.tqContoh; el.hitung.textContent = `${el.tanya.value.length}/${MAKS_TANYA}`; tanya(el.tanya.value); return; }
    const b = e.target.closest('[data-tq-buka]'); if (b) { const p = ST.potongan[+b.dataset.tqBuka]; if (p && BYID[p.id]) openDetail(p.id, p.kunci || ''); return; }
    if (e.target.closest('[data-tq-stop]')) { ST.jalan && ST.jalan.abort(); return; }
    const pdf = e.target.closest('[data-tq-pdf]'); if (pdf) { unduhJawabanPdf(ST.terakhir, pdf); return; }
    if (e.target.closest('[data-tq-lapor]')) { bukaFormLapor(); return; }
    if (e.target.closest('[data-tq-ulang]')) { const q = el.hasil.querySelector('.tq-q'); tanya(q ? q.textContent : el.tanya.value, true); return; }
    const rw = e.target.closest('[data-tq-riwayat]');
    if (rw) { const x = muatRiwayat()[+rw.dataset.tqRiwayat]; if (x) { el.tanya.value = x.q; el.hitung.textContent = `${x.q.length}/${MAKS_TANYA}`; tanya(x.q); window.scrollTo({ top: panel.getBoundingClientRect().top + scrollY - 8 }); } }
  });

  const tabAsli = showTab;
  showTab = function (nama) { tabAsli(nama); if (nama === 'tanya') segarkanKuota(); };
  renderRiwayat();
  // Skrip utama sudah mengganti #tanya menjadi #cari sebelum berkas ini dimuat; baca alamat awal halaman.
  let hashAwal = location.hash;
  try { const nav = performance.getEntriesByType('navigation')[0]; if (nav && nav.name) hashAwal = new URL(nav.name).hash || hashAwal; } catch (e) {}
  if (hashAwal === '#tanya') showTab('tanya');

  // untuk pengujian dari konsol: JejakTanya.cari('pertanyaan')
  window.JejakTanya = { cari: (q, e) => cariPotongan(q, e).potongan, diagnosa: (q, e) => cariPotongan(q, e) };
})();
