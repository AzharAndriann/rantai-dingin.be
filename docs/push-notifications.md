# Notifikasi suhu melalui Firebase Cloud Messaging

Upload suhu dilakukan melalui API ingest, lalu backend memperbarui status ruang.
Firebase Cloud Messaging (FCM) mengirim peringatan ke perangkat pengguna yang sudah
terdaftar. Firebase tidak digunakan sebagai database suhu dan tidak menggantikan
endpoint ingest.

## Konfigurasi backend

1. Gunakan project Firebase untuk aplikasi ini dan pastikan Cloud Messaging API
   HTTP v1 aktif.
2. Buat service account key melalui Firebase Console: Project Settings → Service
   accounts → Generate new private key.
3. Simpan seluruh isi JSON di Railway Variables sebagai
   `FIREBASE_SERVICE_ACCOUNT_JSON`, lalu terapkan perubahan/deploy ulang. Nilainya
   adalah isi JSON lengkap, bukan path file. Simpan `private_key` sesuai format
   JSON aslinya, termasuk escape `\n`.
4. Kredensial admin hanya berada pada backend. Frontend memakai konfigurasi
   aplikasi Firebase dan project yang sama, tanpa service account key.

Panduan resmi: [Firebase Admin SDK](https://firebase.google.com/docs/admin/setup)
dan [pengiriman melalui Admin SDK](https://firebase.google.com/docs/cloud-messaging/send/admin-sdk).

Fitur ini memakai tabel notifikasi/perangkat yang sudah tersedia; tidak ada
migrasi baru pada perubahan pemicu peringatan suhu. Integrasi yang sudah ditulis
belum membuktikan kredensial, token, atau pengiriman nyata sudah bekerja.

## Langkah frontend web

1. Daftarkan aplikasi Web pada project Firebase yang sama. Ambil konfigurasi
   aplikasi dari Project Settings → General → Your apps.
2. Pada Cloud Messaging → Web configuration → Web Push certificates, buat key
   pair bila belum tersedia. Frontend membutuhkan public VAPID key.
3. Pasang Firebase Messaging, siapkan service worker, lalu minta izin notifikasi
   melalui interaksi pengguna. Gunakan HTTPS pada deployment.
4. Setelah izin diberikan, ambil FCM registration token perangkat/browser.
   Token ini berbeda dari public VAPID key, Firebase API key, dan JWT login.
5. Setelah login ke API SegarLaut, daftarkan token melalui endpoint berikut.

```http
POST /api/notifications/devices
Authorization: Bearer <JWT_LOGIN>
Content-Type: application/json
```

```json
{
  "token": "FCM_REGISTRATION_TOKEN",
  "platform": "web"
}
```

Simpan `id` perangkat dari respons. Pendaftaran token yang sama memperbarui
kepemilikan ke pengguna yang sedang login. Saat token berubah, daftarkan token baru
dan hapus pendaftaran lama melalui `DELETE /api/notifications/devices/:id`.
Saat logout, hapus pendaftaran perangkat tersebut sebelum membuang JWT supaya
browser tidak terus menerima notifikasi untuk pengguna sebelumnya.

Tangani pesan saat foreground dan background sesuai SDK frontend. Pesan notification
dapat ditampilkan otomatis oleh FCM pada background; hindari menampilkan salinan
tambahan dari service worker untuk pesan yang sama. SDK Android/iOS menggunakan
registration token masing-masing dengan `platform: "android"` atau `"ios"`.

Panduan resmi: [setup FCM Web](https://firebase.google.com/docs/cloud-messaging/web/get-started)
dan [penerimaan pesan Web](https://firebase.google.com/docs/cloud-messaging/web/receive-messages).

## Upload suhu dan pemicu peringatan

Perangkat/simulator tetap memakai endpoint berikut:

```http
POST /api/ingest/temperature
x-device-key: <DEVICE_API_KEY>
Content-Type: application/json
```

```json
{
  "room_id": "demo-room",
  "temp_c": 6,
  "source": "device"
}
```

`recorded_at` ISO opsional; waktu sensor harus dalam 15 menit terakhir dan paling
jauh satu menit di masa depan. Nilai suhu di atas hanya contoh data simulator.
Status mengikuti `ideal_temp_c` serta `max_temp_c` yang dikonfigurasi pada ruang.

- Transisi ke `YELLOW` atau `RED` membuat satu notifikasi dan penerimanya dalam
  transaksi database yang sama dengan perubahan status ruang.
- Bacaan tambahan dengan status tetap tidak membuat peringatan suhu berulang.
- Transisi `RED` ke `YELLOW` tetap membuat peringatan karena status belum normal.
- Transisi kembali ke `GREEN` memperbarui data/SSE tanpa push peringatan baru.
- Bacaan lama yang tidak mengubah status suhu terbaru tidak memicu peringatan.
- Peringatan dikirim ke perangkat pengguna aktif yang tercatat sebagai penerima
  dalam koperasi tersebut, bukan ke topic publik atau perangkat koperasi lain.

Peringatan langsung berjalan walaupun `AGENT_ENABLED=false`. Jika AI aktif, agen
tetap dapat menganalisis perubahan dan membuat usulan tindakan. Prompt perubahan
suhu menyatakan bahwa peringatan sudah ditangani backend; model tetap dapat
mengirim notifikasi lain melalui tool peringatan sesuai konteksnya.

Contoh respons ingest:

```json
{
  "id": "id-pembacaan-baru",
  "status": "RED",
  "status_changed": true,
  "notification_id": "id-notifikasi"
}
```

`notification_id` bernilai `null` jika tidak ada peringatan baru. HTTP 201 berarti
data suhu tersimpan; respons ini tidak menjamin pesan ditampilkan di perangkat.
SSE `temperature` tetap diterbitkan untuk pembacaan yang diterima, sedangkan
SSE `notification` membawa ID, judul, isi, dan waktu notifikasi baru.

Payload FCM membawa judul/isi peringatan beserta data string berikut untuk navigasi:

```json
{
  "notification_id": "id-notifikasi",
  "type": "temperature_alert",
  "room_id": "id-ruang",
  "reading_id": "id-pembacaan-terbaru",
  "status": "RED",
  "temp_c": "6",
  "recorded_at": "2026-12-21T00:00:00.000Z"
}
```

`reading_id` menunjuk pembacaan suhu terbaru yang menentukan status ruang; bisa
berbeda dari ID pembacaan yang baru diunggah ketika data sensor datang terlambat.
Riwayat permanen menyimpan judul/isi, penerima, dan status pengiriman. Metadata
FCM tambahan tersebut belum disimpan sebagai kolom data notifikasi.

## Membaca hasil dan diagnosis

Gunakan JWT pengguna yang menjadi penerima:

| Endpoint                              | Fungsi                                          |
| ------------------------------------- | ----------------------------------------------- |
| `GET /api/notifications/devices`      | Perangkat yang didaftarkan pengguna sendiri     |
| `GET /api/notifications`              | Riwayat berpaginasi, termasuk `delivery_status` |
| `GET /api/notifications/unread-count` | Jumlah notifikasi belum dibaca                  |
| `PATCH /api/notifications/:id/read`   | Tandai notifikasi sendiri sudah dibaca          |
| `POST /api/notifications/read-all`    | Tandai semua notifikasi sendiri sudah dibaca    |

| `delivery_status` | Arti                                                                  |
| ----------------- | --------------------------------------------------------------------- |
| `recorded`        | Riwayat tersimpan, belum ada hasil pengiriman final                   |
| `not_configured`  | Kredensial Firebase belum diisi; riwayat dan SSE tetap tersedia       |
| `no_devices`      | Tidak ada token perangkat aktif milik penerima                        |
| `sent`            | Semua pesan diterima oleh FCM; bukan bukti notifikasi tampil di layar |
| `partial`         | Sebagian token gagal                                                  |
| `failed`          | Semua token gagal atau layanan/konfigurasi pengiriman bermasalah      |

Token yang dinyatakan tidak terdaftar atau tidak valid oleh FCM dihapus. Kegagalan
push tidak membatalkan data suhu, log, atau riwayat notifikasi. Status pengiriman
adalah status agregat notifikasi, bukan laporan per perangkat.

Pengiriman FCM dilakukan setelah commit transaksi dan bersifat best effort;
belum ada worker retry push yang durabel atau pengiriman ulang otomatis ketika
token baru didaftarkan. Jika proses terputus setelah commit, riwayat tetap tersedia
melalui API walaupun push belum terkirim. Frontend perlu mengambil riwayat terbaru
saat tersambung kembali.

Pemeriksaan konfigurasi nyata, izin browser, token, pengiriman background, serta
pemulihan setelah restart perlu dilakukan pada tahap pengujian integrasi. Jangan
menyamakan pengisian variabel atau keberhasilan registrasi token dengan bukti
notifikasi sudah tampil di perangkat.
