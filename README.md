# SegarLaut Backend

Backend MVP pemantauan rantai dingin ikan: Bun, TypeScript, Fastify, Prisma 6,
PostgreSQL 16, dan Gemini function calling. Dokumentasi interaktif ada di `/docs`.

## Menjalankan lokal

Prasyarat: Bun 1.3.11, Node.js 22+, dan PostgreSQL 16. Docker Compose sudah tersedia
jika ingin menjalankan PostgreSQL sendiri; setup Docker tidak dijalankan otomatis.

```bash
bun install --frozen-lockfile
cp .env.example .env # hanya jika .env belum ada
bun run db:generate
```

Isi `DATABASE_URL`, `JWT_SECRET` (minimal 32 karakter), `DEVICE_API_KEY` (minimal
16 karakter), dan `SEED_PASSWORD` (minimal 12 karakter) di `.env`. Gunakan nilai acak
untuk kedua kunci. Pada setup awal, `.env` lokal sudah dibuat dengan kunci acak dan
password seed; file ini tidak masuk Git.

Setelah PostgreSQL tersedia:

```bash
# Opsional, setelah Docker Anda siap:
bun run db:up

# Terapkan migrasi yang sudah disertakan, lalu isi data demo:
bun run db:deploy
bun run db:seed
bun run dev
```

`GET http://localhost:3000/health` mengembalikan `{"ok":true}`. Buka
`http://localhost:3000/docs` untuk mencoba API. Server memeriksa koneksi database
saat startup. `bun run db:migrate --name nama_perubahan` digunakan ketika mengubah
skema selama pengembangan; simpan file migrasi hasilnya dalam Git.

Pembaruan backend operasional menambahkan empat migrasi: tanggal jual/buang,
metadata foto, status akun/versi sesi, dan notifikasi/perangkat. Terapkan dengan
`bun run db:deploy` sebelum seed atau menjalankan versi server terbaru. Error
P2022 seperti kolom `isActive` belum tersedia menandakan database yang dituju
belum menerima migrasi tersebut. Gunakan koneksi/file `--env-file` yang sama
untuk deploy migrasi dan seed.

Seed membuat koperasi `demo-coop`, ruang `demo-room`, batch tuna `demo-batch`,
akun pengelola `manager@segarlaut.local`, dan staf `staff@segarlaut.local`.
Keduanya menggunakan `SEED_PASSWORD` lokal. Email dapat diganti melalui
`SEED_MANAGER_EMAIL`/`SEED_STAFF_EMAIL`. Seed dapat diulang tanpa mereset akun,
stok, atau keputusan yang sudah ada; mengubah `SEED_PASSWORD` tidak mereset akun lama.

```bash
curl -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"manager@segarlaut.local","password":"ISI_SEED_PASSWORD_ANDA"}'
```

Gunakan token hasil login lewat tombol **Authorize** pada Swagger atau header
`Authorization: Bearer <token>`. Token berlaku 8 jam; peran dan koperasi pengguna
diperiksa kembali dari database pada setiap permintaan.

## Endpoint

| Method    | Path                         | Akses                               |
| --------- | ---------------------------- | ----------------------------------- |
| GET       | `/health`                    | Publik                              |
| GET       | `/docs`                      | Publik, Swagger UI                  |
| POST      | `/api/auth/login`            | Publik, dibatasi 10 kali/menit      |
| GET       | `/api/auth/me`               | Login, profil dan koperasi          |
| GET       | `/api/dashboard`             | Pengelola, ringkasan dashboard      |
| POST      | `/api/ingest/temperature`    | `x-device-key`                      |
| GET       | `/api/rooms`                 | Login                               |
| GET       | `/api/rooms/:id/readings`    | Pengelola, grafik riwayat suhu      |
| GET, POST | `/api/batches`               | Login                               |
| GET       | `/api/batches/:id`           | Login, detail batch/spesies/ruang   |
| GET       | `/api/batches/:id/photo`     | Login, URL baca foto selama 5 menit |
| GET       | `/api/batches/species`       | Login                               |
| POST      | `/api/batches/photo-upload`  | Login                               |
| GET       | `/api/approvals`             | Login                               |
| GET       | `/api/approvals/:id`         | Login, detail usulan dan konteks    |
| POST      | `/api/approvals/:id/approve` | Pengelola                           |
| POST      | `/api/approvals/:id/reject`  | Pengelola                           |
| GET       | `/api/activity`              | Pengelola                           |
| GET, POST | `/api/chat`                  | Pengelola                           |
| GET       | `/api/reports/daily`         | Pengelola                           |
| GET       | `/api/reports`               | Pengelola, laporan periode          |
| GET       | `/api/reports/agent-runs`    | Pengelola                           |
| GET       | `/api/events`                | Login, SSE                          |

