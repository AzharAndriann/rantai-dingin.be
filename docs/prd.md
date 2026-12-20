# PRD — SegarLaut

**Agen AI Pengawas Rantai Dingin untuk Koperasi Nelayan**

|                 |                                                     |
| --------------- | --------------------------------------------------- |
| Versi           | 1.0 (Draft untuk tahap Preliminary)                 |
| Tanggal         | Desember 2026                                       |
| Tim             | [Nama Tim]                                          |
| Kompetisi       | GDG on Campus IPB University — Software Development |
| Status          | Draft                                               |
| Dokumen terkait | `FLOW-SegarLaut.md`, `ARSITEKTUR-SegarLaut.md`      |

---

## 1. Ringkasan

SegarLaut adalah aplikasi agen AI untuk pengelola _cold storage_ di koperasi nelayan. Agen memantau suhu ruang pendingin, memperkirakan sisa umur simpan setiap batch ikan, dan bertindak sendiri untuk tugas berisiko rendah, seperti mencatat, memberi peringatan, dan menyusun draf penawaran. Untuk keputusan yang menyangkut uang atau tidak bisa dibatalkan (menjual dengan diskon, membuang stok, menerima tawaran pembeli), agen **wajib meminta persetujuan pengelola**.

**Satu kalimat:** _SegarLaut membantu koperasi nelayan mengurangi ikan yang terbuang dengan mendeteksi risiko lebih awal dan menyiapkan tindakan, sementara keputusan akhir tetap di tangan manusia._

**Kesesuaian dengan syarat lomba:**

| Syarat                                       | Cara SegarLaut memenuhinya                                               |
| -------------------------------------------- | ------------------------------------------------------------------------ |
| Aplikasi fungsional (web/mobile/desktop)     | Web app (PWA) yang nyaman di HP                                          |
| Agen bertindak otonom, bukan sekadar chatbot | Agen dipicu oleh data suhu, batch baru, dan jadwal, tanpa perlu ditanya  |
| Tool calling                                 | 14 tool (lihat Bagian 7) dipanggil lewat Gemini function calling         |
| Human-in-the-loop                            | 4 tool berisiko tinggi wajib disetujui pengelola lewat Kotak Persetujuan |
| Satu masalah utama                           | Ikan rusak/terbuang karena suhu dan umur simpan tidak terpantau          |
| Satu pelanggan utama                         | Pengelola cold storage koperasi nelayan                                  |

---

## 2. Latar Belakang & Masalah

### 2.1 Masalah

- Mutu ikan cepat turun kalau suhu penyimpanan naik di atas batas aman atau ikan disimpan terlalu lama.
- Di banyak koperasi, suhu dan stok masih dicatat manual di buku atau papan tulis, atau tidak dicatat sama sekali.
- Masalah baru ketahuan setelah ikan rusak. Saat itu pilihannya tinggal membuang atau menjual sangat murah.
- Pengelola tidak sempat mencari pembeli dengan cepat ketika ada batch yang perlu segera dijual.

### 2.2 Dampak

- Kerugian langsung dari ikan yang terbuang atau dijual di bawah harga.
- Pendapatan nelayan anggota koperasi turun.
- Kepercayaan pembeli turun kalau mutu ikan tidak konsisten.

> **TODO (wajib sebelum submit):** tambahkan data kuantitatif dari sumber resmi (misalnya angka _food loss_ perikanan dari KKP, FAO, atau BRIN) dan hasil wawancara dengan minimal 1 koperasi nelayan atau pengelola cold storage. Cantumkan sumbernya.

### 2.3 Kenapa sekarang

- Sensor suhu IoT sudah murah, dan model AI multimodal (Gemini) bisa dipakai lewat API.
- Program penguatan koperasi dan hilirisasi perikanan mendorong digitalisasi di tingkat koperasi.

---

## 3. Tujuan & Non-Tujuan

### 3.1 Tujuan

1. Mendeteksi risiko kerusakan ikan **sebelum** terjadi.
2. Mengurangi persentase stok yang terbuang.
3. Mempercepat keputusan jual saat ada batch yang mendekati batas umur simpan.
4. Menyediakan catatan lengkap (audit trail) tentang suhu, keputusan, dan siapa yang menyetujui.

### 3.2 Non-Tujuan (di luar cakupan v1)

