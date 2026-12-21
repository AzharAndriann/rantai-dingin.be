# Pengiriman penawaran melalui Resend

Backend mengirim penawaran melalui HTTPS API Resend. Pengiriman memerlukan
persetujuan pengelola dan tidak bergantung pada `AGENT_ENABLED`. API key tidak
pernah dikirim ke frontend atau disimpan dalam tabel pengiriman.

## Konfigurasi

Isi konfigurasi lokal atau Railway Variables:

```dotenv
RESEND_API_KEY=re_key_anda
EMAIL_FROM="SegarLaut <onboarding@resend.dev>"
EMAIL_REPLY_TO=email-aktif-pengelola@example.com
```

Ketiga nilai diperlukan untuk mengaktifkan worker email saat server dimulai.
`EMAIL_FROM` adalah identitas pengirim; `EMAIL_REPLY_TO` adalah alamat tujuan
balasan pembeli. Penerima berasal dari `Buyer.contact` dengan `channel: "email"`.
Alamat pengirim dan balasan diambil dari konfigurasi tersebut, bukan dari pembeli
atau keluaran model. Pembeli dengan channel WhatsApp ditolak untuk pengiriman ini.

Jika memakai `onboarding@resend.dev`, penerima harus merupakan email pemilik akun
Resend. Untuk penerima lain, verifikasi domain sendiri dan gunakan alamat pengirim
yang sesuai domain tersebut. Lihat [panduan Resend](https://resend.com/docs/knowledge-base/403-error-resend-dev-domain).

Terapkan migrasi sebelum menjalankan versi aplikasi ini:

```bash
bun run db:deploy
bun run db:generate
```

Gunakan konfigurasi database yang sama saat migrasi dan saat menjalankan server.
Restart/redeploy aplikasi setelah konfigurasi atau kode diperbarui. Perubahan kode
lokal belum tersedia di Railway sampai versi tersebut di-deploy.

## Persetujuan dan pengiriman

Tool `kirim_penawaran` tetap HIGH dan hanya menghasilkan usulan ketika dipanggil
agen. `POST /api/approvals/:id/approve` mengklaim usulan dan menyimpan satu
`EmailDelivery` dalam transaksi eksekusi yang sama. Persetujuan menjadi `EXECUTED`
ketika perintah pengiriman berhasil disimpan, bukan ketika email diterima pembeli.
Hasil persetujuan memuat `offer_id`, `delivery_id`, dan `delivery: "QUEUED"`.

Isi pesan, penerima, pengirim, alamat balasan, harga, dan informasi batch disalin
saat persetujuan. Worker menggunakan salinan tetap itu untuk setiap percobaan;
perubahan konfigurasi atau data pembeli tidak mengubah email yang sudah disetujui.
Satu penawaran hanya mempunyai satu pengiriman. Untuk mengganti isi/penerima,
batalkan pengiriman yang belum dimulai, lalu buat draf dan persetujuan baru.

Worker mengambil pekerjaan setiap dua detik, dengan klaim baris `SKIP LOCKED`,
token kepemilikan, lease 90 detik, dan batas waktu permintaan 15 detik. Tidak ada
panggilan jaringan di dalam transaksi persetujuan. Pengiriman yang prosesnya
terputus dapat dilanjutkan setelah lease habis dengan payload dan key yang sama.
Sebelum mengirim, worker memastikan persetujuan sudah `EXECUTED`, penawaran masih
`DRAFT`, serta batch masih `IN_STORAGE`. Data yang sudah berubah dibatalkan atau
ditandai untuk ditinjau jika penerimaan oleh penyedia belum pasti.

| Status email      | Arti                                                                   |
| ----------------- | ---------------------------------------------------------------------- |
| `QUEUED`          | Menunggu worker/percobaan berikutnya                                   |
| `SENDING`         | Permintaan sedang diproses                                             |
| `ACCEPTED`        | Resend mengembalikan ID email; belum membuktikan masuk inbox           |
| `FAILED`          | Ditolak secara pasti atau jatah percobaan habis tanpa hasil ambigu     |
| `REVIEW_REQUIRED` | Penerimaan belum pasti; periksa dashboard Resend sebelum tindakan baru |
| `CANCELLED`       | Dibatalkan sebelum dikirim, atau data stok/penawaran sudah berubah     |

`Offer.status` berubah menjadi `SENT` dan `sent_at` diisi hanya setelah ID email
berhasil disimpan. Respons tetap memisahkan status penawaran dari status email.
Penawaran lama berstatus `SENT` tanpa `email_delivery` adalah data lama/simulasi;
tidak dikirim ulang otomatis oleh migrasi atau worker ini.

## Endpoint frontend

Semua endpoint berikut memerlukan pengelola dan dibatasi ke koperasi pengguna.
Field JSON memakai snake_case.

| Metode | Endpoint                           | Fungsi                                                                      |
| ------ | ---------------------------------- | --------------------------------------------------------------------------- |
| GET    | `/api/email-deliveries`            | Daftar berpaginasi; filter `status`, `offer_id`, `search`, `take`, `skip`   |
| GET    | `/api/email-deliveries/:id`        | Status, alamat pengiriman, ID penyedia, dan kesalahan yang sudah disanitasi |
| POST   | `/api/email-deliveries/:id/retry`  | Ulangi kegagalan pasti menggunakan payload/key yang sama                    |
| POST   | `/api/email-deliveries/:id/cancel` | Batalkan `QUEUED` yang penerimaannya tidak ambigu                           |

Daftar berformat `{ "data": [], "meta": { "total": 0, "take": 50, "skip": 0,
"has_more": false } }`. Detail usulan menyertakan status email pada
`offer.email_delivery`. SSE `offer.email_updated` membawa `offer_id`, `delivery_id`,
dan `status`; frontend mengambil detail terbaru melalui API.

Retry otomatis terbatas lima klaim pengiriman, dengan jeda meningkat untuk timeout,
koneksi terputus, 408/429/5xx, dan konflik permintaan idempotent yang masih diproses.
Autentikasi, domain, dan penolakan parameter tidak diulang otomatis. Retry manual
hanya untuk `FAILED` tanpa ketidakpastian, selama batas percobaan dan waktu belum
habis, dengan persetujuan serta stok yang masih berlaku. `REVIEW_REQUIRED` tidak
dapat dipaksa kirim ulang melalui endpoint retry.

Resend menyimpan [idempotency key selama 24 jam](https://resend.com/docs/dashboard/emails/idempotency-keys).
Backend memakai `offer-email/<delivery_id>` dan menghentikan percobaan setelah
23 jam sejak percobaan pertama, termasuk setelah restart. Sistem tidak menjanjikan
exactly-once tanpa batas waktu. Bila hasil belum pasti, periksa log Resend dan data
lokal sebelum membuat penawaran baru. Payload pengiriman tidak berubah pada retry.

Belum ada webhook untuk status inbox, bounce, atau balasan pembeli. `ACCEPTED`
tidak boleh ditampilkan sebagai `DELIVERED`. Balasan masuk ke `EMAIL_REPLY_TO` dan
tidak otomatis menjual stok atau menerima tawaran. Proses transaksi tetap memakai
persetujuan terpisah. Penerapan migrasi, pengiriman sungguhan, dan pemulihan setelah
restart perlu diverifikasi pada tahap pengujian integrasi.