Endpoint daftar menerima `take` (1–100, default 50) dan `skip`. Batch dapat difilter
dengan `?status=IN_STORAGE`; persetujuan dengan `?status=PENDING`. Seluruh data
operasional dibatasi koperasi dari JWT. Daftar spesies merupakan referensi bersama.

Endpoint daftar lama (`rooms`, `batches`, `approvals`, `activity`, `chat`, dan
`reports/agent-runs`) tetap mengembalikan array secara default. Tambahkan
`include_meta=true` untuk `{ "data": [...], "meta": { "total": 0, "take": 50,
"skip": 0, "has_more": false } }`. Metadata juga tersedia pada header
`x-total-count`, `x-page-size`, `x-offset`, dan `x-has-more`, yang diekspos melalui
CORS. Daftar mendukung `search`; batch juga menerima `room_id`, `species_id`,
`status`, dan `sort=priority|remaining_hours|received_at`. Log aktivitas menerima
`action`, `tool_name`, `actor_type`, `batch_id`, `room_id`, serta `from`/`to` ISO.
Daftar baru untuk pembeli, pengguna, dan notifikasi selalu memakai `{data, meta}`.

## Pengelolaan backend

| Method             | Endpoint                          | Fungsi                                              |
| ------------------ | --------------------------------- | --------------------------------------------------- |
| POST               | `/api/rooms`                      | Buat ruang, pengelola                               |
| GET, PATCH, DELETE | `/api/rooms/:id`                  | Detail, koreksi, hapus ruang kosong tanpa riwayat   |
| GET, POST          | `/api/buyers`                     | Daftar/pencarian dan tambah pembeli, pengelola      |
| GET, PATCH, DELETE | `/api/buyers/:id`                 | Detail, ubah, hapus pembeli tanpa riwayat penawaran |
| GET, POST          | `/api/users`                      | Daftar dan buat akun dalam koperasi, pengelola      |
| GET, PATCH, DELETE | `/api/users/:id`                  | Detail, ubah akses/reset password, nonaktifkan akun |
| POST               | `/api/auth/change-password`       | Ganti password dengan verifikasi password saat ini  |
| PATCH              | `/api/batches/:id`                | Koreksi batch aktif dan ganti/hapus foto            |
| POST               | `/api/batches/:id/assess-quality` | Penilaian foto melalui Gemini saat AI aktif         |
| GET                | `/api/notifications`              | Riwayat notifikasi pengguna, filter `unread=true    | false` |
| GET                | `/api/notifications/unread-count` | Jumlah notifikasi belum dibaca                      |
| PATCH              | `/api/notifications/:id/read`     | Tandai notifikasi sendiri sebagai dibaca            |
| POST               | `/api/notifications/read-all`     | Tandai semua notifikasi sendiri sebagai dibaca      |
| GET, POST          | `/api/notifications/devices`      | Daftar dan registrasi perangkat FCM sendiri         |
| DELETE             | `/api/notifications/devices/:id`  | Lepaskan perangkat sendiri                          |