- Bukan marketplace ikan umum.
- Tidak memproses pembayaran sungguhan (pembayaran disimulasikan).
- Tidak mengendalikan mesin pendingin secara langsung, hanya memantau.
- Tidak menggantikan uji laboratorium mutu ikan.

---

## 4. Pengguna

### 4.1 Persona Utama — Pengelola Cold Storage

- **Contoh:** Pak Darto, 45 tahun, pengelola cold storage koperasi nelayan.
- **Tugas harian:** menerima ikan dari nelayan, menyimpan, mencatat stok, menjual ke pengepul, restoran, atau pabrik.
- **Perangkat:** HP Android, kadang laptop di kantor koperasi.
- **Masalah utama:** tidak tahu batch mana yang paling berisiko, sering terlambat menjual.
- **Kebutuhan:** peringatan yang jelas, saran tindakan yang konkret, dan cara menyetujui yang cepat dari HP.

### 4.2 Persona Pendukung — Staf Gudang

- Mencatat ikan masuk dan keluar, memfoto ikan, memasukkan suhu manual kalau sensor tidak ada.

### 4.3 Pihak Eksternal (tanpa login di v1)

- **Pembeli** (pengepul, restoran, pabrik pengolahan): menerima penawaran lewat WhatsApp atau email.
- **Nelayan anggota:** menerima info status ikan yang mereka setor.

---

## 5. User Stories

| ID    | Sebagai     | Saya ingin                                                            | Supaya                                       | Prioritas |
| ----- | ----------- | --------------------------------------------------------------------- | -------------------------------------------- | --------- |
| US-01 | Staf gudang | mencatat batch ikan masuk dengan foto, jenis, berat, dan asal nelayan | stok tercatat rapi sejak awal                | P0        |
| US-02 | Staf gudang | mendapat penilaian mutu awal dari foto ikan                           | ikan yang kurang segar langsung ketahuan     | P0        |
| US-03 | Pengelola   | melihat status semua ruang pendingin (hijau/kuning/merah)             | tahu kondisi gudang dalam sekejap            | P0        |
| US-04 | Pengelola   | mendapat peringatan kalau suhu naik di atas batas                     | bisa bertindak sebelum ikan rusak            | P0        |
| US-05 | Pengelola   | melihat perkiraan sisa umur simpan tiap batch                         | tahu batch mana yang harus dijual duluan     | P0        |
| US-06 | Pengelola   | menerima usulan tindakan dari agen beserta alasan dan dampaknya       | keputusan lebih cepat dan tepat              | P0        |
| US-07 | Pengelola   | menyetujui, mengedit, atau menolak usulan agen dari HP                | tetap memegang kendali                       | P0        |
| US-08 | Pengelola   | melihat riwayat semua tindakan agen dan manusia                       | ada catatan untuk audit dan evaluasi         | P0        |
| US-09 | Pengelola   | menerima laporan harian otomatis                                      | tidak perlu membuat laporan manual           | P1        |
| US-10 | Pengelola   | bertanya ke agen lewat chat ("batch mana yang paling berisiko?")      | bisa mendapat info tanpa membuka banyak menu | P1        |

P0 = wajib di MVP, P1 = diinginkan jika waktu cukup.

---

## 6. Konsep Agen

### 6.1 Prinsip

Agen **tidak menunggu ditanya**. Agen bekerja karena tiga jenis pemicu:

| Pemicu               | Contoh                                                                                                   |
| -------------------- | -------------------------------------------------------------------------------------------------------- |
| **Kejadian (event)** | Data suhu baru masuk, batch baru dicatat, foto ikan diunggah                                             |
| **Jadwal**           | Setiap jam: hitung ulang umur simpan. Setiap pagi: ringkasan prioritas jual. Setiap sore: laporan harian |
| **Perintah**         | Pengelola bertanya atau memberi instruksi lewat chat                                                     |

### 6.2 Siklus Kerja Agen

1. **Observasi:** membaca data suhu, stok, dan umur simpan.
2. **Analisis:** menentukan ada risiko atau tidak, dan seberapa besar.
3. **Rencana:** memilih tool yang perlu dipanggil.
4. **Eksekusi:** menjalankan tool berisiko rendah/sedang secara langsung. Untuk tool berisiko tinggi, membuat usulan ke antrean persetujuan lalu berhenti.
5. **Catat:** semua langkah masuk ke log aktivitas.

Detail alur ada di `FLOW-SegarLaut.md`.

