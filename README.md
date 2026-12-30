# SegarLaut Backend

Backend pengelolaan rantai dingin ikan untuk koperasi: memantau suhu ruang,
mencatat stok, menghitung estimasi umur simpan, menyusun penawaran, dan mencatat
keputusan pengelola. Agen AI membantu memberi rekomendasi; tindakan pengiriman
penawaran, penjualan, dan pembuangan stok tetap memerlukan persetujuan manusia.

## Teknologi

- Bun 1.3.11 dan TypeScript.
- Fastify 5, Zod, JWT, serta Swagger/OpenAPI.
- PostgreSQL dan Prisma 6.
- Google Gemini untuk agen dan penilaian foto, bersifat opsional.
- Object storage kompatibel S3 untuk foto batch.
- Firebase Cloud Messaging untuk push notification dan SSE untuk pembaruan langsung.
- Resend HTTPS API untuk email penawaran yang sudah disetujui.

## Menjalankan secara lokal

Siapkan Bun dan database PostgreSQL yang dapat diakses. Database dapat dijalankan
sendiri atau menggunakan layanan seperti Neon; Docker tidak wajib untuk menjalankan
API jika PostgreSQL sudah tersedia.

1. Instal dependensi:

   ```bash
   bun install --frozen-lockfile
   ```

2. Buat konfigurasi `.env` di root proyek. Contoh minimal berikut berisi placeholder:

   ```dotenv
   DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/DATABASE
   JWT_SECRET=ganti-dengan-rahasia-acak-minimal-32-karakter
   DEVICE_API_KEY=ganti-dengan-kunci-perangkat-minimal-16-karakter
   SEED_PASSWORD=ganti-dengan-password-demo-minimal-12-karakter
   PORT=3000
   CORS_ORIGIN=http://localhost:3001
   AGENT_ENABLED=false
   ```

   Ganti placeholder sebelum digunakan. `.env` tidak disimpan ke Git. Untuk
   deployment, simpan konfigurasi pada Variables layanan hosting. Semua opsi dan
   nilai default tersedia di [src/env.ts](src/env.ts).

3. Terapkan migrasi yang sudah tersedia dan buat Prisma Client:

   ```bash
   bun run db:deploy
   bun run db:generate
   ```

4. Untuk mengisi data demo, jalankan seed:

   ```bash
   bun run db:seed
   ```

5. Jalankan server:

   ```bash
   bun run dev
   ```