Ruang memakai `name`, `ideal_temp_c`, dan `max_temp_c`; suhu ideal harus berada di
bawah atau sama dengan batas maksimum. Penghapusan ruang yang memiliki batch
atau bacaan suhu ditolak dengan 409. Pembeli memakai `name`, `contact`,
`channel` (`whatsapp`/`email`), `interested_species` (ID spesies), dan opsional
`offered_price_per_kg`. Pembeli dengan riwayat penawaran dipertahankan untuk audit.

Pembuatan pengguna memakai `name`, `email`, `password` (12–200 karakter), dan
`role` (default STAFF). PATCH dapat mengubah field tersebut serta `is_active`.
DELETE menonaktifkan akun. Pengelola aktif terakhir tidak dapat dinonaktifkan
atau diturunkan perannya. Perubahan akses/password mencabut sesi lama melalui
versi token; pengguna harus login ulang. Password/hash tidak dikembalikan atau
dicatat ke log. Ganti password sendiri memakai `current_password` dan
`new_password`; perubahan berhasil juga mengakhiri sesi lama. SSE memeriksa
ulang akses pada heartbeat setiap 25 detik.

PATCH batch menerima `code`, `species_id`, `room_id`, `fisherman_name`,
`weight_kg`, `received_at`, dan `photo_key`. Gunakan `photo_key: null` untuk
menghapus keterkaitan foto. Batch SOLD/DISCARDED serta batch dengan usulan
PENDING/APPROVED atau penawaran DRAFT/SENT tidak dapat dikoreksi. Status jual,
harga transaksi, dan pembuangan tetap melalui persetujuan. Pergantian foto
menghapus hasil mutu sebelumnya; koreksi mengosongkan estimasi umur simpan
sampai dihitung ulang. Perubahan mengirim event `batch.updated`.

`GET /api/dashboard` (pengelola) memberikan `summary`, `stock_by_species`,
`rooms`, dan `top_risk_batches` dalam satu snapshot database. Jumlah stok hanya
menghitung batch IN_STORAGE. Lima batch paling berisiko diurutkan berdasarkan
`remaining_hours` terakhir yang tersimpan; batch tanpa estimasi dihitung terpisah
sebagai `unestimated_batches`. Setiap ruang menyertakan `latest_reading` dan
`reading_stale` jika belum ada bacaan atau bacaan terakhir lebih dari 15 menit.

`GET /api/approvals/:id` menyediakan detail usulan, `batch` beserta spesies/ruang,
`offer` beserta pembeli, dan `decided_by` untuk halaman kartu persetujuan.
Konteks yang belum ada atau sudah tidak tersedia bernilai `null`; semua lookup
konteks tetap dibatasi koperasi pengguna. Endpoint ini hanya membaca data.

Grafik suhu memakai `GET /api/rooms/:id/readings?from=...&to=...`. Parameter waktu
berupa ISO 8601 dengan zona waktu; `from` inklusif dan `to` eksklusif. Default
24 jam terakhir, maksimal 31 hari. Riwayat diurutkan dari terlama dengan `take`
(default 2000, maksimal 10000) dan `skip`. Response berisi `room`, `readings`,
`total`, `take`, `skip`, serta `has_more`. Setiap bacaan memiliki `above_limit`
berdasarkan batas suhu ruang saat ini.

`GET /api/reports/daily?date=2026-12-19` memilih hari menurut kalender
`Asia/Jakarta`; tanpa `date`, laporan memakai hari ini. Field lama seperti
`sold_kg_today` dan `revenue_rp_today` mengikuti tanggal yang dipilih. Response
juga menyertakan `received_kg_today`, `discarded_kg_today`, dan
`temperature_incidents_today`. Stok aktif dan jumlah persetujuan pending tetap
menunjukkan kondisi saat laporan dibuka.