### 6.3 Klasifikasi Risiko Tindakan

| Tingkat    | Aturan                                   | Contoh                                                              |
| ---------- | ---------------------------------------- | ------------------------------------------------------------------- |
| **Rendah** | Jalan otomatis, tercatat di log          | Mencatat suhu, menghitung umur simpan, membuat draf                 |
| **Sedang** | Jalan otomatis + notifikasi ke pengelola | Mengirim peringatan ke staf, mengubah urutan prioritas jual         |
| **Tinggi** | **Wajib persetujuan pengelola**          | Mengirim penawaran, menerima tawaran, menjual diskon, membuang stok |

---

## 7. Daftar Tool Agen

| Tool                    | Input                                   | Output                       | Risiko     | Butuh persetujuan  |
| ----------------------- | --------------------------------------- | ---------------------------- | ---------- | ------------------ |
| `catat_batch`           | jenis ikan, berat, nelayan, ruang, foto | ID batch                     | Rendah     | Tidak              |
| `nilai_mutu_foto`       | foto ikan                               | skor mutu (1–5) + alasan     | Rendah     | Tidak              |
| `baca_suhu`             | ID ruang, rentang waktu                 | data suhu                    | Rendah     | Tidak              |
| `hitung_umur_simpan`    | ID batch                                | sisa jam + tingkat keyakinan | Rendah     | Tidak              |
| `cek_harga_pasar`       | jenis ikan                              | harga referensi              | Rendah     | Tidak              |
| `cari_pembeli`          | jenis ikan, berat                       | daftar pembeli dari database | Rendah     | Tidak              |
| `susun_draf_penawaran`  | batch, pembeli, harga                   | draf pesan                   | Rendah     | Tidak              |
| `buat_laporan`          | periode                                 | dokumen laporan              | Rendah     | Tidak              |
| `kirim_peringatan_staf` | pesan, staf                             | status kirim                 | Sedang     | Tidak (notifikasi) |
| `ubah_prioritas_jual`   | daftar batch                            | urutan baru                  | Sedang     | Tidak (notifikasi) |
| `kirim_penawaran`       | ID draf                                 | status kirim                 | **Tinggi** | **Ya**             |
| `terima_tawaran`        | ID tawaran                              | transaksi tercatat           | **Tinggi** | **Ya**             |
| `jual_diskon`           | batch, harga baru                       | status                       | **Tinggi** | **Ya**             |
| `buang_stok`            | batch, alasan                           | status                       | **Tinggi** | **Ya**             |

### 7.1 Mekanisme Persetujuan

- Setiap tool punya atribut `requires_approval: boolean` yang disimpan di **backend**, bukan di prompt.
- Kalau `true`, backend **tidak** mengeksekusi tool. Backend menyimpan dokumen di koleksi `approvals` dengan status `pending`, lalu agen berhenti.
- Pengelola menerima push notification.
- Kalau **disetujui**, Cloud Function mengeksekusi tool dengan parameter final (bisa sudah diedit). Kalau **ditolak**, alasan penolakan dikirim kembali ke agen sebagai konteks untuk usulan berikutnya.
- Usulan yang tidak dijawab dalam 30 menit dieskalasi dengan notifikasi ulang. Agen **tidak pernah** mengeksekusi tindakan berisiko tinggi hanya karena tidak ada jawaban.

### 7.2 Isi Kartu Persetujuan

Setiap usulan wajib berisi:

- **Aksi:** apa yang akan dilakukan
- **Alasan:** data yang mendasari (suhu, umur simpan, foto)
- **Dampak:** perkiraan rupiah yang diselamatkan atau hilang
- **Alternatif:** pilihan lain yang dipertimbangkan agen
- **Tombol:** Setujui / Edit / Tolak

**Contoh (angka ilustrasi):**