API lokal menggunakan `http://localhost:3000`. Dokumentasi interaktif tersedia di
[`/docs`](http://localhost:3000/docs), dan pemeriksaan respons server di
[`/health`](http://localhost:3000/health). `/health` bukan pemeriksaan menyeluruh
terhadap koneksi database maupun layanan eksternal.

Gunakan konfigurasi database yang sama untuk migrasi, seed, dan server. Jika
menggunakan file konfigurasi berbeda, tentukan secara eksplisit pada tiap perintah,
misalnya `bun --env-file=.env.neon run db:deploy`.

## Akun dan data demo

Seed membuat koperasi `demo-coop`, ruang `demo-room`, batch `demo-batch`, tiga jenis
ikan, satu pembacaan suhu, serta satu pembeli demo.

| Role      | Email default             |
| --------- | ------------------------- |
| `MANAGER` | `manager@segarlaut.local` |
| `STAFF`   | `staff@segarlaut.local`   |

Password kedua akun mengikuti `SEED_PASSWORD` saat pertama dibuat. Email dapat
diubah sebelum seed melalui `SEED_MANAGER_EMAIL` dan `SEED_STAFF_EMAIL`. Menjalankan
seed kembali tidak mengganti password akun yang sudah ada.

Pembeli bawaan seed masih memakai channel WhatsApp dan kontak dummy. Untuk demo
email, buat atau perbarui pembeli menjadi `channel: "email"` dan isi `contact`
dengan alamat email tujuan yang valid.

Jika seed menghasilkan `P2021` atau `P2022` seperti kolom `isActive` tidak ditemukan,
jalankan `bun run db:deploy` pada database yang sama sebelum mengulang seed.

## Perintah penting

| Perintah                   | Fungsi                                               |
| -------------------------- | ---------------------------------------------------- |
| `bun run dev`              | Server development dengan watch                      |
| `bun run start`            | Jalankan server tanpa watch                          |
| `bun run db:deploy`        | Terapkan migrasi yang sudah ada                      |
| `bun run db:generate`      | Buat ulang Prisma Client setelah perubahan skema     |
| `bun run db:migrate`       | Buat migrasi baru saat mengembangkan skema           |
| `bun run db:seed`          | Isi data demo                                        |
| `bun run typecheck`        | Pemeriksaan TypeScript                               |
| `bun run lint`             | Pemeriksaan ESLint                                   |
| `bun run format:check`     | Pemeriksaan format                                   |
| `bun run format`           | Format ulang file proyek                             |
| `bun run test`             | Jalankan unit test                                   |
| `bun run test:integration` | Jalankan integration test dengan `TEST_DATABASE_URL` |

Integration test memerlukan database pengujian terpisah yang sudah dimigrasikan.
Jangan arahkan konfigurasi pengujian ke database produksi. Penambahan fitur terbaru,
termasuk antrean, recovery, dan email Resend, masih memerlukan pengujian runtime
serta integrasi; lolos pemeriksaan statis bukan bukti pengiriman email berhasil.
Workflow CI GitHub saat ini dijalankan manual melalui `workflow_dispatch`.

## Kontrak API untuk frontend

Field JSON request/response menggunakan `snake_case`, misalnya `coop_id`,
`batch_id`, dan `price_per_kg`. Nilai enum tetap mengikuti skema, seperti `MANAGER`,
`IN_STORAGE`, dan `PENDING`. Detail body, filter, response, serta hak akses setiap
endpoint tersedia di Swagger `/docs`.

Login melalui `POST /api/auth/login` dengan body `email` dan `password`. Respons
berisi `token` serta `user` dengan `id`, `name`, `role`, dan `coop_id`. Gunakan
header `Authorization: Bearer <token>` pada endpoint yang memerlukan login.
`GET /api/auth/me` menyediakan profil lengkap dan informasi koperasi.

Akses operasional dibatasi berdasarkan role dan koperasi pengguna. Pengelola
mengelola pengguna, pembeli, penawaran, serta persetujuan. Perubahan password atau
penonaktifan akun membatalkan sesi lama. Ingest perangkat memakai
`x-device-key`, bukan token login pengguna.

| Area                    | Endpoint utama                                                                      |
| ----------------------- | ----------------------------------------------------------------------------------- |
| Autentikasi             | `/api/auth/login`, `/api/auth/me`, `/api/auth/change-password`                      |
| Dashboard               | `/api/dashboard`                                                                    |
| Ruang dan suhu          | `/api/rooms`, `/api/rooms/:id/readings`                                             |
| Stok dan spesies        | `/api/batches`, `/api/batches/:id`, `/api/batches/species`                          |
| Foto batch              | `/api/batches/photo`, `/api/batches/photo-upload`, `/api/batches/:id/photo`         |
| Penilaian foto          | `/api/batches/:id/assess-quality`                                                   |
| Pembeli dan pengguna    | `/api/buyers`, `/api/users`                                                         |
| Penawaran               | `/api/offers`, `/api/offers/:id/request-send`                                       |
| Harga produsen KKP      | `/api/market-prices`, `/api/market-prices/status`, `/api/market-prices/species/:id` |
| Persetujuan             | `/api/approvals`, `/api/approvals/:id/approve`, `/api/approvals/:id/reject`         |
| Recovery persetujuan    | `/api/approvals/recover`                                                            |
| Email penawaran         | `/api/email-deliveries`                                                             |
| Chat dan pekerjaan agen | `/api/chat`, `/api/agent-jobs`                                                      |
| Laporan dan audit       | `/api/reports`, `/api/reports/daily`, `/api/reports/agent-runs`, `/api/activity`    |
| Notifikasi dan SSE      | `/api/notifications`, `/api/events`                                                 |
| Ingest suhu             | `/api/ingest/temperature`                                                           |

Semua endpoint daftar memakai hanya tiga query parameter: `page` (mulai 1),
`page_size` (default 50, maksimal 100), dan `search` (opsional, maksimal 120 karakter).
Contoh: `/api/buyers?page=1&page_size=50&search=restoran`. Parameter lama seperti
`take`, `skip`, `include_meta`, dan filter query terpisah tidak diterima lagi.

Respons daftar selalu memakai format berikut, termasuk referensi spesies serta
daftar perangkat:

```json
{
  "data": [],
  "meta": {
    "total": 0,
    "total_page": 0,
    "page": 1,
    "page_size": 50
  }
}
```

`total` adalah jumlah data sesuai pencarian, dan `total_page` dihitung dari total
dibagi ukuran halaman, dibulatkan ke atas. Jika tidak ada data, `total_page=0`.
Halaman di luar hasil tetap mengembalikan `data: []` dan nomor halaman yang diminta.
Frontend memuat halaman berikutnya selama `meta.page < meta.total_page`.

Pada batch, persetujuan, penawaran, email, agent job, dan agent run, `search` yang
persis sama dengan nama status diperlakukan sebagai pencarian status tanpa
membedakan huruf besar/kecil. Contoh: `/api/batches?search=IN_STORAGE` dan
`/api/approvals?search=PENDING`. Kata pencarian lain mencari field teks yang relevan.

Riwayat suhu juga memakai `data` dan `meta`, disertai konteks `room`, `from`, `to`.
`GET /api/rooms/:id/readings` khusus MANAGER menerima `from` dan `to` opsional
(ISO 8601 dengan zona waktu, misalnya `2026-12-29T08:00:00Z`). Awal rentang
inklusif dan akhir eksklusif; rentang wajib positif dan maksimal 31 hari.
Jika `to` kosong, akhir memakai waktu server; jika `from` kosong, awal memakai
24 jam sebelum akhir. Untuk pagination, kirim pasangan `from`/`to` yang sama
di semua halaman agar rentang tidak bergeser. Offset seperti `+07:00` perlu
di-URL-encode (gunakan pembuat query string di HTTP client).

Contoh rentang 7 hari: `/api/rooms/demo-room/readings?from=2026-12-22T08:00:00Z&to=2026-12-29T08:00:00Z&page=1&page_size=250`.
Respons tetap berisi `data`, `meta`, `room`, `from`, dan `to`, dengan waktu respons
dinormalisasi ke UTC. Data diurutkan dari paling awal menurut waktu, lalu ID.
`page_size` default 2000, maksimal 10000; `search` mencari sumber pembacaan.
Tidak memerlukan migrasi database. Deploy backend sebelum memakai filter di mobile/web.
Endpoint laporan harian/periode tetap
memakai parameter tanggal karena menghasilkan agregasi laporan, bukan daftar
berpaginasi. Array bersarang di respons detail/ringkasan bukan endpoint daftar.

Perubahan ini memerlukan pembaruan client yang sebelumnya membaca array langsung
atau `has_more`. Mobile pada repositori pasangan sudah disesuaikan; deploy backend
dan gunakan versi mobile dengan kontrak pagination yang sama.

## Pencatatan suhu manual

`POST /api/rooms/:id/readings` memakai Bearer token MANAGER atau STAFF aktif.
Ruang dibatasi ke koperasi akun. Body hanya menerima `temp_c` (-60 sampai 80)
dan `note` opsional (maksimal 500 karakter); waktu dan sumber `manual` ditetapkan
server. Contoh body: `{ "temp_c": 5.2, "note": "Pengecekan langsung" }`.

Respons 201 berisi `id`, `room_id`, `temp_c`, `recorded_at`, `status`,
`status_changed`, `notification_id`, dan `became_latest`. Status mengikuti
bacaan terbaru menurut waktu dan ID, sehingga input manual tidak menimpa status
dari bacaan sensor yang lebih baru. Pencatatan dan audit dilakukan dalam
transaksi dengan kunci ruang. Perubahan status dapat membuat peringatan dan
menjadwalkan evaluasi agen. Kegagalan pengiriman push setelah transaksi tidak
mengubah respons pencatatan menjadi kegagalan.

Endpoint dibatasi 20 permintaan per menit. Klien tidak boleh mengulang otomatis
ketika hasil POST belum pasti; periksa bacaan dan audit sebelum mencatat ulang.
Perubahan ini memakai tabel yang sudah ada dan tidak memerlukan migrasi baru.
Pengujian integrasi dan pengiriman nyata belum dijalankan.

## Master spesies ikan

Data awal Tuna, Kembung, dan Tongkol berasal dari `bun run db:seed`. Spesies
merupakan master bersama seluruh koperasi sesuai struktur database saat ini.
MANAGER mengelola master ini; MANAGER dan STAFF dapat membaca daftar/detail.

| Metode   | Endpoint                   | Fungsi                                 |
| -------- | -------------------------- | -------------------------------------- |
| `GET`    | `/api/batches/species`     | Daftar (`page`, `page_size`, `search`) |
| `GET`    | `/api/batches/species/:id` | Detail spesies                         |
| `POST`   | `/api/batches/species`     | Tambah spesies (MANAGER)               |
| `PATCH`  | `/api/batches/species/:id` | Ubah sebagian field (MANAGER)          |
| `DELETE` | `/api/batches/species/:id` | Hapus spesies (MANAGER)                |

Contoh body tambah spesies:

```json
{
  "name": "Cakalang",
  "base_shelf_life_hours": 48,
  "max_safe_temp_c": 4,
  "acceleration_per_deg_c": 0.5,
  "reference_price_per_kg": 35000
}
```

Angka di atas hanya contoh pengisian. `name` wajib unik, umur simpan harus positif,
suhu aman dibatasi -60 sampai 80 °C, faktor percepatan tidak negatif, dan harga
acuan berupa bilangan bulat 0–2147483647. Suhu aman dan faktor percepatan opsional
saat tambah, dengan default 4 dan 0.5. `PATCH` wajib memuat minimal satu perubahan.
ID dibuat server dan digunakan untuk `species_id` batch serta `interested_species`
pembeli; nama ikan tidak menggantikan ID.

Tambah berhasil mengembalikan HTTP 201, detail/perubahan HTTP 200, dan hapus
`{ "success": true }`. ID tidak ditemukan menghasilkan 404; nama duplikat atau
penghapusan spesies yang masih dipakai menghasilkan 409. Penghapusan diblokir
oleh seluruh riwayat batch (termasuk SOLD/DISCARDED) dan minat pembeli.
Perubahan parameter umur simpan/suhu/faktor percepatan mengosongkan estimasi
`remaining_hours` dan `priority_rank` batch aktif serta menurunkan `confidence`
menjadi LOW sampai perhitungan umur simpan berikutnya. Mutasi dicatat pada log
aktivitas koperasi pengelola yang melakukan perubahan. Tidak ada migrasi baru.

## Harga produsen otomatis dari KKP

Backend mengambil data JSON yang dipakai dashboard publik
[Monitoring Pelabuhan KKP/PIPP](https://mi.kkp.go.id/data/pages/monitoring_pelabuhan).
Sumber mencatat nama ikan, pelabuhan, provinsi/kabupaten, tanggal bongkar, harga
produsen Rp/kg, dan volume. Pengambilan tidak membutuhkan API key. Endpoint ini
belum memiliki dokumentasi API publik atau jaminan kestabilan yang terverifikasi.

Sinkronisasi dimulai di background saat server aktif, lalu dijadwalkan pukul
**06.00 Asia/Jakarta**. Maksimal satu sinkronisasi berhasil per hari kalender;
startup pada hari yang sama tidak mengulang pengambilan yang sudah berhasil.
Kegagalan memiliki jeda minimal satu jam sebelum dapat dicoba lagi melalui startup
atau command operasional. Data harga diperbarui sesuai publikasi KKP, bukan per
detik: `data_date` adalah tanggal sumber dan `retrieved_at` adalah waktu backend
mengambil data. Nilainya tidak boleh dipertukarkan atau diklaim sebagai harga
transaksi langsung saat ini.

Fitur aktif secara default, dengan konfigurasi opsional:

```dotenv
MARKET_PRICE_SYNC_ENABLED=true
MARKET_PRICE_MAX_AGE_DAYS=3
```

Harga berumur lebih dari tiga hari ditandai `is_stale: true`; ambang dapat diubah.
Kegagalan sumber, format/pagination tidak konsisten, respons kosong, duplikat, atau
tanggal yang mundur tidak menimpa snapshot terakhir yang lengkap. Pengambilan
dibatasi 5.000 baris/50 halaman per run, 2 MB per respons, timeout 15 detik per
request dan 120 detik per run, dengan jeda antarhalaman. Data baru disimpan atomik
setelah seluruh halaman tervalidasi. Lease/token database mencegah sinkronisasi
berjalan bersamaan. Shutdown membatalkan pengambilan yang masih berjalan.

Endpoint berikut memakai Bearer token MANAGER atau STAFF:

| Metode | Endpoint                                                | Fungsi                                                                                              |
| ------ | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| GET    | `/api/market-prices?page=1&page_size=50&search=Tongkol` | Daftar harga pada tanggal sumber terakhir; search mencakup ikan/lokasi                              |
| GET    | `/api/market-prices/status`                             | Status IDLE/RUNNING/SUCCEEDED/FAILED, tanggal sumber, waktu sinkronisasi, error aman, dan usia data |
| GET    | `/api/market-prices/species/:id?search=Rembang`         | Acuan untuk spesies lokal dengan pencarian lokasi opsional                                          |

Daftar memakai kontrak `{ data, meta }` yang sama: `total`, `total_page`, `page`,
dan `page_size`. Setiap harga memuat `species_name`, `port`, `province`, `regency`,
`price_per_kg`, `volume_kg`, `data_date`, `retrieved_at`, `age_days`, `is_stale`,
`source`, `source_url`, `market_level: PRODUCER`, `currency: IDR`, serta `unit: kg`.
Sebelum sinkronisasi pertama berhasil, daftar kosong dan status IDLE/RUNNING/FAILED
sesuai kondisi; tidak ada harga rekaan yang menggantikan data sumber.

Lookup spesies menormalisasi nama dan mencocokkan nama persis (`EXACT_NAME`) atau
awalan kelompok kata (`NAME_GROUP`), misalnya Tongkol dengan Tongkol pisang-balaki.
Ini bukan verifikasi taksonomi, mutu, ukuran, atau bentuk produk. Alias yang sama
sekali berbeda, misalnya Madidihang dengan Tuna, tidak dipetakan otomatis. Lookup
mengembalikan maksimal 50 quote per pelabuhan, `total_quotes`, `warnings`, dan status
AVAILABLE/STALE/UNAVAILABLE. Persempit lokasi jika hasil melebihi batas; tidak ada
satu harga nasional yang dibuat dari harga pelabuhan berbeda.

Tool AI `cek_harga_pasar` memakai cache ini dan dapat menerima konteks provinsi
atau pelabuhan. AI diminta menyebutkan sumber/tanggal/lokasi, meminta klarifikasi
untuk kelompok nama dan lokasi yang belum jelas, serta tidak menganggap data lama
sebagai harga terbaru. `reference` tetap berisi harga manual dari master spesies
dengan `source: SPECIES_REFERENCE` dan `is_market_price: false`. Sinkronisasi tidak
mengubah `reference_price_per_kg`, draf penawaran, harga transaksi, atau stok.

Terapkan migrasi `20261223000100_kkp_market_prices` sebelum menjalankan versi ini:

```sh
bun run db:deploy
bun run db:generate
```

Dockerfile menjalankan migrasi saat startup seperti biasa. Untuk menjalankan
sinkronisasi operasional secara terpisah, tersedia `bun run prices:sync`; command
ini tetap menghormati flag aktif, batas harian, lease, dan jeda kegagalan. Tidak
ada endpoint publik yang memicu pengambilan sumber pada setiap request frontend.
Pengujian runtime sinkronisasi/database/AI masih ditunda.

## Alur penawaran email

Alur berikut dapat digunakan tanpa AI:

1. Buat pembeli email melalui `/api/buyers`.
2. Buat draf melalui `POST /api/offers` untuk batch yang masih `IN_STORAGE`.
3. Ajukan pengiriman melalui `POST /api/offers/:id/request-send`; hasilnya usulan
   `PENDING`, belum mengirim email.
4. Pengelola meninjau usulan lalu memanggil `POST /api/approvals/:id/approve`.
5. Backend menyimpan pekerjaan email dalam transaksi persetujuan. Worker mengirim
   melalui Resend dan frontend memantau `/api/email-deliveries/:id`.

Konfigurasi yang diperlukan:

```dotenv
RESEND_API_KEY=re_key_anda
EMAIL_FROM="SegarLaut <onboarding@resend.dev>"
EMAIL_REPLY_TO=email-aktif-pengelola@example.com
```

`To` diambil dari email pembeli, `From` dari `EMAIL_FROM`, dan tujuan balasan dari
`EMAIL_REPLY_TO`. Pengirim `onboarding@resend.dev` hanya dapat digunakan untuk
percobaan ke email pemilik akun Resend. Pengiriman ke penerima lain membutuhkan
domain sendiri yang terverifikasi.

Persetujuan `EXECUTED` berarti perintah pengiriman sudah disimpan. Status email
`ACCEPTED` berarti Resend mengembalikan ID pengiriman, belum membuktikan email
masuk inbox. Pada tahap itu status penawaran menjadi `SENT`. Belum ada webhook
untuk status delivery, bounce, maupun balasan pembeli.

Panduan request, status, retry, pembatalan, serta batas idempotensi disimpan secara
lokal di `docs/resend.md`. Folder `docs/` diabaikan Git dan tidak disertakan dalam
checkout baru.

## Integrasi opsional

| Integrasi | Konfigurasi                                                                         |
| --------- | ----------------------------------------------------------------------------------- |
| Gemini    | `GEMINI_API_KEY`, `AGENT_ENABLED=true`; model opsional melalui `GEMINI_MODEL`       |
| Foto S3   | `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` |
| FCM       | `FIREBASE_SERVICE_ACCOUNT_JSON` dan token perangkat yang didaftarkan pengguna       |

API dasar dan alur penawaran manual berjalan tanpa Gemini. Agen dapat membaca
kondisi stok, menyusun draf, dan membuat usulan. Pengiriman penawaran, penjualan,
serta pembuangan tetap memerlukan persetujuan pengelola. Penilaian foto memerlukan
konfigurasi Gemini dan storage.

Foto disimpan pada object storage terpisah; database menyimpan key serta metadata.
Upload langsung tersedia lewat `POST /api/batches/photo` dengan Bearer token login
(MANAGER atau STAFF). Kirim `multipart/form-data` dengan tepat satu field **file**
bertipe file, berisi JPEG/PNG/WebP berukuran maksimal 5 MB. Tidak perlu JSON
`mime_type` atau PUT ke storage. Backend memeriksa ukuran serta tipe/isi file sebelum
mengunggah, dan tidak memakai nama file pengguna sebagai key penyimpanan.

```sh
curl -X POST 'http://localhost:3000/api/batches/photo' \
  -H 'Authorization: Bearer TOKEN_LOGIN' \
  -F 'file=@/path/foto.jpg;type=image/jpeg'
```

Respons HTTP 201:

```json
{ "photo_key": "demo-coop/uuid.jpg" }
```

Gunakan `photo_key` tersebut di JSON `POST /api/batches` bersama data batch, atau
di `PATCH /api/batches/:id` untuk mengganti foto. Saat memakai FormData di frontend,
biarkan HTTP client membuat header Content-Type beserta boundary secara otomatis.
Field/file tambahan ditolak; file terlalu besar menghasilkan 413, file kosong atau
isi yang tidak sesuai menghasilkan 400, dan storage yang belum dikonfigurasi
menghasilkan 503. Storage tetap memerlukan konfigurasi S3 yang sama. Tidak ada
migrasi database baru.

Untuk Supabase Storage, buat bucket (contoh: `batch-photos`), aktifkan
protokol S3 dan buat pasangan access key/secret key di konfigurasi Storage.
Salin endpoint serta region dari dashboard ke Variables backend Railway:

```dotenv
S3_ENDPOINT=https://PROJECT_REF.storage.supabase.co/storage/v1/s3
S3_REGION=REGION_DARI_DASHBOARD_SUPABASE
S3_BUCKET=batch-photos
S3_ACCESS_KEY_ID=ACCESS_KEY_S3
S3_SECRET_ACCESS_KEY=SECRET_KEY_S3
```

Endpoint tidak menyertakan nama bucket; `S3_BUCKET` berisi nama bucket saja.
Region harus mengikuti project Supabase, bukan default `auto`. Kredensial S3
berbeda dari API key `anon`/`service_role`, dan hanya disimpan pada backend.
Client memakai `forcePathStyle: true` sesuai
[panduan S3 Supabase](https://supabase.com/docs/guides/storage/s3/authentication).
Deploy ulang backend setelah memperbarui Variables atau kode.

Jika bucket public, aktifkan URL foto permanen dengan variable berikut. Nilainya
adalah URL publik **bucket**, termasuk nama bucket, tanpa key file:

```dotenv
S3_PUBLIC_BASE_URL=https://PROJECT_REF.supabase.co/storage/v1/object/public/batch-photos
```

`GET /api/batches/:id/photo` akan mengembalikan `photo_url` publik dan
`expires_in: null`. Frontend dapat memakai URL tersebut langsung tanpa pembaruan
setiap 5 menit. Autentikasi endpoint backend tetap berlaku; akses file melalui URL
publik mengikuti pengaturan bucket. File tetap tersedia selama objek ada dan
bucket tetap public. Jangan isi variable ini untuk bucket private; jika tidak
diisi, endpoint tetap menghasilkan signed URL dengan `expires_in: 300`.
Konfigurasi ini tidak mengubah akses bucket maupun key yang disimpan di database.
Lihat [format URL publik Supabase](https://supabase.com/docs/guides/storage/serving/downloads).

Jika upload masih menghasilkan 500, lihat Deploy Logs pada deployment aktif
Railway untuk penyebab sebenarnya. Pesan 5xx pada respons API sengaja dibuat
umum. Error seperti `NoSuchBucket`, `AccessDenied`, `SignatureDoesNotMatch`, atau
error DNS memerlukan pemeriksaan bucket, kredensial, region, atau endpoint terkait;
jangan membagikan nilai secret maupun URL bertanda tangan ketika menyalin log.

Alur presigned URL tetap tersedia lewat `POST /api/batches/photo-upload` dengan
JSON `{ "mime_type": "image/jpeg" }`, kemudian PUT file ke `upload_url` dan pakai
`key` sebagai `photo_key`. Untuk menampilkan foto, panggil
`GET /api/batches/:id/photo`; endpoint memeriksa akses koperasi sebelum memberikan
URL publik atau sementara sesuai konfigurasi.
Notifikasi tetap disimpan di database dan diterbitkan lewat SSE meskipun FCM belum
dikonfigurasi.

Upload suhu langsung membuat peringatan ketika status ruang berubah ke `YELLOW`
atau `RED`, tanpa menunggu AI. Status yang tetap sama tidak membuat peringatan
baru; kembali ke `GREEN` cukup memperbarui data/SSE. Riwayat notifikasi disimpan
dalam transaksi yang sama dengan perubahan status ruang. Pengiriman push dilakukan
setelah commit dan tidak membatalkan upload suhu jika gagal.

Setelah mengisi kredensial Firebase pada backend, frontend perlu mendapatkan token
FCM dari project yang sama dan mendaftarkannya melalui
`POST /api/notifications/devices`. Panduan setup, payload, status pengiriman, serta
batasan retry tersedia pada dokumentasi lokal `docs/push-notifications.md`.

## Tes push Android 30 detik

Tombol tes pada Profil mobile memakai `POST /api/notifications/push-test`.
Kirim Bearer token, header `Idempotency-Key`, dan body `{ "device_id": "ID_PERANGKAT" }`.
Perangkat harus Android yang terdaftar milik akun aktif. Respons 202 memuat
`id`, `status`, `scheduled_for`, dan `server_time`. Status dapat dibaca melalui
`GET /api/notifications/push-test/:id`, khusus pemilik tes dalam koperasinya.

Tes disimpan pada Notification dengan waktu kirim 30 detik ke depan dan hanya
satu penerima/perangkat. Riwayat serta unread count tidak menampilkan tes sebelum
waktu jadwal. Worker pada `src/server.ts` mengambil jadwal jatuh tempo setiap
sekitar satu detik dengan transaksi dan `FOR UPDATE SKIP LOCKED`; aplikasi HP
tidak perlu tetap terbuka. Pengiriman menggunakan FCM, bukan notifikasi lokal.

Ada migrasi baru `20261224000100_schedule_push_tests`. Sebelum memakai BE ini:

```sh
bun run db:deploy
bun run db:generate
```

Jalankan kembali server setelah migrasi dan gunakan Prisma Client hasil generate
terbaru. Kredensial Firebase menggunakan konfigurasi backend yang sudah tersedia.

Endpoint tes dibatasi tiga permintaan per menit, satu tes aktif per perangkat.
Mengulang request yang sama memakai kunci idempotensi yang sama mengembalikan
tes semula. Worker memeriksa kembali kepemilikan perangkat sebelum pengiriman.
Pesan yang sudah diterima FCM tidak dapat ditarik kembali. SSE tes ditujukan
khusus pemiliknya.

`sent` berarti FCM menerima pengiriman, belum membuktikan Android menampilkan
notifikasi. Pengiriman yang terputus ditandai `unknown` tanpa replay otomatis;
tes yang lebih dari lima menit lewat jadwal dibatalkan. Pesan tes memiliki TTL
60 detik agar tidak muncul lama setelah perangkat kembali online. Opsi TTL dan
collapse mengikuti [Firebase AndroidConfig](https://firebase.google.com/docs/reference/admin/node/firebase-admin.messaging.androidconfig).
Pengujian FCM nyata/foreground/background belum dijalankan.

## Antrean, recovery, dan jadwal

Pekerjaan agen dan email disimpan di PostgreSQL. Pekerjaan agen yang masih `QUEUED`
dapat dilanjutkan setelah restart. Eksekusi agen yang terputus tidak otomatis
mengulang tool yang mungkin sudah mengubah data; pekerjaan ditandai untuk ditinjau
atau diselesaikan dari hasil yang sudah tersimpan.

`POST /api/chat` mendukung `Idempotency-Key` dan `async: true`. Respons HTTP 200
berisi hasil selesai; HTTP 202 berisi `job_id` serta `status` untuk dipantau lewat
`/api/agent-jobs/:id`. Chat pengguna dibatasi ke pemiliknya.

`DELETE /api/chat` menghapus seluruh pesan akun MANAGER yang sedang login dan
mengembalikan `{ "success": true, "deleted_count": 2 }` (jumlah mengikuti pesan
yang terhapus). Operasi tidak memerlukan body dan dapat digunakan saat agen AI
dinonaktifkan. Penghapusan ditolak dengan 409 selama masih ada job CHAT milik akun
tersebut berstatus QUEUED/RUNNING; tunggu selesai atau batalkan antrean dahulu.

Job percakapan lama diarsipkan dari endpoint daftar/detail job, bukan dieksekusi
ulang atau dihapus dari penyimpanan audit. Chat baru mengambil konteks dari pesan
yang masih tersedia. Penghapusan dan penerimaan pesan memakai lock transaksi
yang sama agar konteks lama tidak terbawa oleh pengiriman bersamaan. Retry dengan
idempotency key dari percakapan yang telah dihapus ditolak dengan 409; pesan baru
harus memakai key baru. Data batch, persetujuan, log aktivitas, dan audit eksekusi
tetap tersimpan. Event `chat.cleared` ditujukan hanya kepada akun pemilik.

Fitur ini memerlukan migrasi `20261223000000_archive_cleared_chat_jobs`.
Jalankan `bun run db:deploy` pada database deployment sebelum menjalankan versi
backend ini (Dockerfile menjalankan migrasi saat startup seperti biasa), lalu
gunakan mobile yang menyediakan tombol **Hapus riwayat**.

Persetujuan `APPROVED` yang terputus dipulihkan menjadi `FAILED` setelah lease
eksekusinya habis, dengan catatan audit. Recovery melewati transaksi eksekusi aktif
dan tidak menjalankan ulang tindakan HIGH secara otomatis. Worker email mempunyai
aturan retry tersendiri dengan payload dan idempotency key tetap.

| Jadwal Asia/Jakarta           | Pekerjaan                                              |
| ----------------------------- | ------------------------------------------------------ |
| Setiap jam                    | Perbarui estimasi umur simpan batch aktif              |
| Startup dan 06.00             | Sinkronkan cache harga produsen KKP (dibatasi harian)  |
| 07.00                         | Agen menyusun prioritas penjualan jika diaktifkan      |
| 17.00                         | Susun laporan harian dan notifikasi                    |
| Setiap lima menit             | Eskalasi persetujuan PENDING yang melewati batas waktu |
| Saat startup dan setiap menit | Recovery persetujuan terputus                          |

Untuk deployment saat ini, gunakan satu instance aplikasi: cron dan SSE masih
lokal di proses. Worker agen memakai satu koneksi koordinasi dan koneksi lain
untuk query/aksi; pool PostgreSQL perlu menyediakan setidaknya dua koneksi.

## Deployment

Dockerfile yang tersedia memasang dependensi, membuat Prisma Client, lalu
menjalankan migrasi sebelum server dimulai. Jika memakai Dockerfile tersebut,
startup command sudah tersedia. Jika menjalankan tanpa Docker, terapkan migrasi
dan generate client sebelum `bun run start`.

Pada Railway, isi konfigurasi database dan layanan yang digunakan melalui Variables.
Server mendengarkan `0.0.0.0` dan menggunakan `PORT` dari environment. Isi
`CORS_ORIGIN` dengan origin frontend; beberapa origin dapat dipisahkan koma.
Konfigurasi email memakai HTTPS API Resend, bukan koneksi SMTP.

Gunakan `/health` untuk memeriksa respons proses dan `/docs` untuk dokumentasi API.
Perubahan lokal baru tersedia pada deployment setelah commit tersebut dikirim ke
repositori dan versi barunya di-deploy. Seed dijalankan secara terpisah bila
memerlukan data demo; tidak dijalankan otomatis pada startup produksi.

## Status dan batasan

Kode integrasi Gemini, storage, FCM, dan Resend tersedia, tetapi koneksi layanan
sebenarnya, migrasi deployment, serta alur recovery perlu diverifikasi pada tahap
pengujian integrasi. Pengiriman email sungguhan belum diverifikasi dalam pengerjaan
terakhir. Pengisian environment saja belum membuktikan pengiriman berhasil.

Parameter umur simpan, estimasi mutu, harga referensi manual/seed adalah data
demo yang memerlukan validasi domain. Harga produsen KKP mempunyai tanggal sumber,
lokasi, dan keterbatasan pembaruan tersendiri. Penilaian foto dan estimasi sistem tidak
menetapkan keamanan pangan. Pengiriman WhatsApp belum diintegrasikan.

## Diagnosis pengiriman FCM

Jika tes push berstatus `failed`, periksa Deploy Logs Railway pada waktu tes.
Backend mencatat event `fcm_delivery_failed` berisi `notification_id`, tahap
(`firebase_init`, `device_lookup`, `fcm_send`, `token_cleanup`, atau `save_status`),
serta kode, jumlah kegagalan, dan petunjuk perbaikan. Objek error SDK, private key,
token FCM, dan header Authorization tidak dicatat.

Kode `messaging/mismatched-credential` mengarah ke project Firebase APK/backend
yang berbeda. `app/invalid-credential` mengarah ke service account backend yang
perlu diperiksa. Log ini membantu diagnosis; tidak mengulang pengiriman otomatis
atau mengubah status pengiriman yang belum pasti menjadi sukses. Pembaruan logging
memerlukan deploy ulang BE, tanpa migrasi database atau build APK baru.

## Pengingat pencatatan suhu setiap jam

Scheduler mengirim pengingat pada menit 00 setiap jam, zona waktu Asia/Jakarta
(misalnya 08.00, 09.00, 10.00), khusus akun STAFF aktif pada koperasi yang memiliki
ruang pendingin. MANAGER tidak menjadi penerima pengingat ini. Pengingat tetap
terjadwal meskipun suhu baru dicatat; intervalnya mengikuti jam, bukan waktu login
atau pencatatan terakhir. Pengingat berikutnya berjalan pada pergantian jam setelah
backend aktif; jam yang terlewat saat backend mati tidak dikirim bertumpuk.

Satu notifikasi per koperasi per jam disimpan beserta penerimanya. ID deterministik
dan transaksi mencegah klaim ganda lintas instance/restart. Pengiriman yang sudah
diklaim tidak diulang otomatis; jika terputus, status ditandai unknown pada siklus
berikutnya. Peran STAFF diperiksa kembali saat mencari perangkat tujuan. Riwayat
notifikasi tetap tersedia bagi penerima, termasuk bila perangkat tidak terdaftar.

FCM Android memakai data `type: temperature_reminder`, masa berlaku satu jam, dan
collapse key yang sama agar pengingat lama tidak menumpuk saat HP offline. Ketukan
push pada mobile terbaru membuka Catat suhu manual. Backend harus tetap berjalan,
Firebase sudah terkonfigurasi, dan staf sudah login serta mengizinkan notifikasi.
Tidak bergantung pada AI dan tidak memerlukan migrasi atau variabel baru.