`GET /api/reports?from=2026-12-01&to=2026-12-07` memberikan `totals`, deret `daily`
(termasuk hari tanpa transaksi), dan `current_inventory`. Kedua tanggal inklusif
dalam zona Jakarta, default tujuh hari terakhir, maksimal 93 hari. Tanggal keluar
stok mengikuti `sold_at`/`discarded_at`. Migrasi mengisi transaksi lama dari
`updated_at` yang tersimpan saat migrasi. Kejadian suhu dihitung
dari log perubahan ruang menjadi RED, bukan jumlah setiap bacaan panas.
`current_inventory` adalah snapshot saat permintaan dan memiliki `as_of`,
bukan rekonstruksi saldo stok historis.

Semua nama field JSON request, response, dan payload SSE memakai **snake_case**,
termasuk objek bersarang seperti `proposed_params`, `final_params`, hasil tool,
dan log aktivitas. Contoh: `coop_id`, `room_id`, `weight_kg`, `received_at`,
`remaining_hours`, serta `run_id`. Nilai seperti `IN_STORAGE`, ID, tanggal ISO,
dan URL upload dipertahankan. Struktur OpenAPI di `/docs/json` mengikuti standar
OpenAPI; nama field data aplikasi di Swagger mengikuti kontrak snake_case.

Contoh response login:

```json
{
  "token": "JWT_TOKEN",
  "user": {
    "id": "demo-manager",
    "name": "Pengelola Demo",
    "role": "MANAGER",
    "coop_id": "demo-coop"
  }
}
```

Contoh body pembuatan batch:

```json
{
  "code": "TUNA-002",
  "species_id": "demo-tuna",
  "room_id": "demo-room",
  "fisherman_name": "Pak Budi",
  "weight_kg": 25
}
```

Kontrak ini menggantikan nama field camelCase sebelumnya. Frontend dan perangkat
harus mengirim field baru; body batch, ingest, upload foto, dan persetujuan menolak
nama field lama agar perubahan tidak diam-diam terabaikan. Nama field internal
TypeScript, Prisma, dan parameter tool agen tidak berubah.

Setujui dengan body `{}` atau `{"edited_params":{"price_per_kg":30000}}`;
target `batch_id`/`offer_id` tidak dapat diganti. Tolak dengan
`{"reason":"Periksa mutu secara manual dahulu"}`.

SSE mendukung header bearer dan `?token=` untuk `EventSource` browser. Koneksi
berakhir setelah 10 menit atau ketika token kedaluwarsa; klien dapat menyambung
kembali. Event: `temperature`, `notification`, `batch.created`, `approval.created`,
`approval.executed`, `approval.rejected`, `approval.failed`, `agent.finished`, dan
`agent.failed`. Permintaan otomatis tidak dicatat agar query token tidak tersimpan
di log aplikasi; konfigurasi reverse proxy juga perlu menyamarkan query token.
SSE belum menyimpan histori atau mendukung replay.

## Agen dan persetujuan