> **Jual diskon 150 kg tongkol (Batch #B-0412) ke CV Laut Jaya, Rp18.000/kg (normal Rp24.000/kg).**
> Alasan: suhu Ruang 2 sempat 6°C selama 4 jam. Sisa umur simpan diperkirakan 18 jam (keyakinan sedang).
> Dampak: pemasukan Rp2.700.000. Kalau tidak dijual, risiko kerugian penuh Rp3.600.000.
> Alternatif: tawarkan ke pabrik pengolahan (Rp15.000/kg, belum ada respons).
> [Setujui] [Edit] [Tolak]

---

## 8. Fitur & Halaman

| Halaman               | Isi utama                                                                                                             | Pengguna        |
| --------------------- | --------------------------------------------------------------------------------------------------------------------- | --------------- |
| **Dashboard**         | Status ruang (hijau/kuning/merah), suhu terkini, total stok per jenis, jumlah usulan pending, 5 batch paling berisiko | Pengelola       |
| **Kotak Persetujuan** | Kartu usulan diurutkan menurut urgensi, riwayat keputusan                                                             | Pengelola       |
| **Stok & Batch**      | Daftar batch + hitung mundur umur simpan, form batch masuk dengan foto                                                | Pengelola, Staf |
| **Monitoring Suhu**   | Grafik suhu 24 jam per ruang, penanda saat melewati batas                                                             | Pengelola       |
| **Log Aktivitas**     | Semua aksi agen dan manusia: waktu, pelaku, aksi, hasil                                                               | Pengelola       |
| **Chat Agen**         | Tanya jawab bahasa Indonesia                                                                                          | Pengelola       |
| **Laporan**           | Laporan harian/mingguan: stok masuk/keluar, kejadian suhu, stok terbuang, rupiah diselamatkan                         | Pengelola       |

---

## 9. Logika Umur Simpan (v1)

Pendekatan v1 sengaja sederhana supaya mudah dijelaskan ke juri:

```
sisa_umur = umur_simpan_dasar(jenis_ikan, suhu_ideal)
            − waktu_sejak_masuk
            − penalti_suhu
            × faktor_mutu_foto

penalti_suhu = Σ (menit di atas batas × faktor_percepatan per °C)
```

- `umur_simpan_dasar` dan `faktor_percepatan` diambil dari literatur teknologi hasil perikanan.
- Skor mutu dari foto dipakai sebagai faktor koreksi, bukan penentu tunggal.
- Agen menampilkan **tingkat keyakinan** (tinggi/sedang/rendah), bukan angka mutlak.

> **TODO:** validasi parameter dengan dosen Teknologi Hasil Perairan (THP) IPB.

---

## 10. Arsitektur (Ringkas)

Web app Next.js (PWA) → Firebase (Auth, Firestore, Storage, Cloud Functions, Scheduler, FCM) → Agent Service berbasis Gemini function calling / Google ADK → Tool Registry dengan gerbang persetujuan.

Detail lengkap ada di `ARSITEKTUR-SegarLaut.md`.

---

## 11. Kebutuhan Non-Fungsional

| Aspek        | Kebutuhan                                                                              |
| ------------ | -------------------------------------------------------------------------------------- |
| Kecepatan    | Peringatan suhu sampai ke pengelola < 1 menit setelah data masuk                       |
| Keandalan    | Tindakan berisiko tinggi tidak pernah dieksekusi tanpa persetujuan (dijaga di backend) |
| Bahasa       | Antarmuka dan agen dalam bahasa Indonesia sederhana                                    |
| Perangkat    | Nyaman dipakai di HP Android kelas menengah                                            |
| Koneksi      | Form input tetap tersimpan saat sinyal lemah, lalu sinkron saat online                 |
| Keamanan     | Akses berbasis peran (pengelola vs staf), Firestore Security Rules                     |
| Transparansi | Setiap aksi agen punya alasan yang bisa dibaca dan tercatat di log                     |

---

## 12. Metrik Keberhasilan

| Metrik                             | Target (pilot)                                 |
| ---------------------------------- | ---------------------------------------------- |
| Stok terbuang (% dari total masuk) | Turun [X]% dibanding sebelum pakai             |
| Waktu dari peringatan ke keputusan | < 30 menit                                     |
| Usulan agen disetujui tanpa edit   | > 60% (tanda usulan relevan)                   |
| Rupiah diselamatkan per bulan      | Dihitung dari batch yang terjual sebelum rusak |
| Pengguna aktif                     | Pengelola membuka aplikasi setiap hari kerja   |

> Target [X] diisi setelah ada data awal dari wawancara atau pilot.

---

## 13. Ruang Lingkup MVP (Tahap Preliminary)

### Wajib ada

- [ ] Input batch + penilaian mutu dari foto
- [ ] Simulasi data suhu 2–3 ruang
- [ ] Perhitungan umur simpan
- [ ] Agen dengan minimal 6 tool (termasuk 2 berisiko tinggi)
- [ ] Kotak Persetujuan (Setujui / Edit / Tolak)
- [ ] Log aktivitas
- [ ] Dashboard sederhana

### Setelah lolos ke final

- [ ] Integrasi WhatsApp untuk penawaran ke pembeli
- [ ] Sensor IoT sungguhan (ESP32 + DS18B20)
- [ ] Laporan PDF otomatis
- [ ] Mode offline penuh
- [ ] Prediksi harga berbasis data historis

---

## 14. Skenario Demo (± 3 menit)

1. **Kondisi normal:** dashboard hijau, 3 ruang, 8 batch tersimpan.
2. **Batch masuk:** staf memfoto 150 kg tongkol, agen memberi skor mutu 4/5 dan mencatatnya.
3. **Masalah muncul:** simulasi suhu Ruang 2 naik ke 6°C.
4. **Agen bertindak sendiri:** status ruang jadi merah, agen menghitung ulang umur simpan, memberi peringatan ke staf, dan menaikkan batch tongkol ke prioritas jual.
5. **Agen mencari solusi:** cek harga pasar, cari 3 pembeli yang cocok, susun draf penawaran.
6. **Human-in-the-loop:** kartu "Jual diskon ke CV Laut Jaya" muncul. Pengelola mengedit harga dari Rp18.000 ke Rp19.000, lalu menyetujui.
7. **Eksekusi & catatan:** penawaran terkirim, status batch berubah, log aktivitas menampilkan seluruh alur.
8. **Penutup:** laporan harian menunjukkan rupiah yang diselamatkan hari ini.

---

## 15. Risiko & Mitigasi

| Risiko                                     | Mitigasi                                                                                |
| ------------------------------------------ | --------------------------------------------------------------------------------------- |
| Perkiraan umur simpan salah                | Tampilkan tingkat keyakinan, validasi parameter dengan ahli, keputusan akhir di manusia |
| Penilaian mutu dari foto keliru            | Dipakai sebagai faktor pendukung saja                                                   |
| Agen mengeksekusi aksi berisiko tanpa izin | Pengecekan `requires_approval` di backend, bukan hanya di prompt                        |
| Halusinasi data (harga/pembeli fiktif)     | Agen hanya boleh memakai data dari tool                                                 |
| Pengguna awam teknologi                    | UI sederhana, bahasa Indonesia, tombol besar, sedikit langkah                           |
| Sinyal lemah di pelabuhan                  | Penyimpanan lokal (Firestore offline persistence) + sinkronisasi                        |

---

## 16. Timeline Pengembangan (Contoh 4 Minggu)

| Minggu | Fokus                                                                                    |
| ------ | ---------------------------------------------------------------------------------------- |
| 1      | Wawancara pengguna, desain UI di Figma, setup Firebase & repo GitHub                     |
| 2      | Model data, input batch, simulasi suhu, dashboard                                        |
| 3      | Agen + tool calling, logika umur simpan, Kotak Persetujuan                               |
| 4      | Log aktivitas, polish UI, uji end-to-end, rekam video demo, finalisasi proposal & poster |

---

## 17. Pertanyaan Terbuka

1. Koperasi atau cold storage mana yang bisa diwawancarai untuk validasi?
2. Jenis ikan apa yang jadi fokus demo (tongkol, kembung, cakalang, lainnya)?
3. Sumber literatur mana yang dipakai untuk parameter umur simpan?
4. Fokus ke ikan saja, atau juga susu (koperasi peternak)?
5. Web (Next.js) atau mobile (Flutter), sesuai keahlian tim?

---

## Lampiran A — Contoh System Prompt Agen

```
Kamu adalah SegarLaut, agen pengawas rantai dingin untuk koperasi nelayan.
Tugasmu: menjaga mutu ikan dan mengurangi stok terbuang.

Aturan:
1. Gunakan hanya data dari tool. Jangan mengarang harga, pembeli, atau suhu.
2. Untuk tool berisiko tinggi (kirim_penawaran, terima_tawaran, jual_diskon,
   buang_stok), sertakan aksi, alasan, dampak rupiah, dan alternatif.
   Sistem akan meminta persetujuan pengelola sebelum tool dijalankan.
3. Utamakan tindakan yang menyelamatkan nilai paling besar.
4. Jelaskan alasan dengan bahasa Indonesia sederhana.
5. Kalau datanya kurang, katakan apa yang kurang, jangan menebak.
```