API dasar berjalan tanpa Gemini. Untuk mengaktifkan agen, isi `GEMINI_API_KEY`
dan set `AGENT_ENABLED=true`, lalu restart server. `GEMINI_MODEL` dapat diubah.
Default `gemini-3.5-flash-lite` mengikuti [halaman model resmi Google](https://ai.google.dev/gemini-api/docs/models/gemini-2.5-flash)
yang mengarahkan migrasi dari model pada dokumen awal. Loop mempertahankan respons
model lengkap beserta thought signature dan ID function call sesuai
[dokumentasi function calling](https://ai.google.dev/gemini-api/docs/function-calling).

| Risiko | Tool                                                                                                                                           | Perilaku                                                   |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| LOW    | `catat_batch`, `nilai_mutu_foto`, `baca_suhu`, `hitung_umur_simpan`, `cek_harga_pasar`, `cari_pembeli`, `susun_draf_penawaran`, `buat_laporan` | Otomatis dan dicatat                                       |
| MEDIUM | `kirim_peringatan_staf`, `ubah_prioritas_jual`                                                                                                 | Otomatis, dicatat, dan notifikasi                          |
| HIGH   | `kirim_penawaran`, `terima_tawaran`, `jual_diskon`, `buang_stok`                                                                               | Membuat usulan PENDING; hanya pengelola dapat mengeksekusi |

Flag persetujuan berada di backend dan tidak dapat diubah model. Unique index
parsial PostgreSQL mencegah duplikasi usulan PENDING, termasuk saat permintaan
serentak. Persetujuan mengklaim status secara atomik sebelum menjalankan tool;
mutasi database, hasil eksekusi, dan log disimpan dalam satu transaksi. Kegagalan
menjadi FAILED. Eksekusi mengunci baris persetujuan dan memiliki token kepemilikan
serta batas waktu `APPROVAL_EXECUTION_TIMEOUT_MS=30000` (ditambah tenggang 15 detik
untuk lease). Token bersifat internal dan tidak dikirim ke frontend. Pemulihan
berjalan saat startup dan setiap menit, termasuk ketika AI dinonaktifkan. Status
APPROVED yang lease-nya habis ditandai FAILED dan dicatat sebagai
`approval_recovered`; transaksi eksekusi aktif dilewati melalui `SKIP LOCKED`.
Data APPROVED lama tanpa lease dipulihkan setelah dua menit. Eksekusi yang sudah
EXECUTED tidak ditimpa jika koneksi terputus saat konfirmasi commit.

Pengelola juga dapat memanggil `POST /api/approvals/recover` untuk koperasinya
sendiri; respons `{ "recovered": ["id"] }` berisi maksimal 100 ID per panggilan.
Daftar/detail usulan menyertakan `execution_lease_until`, `recovered_at`, dan
`recovery_reason`. Pemulihan tidak menjalankan ulang tool dan tidak mengembalikan
status ke PENDING: pengelola meninjau data/log sebelum membuat usulan baru.
Semua tool persetujuan saat ini hanya mengubah database dalam transaksi yang
sama; integrasi pengiriman eksternal nantinya membutuhkan idempotensi penyedia
dan pencatatan pengiriman tersendiri.

Antrean agen berjalan satu per satu, maksimal 100 pekerjaan menunggu, dan setiap
run dibatasi `MAX_AGENT_STEPS` (default 8; berlaku untuk putaran dan jumlah tool).
Hasil disimpan di `AgentRun`. Penolakan membangunkan agen untuk mencari alternatif
jika agen aktif. Jadwal memakai zona `Asia/Jakarta`:

Gateway Gemini menggunakan retry terbatas untuk 408/429/5xx dan mempertimbangkan
`RetryInfo` dari penyedia. Default `AI_MAX_RETRIES=2`,
`AI_REQUEST_TIMEOUT_MS=30000`, `AI_RUN_TIMEOUT_MS=120000`, serta
`AI_MAX_OUTPUT_TOKENS=2048`. Kesalahan autentikasi/parameter tidak diulang.
Retry hanya mengulang permintaan model; hasil aksi tulis identik disimpan selama
satu run agar tidak dijalankan ulang. Riwayat keputusan terakhir disertakan
dalam konteks. Respons model lengkap/thought signature dan ID function call
tetap dipertahankan. Antrean berhenti dan membatalkan permintaan saat shutdown
sebelum koneksi database ditutup.

| Jadwal         | Pekerjaan                                                |
| -------------- | -------------------------------------------------------- |
| Setiap jam     | Hitung ulang umur simpan batch aktif                     |
| 07.00          | Agen menyusun prioritas jual                             |
| 17.00          | Laporan harian dan notifikasi                            |
| Setiap 5 menit | Eskalasi PENDING melewati `APPROVAL_ESCALATE_MINUTES`    |
| Setiap menit   | Pemulihan persetujuan APPROVED yang eksekusinya terputus |

Eskalasi mengirim pengingat satu kali dan tidak mengeksekusi usulan. Pekerjaan agen
disimpan di PostgreSQL. `QUEUED` dilanjutkan setelah restart; advisory lock transaksi
menjaga satu worker aktif lintas instance. Worker memakai satu koneksi koordinasi
selama run serta koneksi terpisah untuk query/aksi; pool database harus menyediakan
setidaknya dua koneksi. Default `AGENT_QUEUE_LIMIT=100`, `AGENT_POLL_MS=2000`.
Pekerjaan `RUNNING` yang terputus ditandai `FAILED`, tanpa mengulang aksi yang mungkin
sudah tercatat. Jika hasil run sudah tersimpan, worker menyelesaikan pekerjaan dan
menyimpan balasan chat tanpa memanggil model/tool lagi. Tidak ada retry otomatis
untuk pekerjaan gagal. Pemulihan tetap berjalan ketika agen dinonaktifkan.

`POST /api/chat` menerima `message` dan opsional `async: true`. Default menunggu
maksimal `AGENT_HTTP_WAIT_MS=20000`: selesai mengembalikan HTTP 200 dengan
`run_id`, `status`, `summary`; jika masih antre/berjalan, HTTP 202 berisi
`job_id` dan `status`. Kirim header `Idempotency-Key` yang sama untuk mengulangi
pengiriman pesan yang sama tanpa membuat pekerjaan atau pesan ganda. Pesan berbeda
dengan key sama ditolak 409. Gunakan key baru hanya untuk pekerjaan baru.

Pengelola dapat membaca `GET /api/agent-jobs` (paginasi `take`, `skip`, `status`),
`GET /api/agent-jobs/:id` (hasil/error), dan membatalkan pekerjaan yang belum dimulai
melalui `POST /api/agent-jobs/:id/cancel`. Daftar mencakup pekerjaan sistem koperasi
dan chat milik pengelola sendiri. SSE `agent.job_updated` membawa ID pekerjaan;
event chat hanya diterima pemohon. Balasan tetap disimpan saat koneksi HTTP putus.
Cron dan SSE masih berada dalam proses: jalankan satu instance untuk MVP agar cron
tidak menjadwalkan pekerjaan ganda dan event SSE tidak terpisah antarinstance.

## Simulator suhu

Dengan API dan database aktif:

```bash
bun run sim:suhu demo-room 6 3 5
```

Simulator mengirim suhu 6°C tiga kali setiap lima detik dengan `DEVICE_API_KEY`
dari `.env`. Atur `API_BASE_URL` untuk API di alamat lain. Endpoint ingest menerima
`room_id`, `temp_c`, `source`, dan opsional `recorded_at` ISO. Waktu sensor harus dalam
15 menit terakhir dan maksimal 1 menit di masa depan. Perubahan status ruang
membangunkan agen jika aktif. Uji alur penjualan dengan chat pengelola, lihat
usulan PENDING, lalu setujui dan periksa log aktivitas. Hasil usulan Gemini dapat
bervariasi; suhu tinggi tidak menjamin selalu muncul usulan penjualan.

## Foto, notifikasi, dan batas demo

Isi variabel `S3_*` untuk penyimpanan S3-compatible. Minta URL upload melalui
`POST /api/batches/photo-upload` dengan `{"mime_type":"image/jpeg"}`, PUT gambar ke
`upload_url` dengan Content-Type yang sama, lalu gunakan `key` sebagai `photo_key`
saat membuat batch. Atur CORS bucket agar frontend dapat mengunggah. Penilaian
mutu membaca objek milik koperasi dari S3 (JPEG/PNG/WebP, maksimal 5 MB), lalu
mengirimkannya ke Gemini. Foto tidak diambil dari URL arbitrer.

Sebelum `photo_key` disimpan, backend memeriksa keberadaan objek, Content-Type,
ukuran, dan signature awal JPEG/PNG/WebP. Metadata `photo_mime_type`,
`photo_size_bytes`, dan `photo_etag` disimpan bersama batch. Upload harus selesai
sebelum membuat/mengubah batch. Endpoint `assess-quality` memvalidasi struktur
skor/alasan, menolak hasil jika foto/status berubah selama proses, menyimpan
log, dan menghitung ulang estimasi umur simpan. Endpoint ini dibatasi lima
permintaan per menit per IP dan memerlukan AI diaktifkan.

Untuk menampilkan foto, panggil `GET /api/batches/:id/photo` menggunakan JWT.
Response berisi `photo_key`, `photo_url`, dan `expires_in: 300`. Gunakan
`photo_url` tersebut pada elemen gambar dan minta URL baru setelah kedaluwarsa.
Field `photo_url` pada data batch lama masih berisi kunci objek; endpoint `/photo`
menghasilkan URL HTTPS untuk membacanya. File tetap berada di bucket privat dan
endpoint memeriksa kepemilikan koperasi. URL upload dan baca dikirim dengan
`Cache-Control: private, no-store`.

Notifikasi disimpan per penerima aktif dalam koperasi dan diteruskan melalui
SSE. Untuk FCM, registrasikan `{ "token": "FCM_TOKEN", "platform": "web" }`
melalui `/api/notifications/devices`; platform lain adalah `android` dan `ios`.
Token hanya dikirim ke perangkat milik pengguna aktif di koperasi yang sesuai,
tanpa topic publik. Token yang tidak lagi valid dihapus setelah respons FCM.
Kegagalan push tidak menghapus riwayat notifikasi atau mengulang aksi bisnis.
Tanpa Firebase, riwayat dan SSE tetap tersedia. Kredensial penyedia FCM tetap
menggunakan `FIREBASE_SERVICE_ACCOUNT_JSON`.

`kirim_penawaran` mencatat status SENT sebagai **simulasi lokal** dan mengembalikan
`delivery: SIMULATED`. Pesan belum dikirim melalui WhatsApp/email. Diperlukan adapter
pengiriman dan idempotency penyedia sebelum memakai pengiriman nyata.

Harga referensi, parameter umur simpan, dan pembeli seed adalah placeholder demo.
Validasikan dengan dosen THP IPB sebelum dipakai sebagai fakta ilmiah. Estimasi
foto tidak membuktikan keamanan pangan; data sensor hilang/basi menurunkan
confidence. Belum ada integrasi harga pasar langsung.

## Pemeriksaan dan CI

```bash
bun run typecheck
bun run lint
bun run format:check
bun run test                 # unit dan HTTP tanpa database
```

Pengujian integrasi memerlukan database terpisah. Buat `segarlaut_test` pada
PostgreSQL Anda, lalu jalankan:

```bash
DATABASE_URL=postgresql://segarlaut:segarlaut@localhost:5432/segarlaut_test bun run db:deploy
TEST_DATABASE_URL=postgresql://segarlaut:segarlaut@localhost:5432/segarlaut_test bun run test:integration
```

Tes integrasi mencakup status stok sebelum persetujuan, deduplikasi serentak,
pemisahan koperasi, larangan staf, klik setuju ganda, penolakan, perubahan target,
dan rollback kegagalan. Fixture memakai ID unik dan hanya menghapus data tesnya
sendiri. `bun test` menjalankan unit dan melewati integrasi jika `TEST_DATABASE_URL`
belum diisi. Tes menonaktifkan Gemini/FCM dan tidak menggunakan kredensial produksi.

CI otomatis pada push/pull request dinonaktifkan sementara. Workflow dapat
dijalankan manual melalui **Actions → CI → Run workflow** setelah perubahan ini
tersedia di GitHub. Workflow memasang PostgreSQL 16, menerapkan migrasi, lalu
memeriksa tipe, lint, format, serta unit dan integrasi. Untuk mengaktifkan kembali
CI otomatis, tambahkan pemicu `push` dan `pull_request` di `.github/workflows/ci.yml`.

## Container aplikasi

`Dockerfile` menyediakan Bun, OpenSSL, Prisma Client, dan menjalankan migrasi saat
startup sebelum API. Gunakan PostgreSQL terpisah dan isi environment produksi.
`.dockerignore` mengecualikan `.env`, dokumen lokal, dan dependency host.
`dok.md` serta `.env` juga diabaikan Git; `.env.example` aman dipakai sebagai acuan.
