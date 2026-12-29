# Panduan ringkas pengujian SegarLaut

Panduan manual untuk backend, aplikasi Android, dan web. Centang setelah **hasil
yang diharapkan benar-benar tercapai**; daftar ini bukan laporan tes yang sudah lolos.
Gunakan data berawalan `QA-` agar mudah dibedakan dari data operasional.

## 1. Persiapan

- [ ] Backend aktif: `/health` merespons `200`, lalu login dan buka dashboard untuk
      memastikan koneksi database juga berjalan. `/health` saja tidak menguji database.
- [ ] Migrasi database deployment sudah diterapkan. Untuk database baru yang perlu
      data demo, jalankan di folder BE dengan URL database tujuan yang benar:

  ```bash
  bun run db:deploy
  bun run db:generate
  bun run db:seed
  ```

- [ ] Siapkan manager `manager@segarlaut.local` dan staf `staff@segarlaut.local`
      jika memakai seed. Password mengikuti `SEED_PASSWORD` saat akun pertama dibuat.
- [ ] Buka web di komputer dan APK terbaru di HP. Untuk web lokal, jalankan
      `bun run web` di folder `rantai-dingin.mobile`.
- [ ] Storage foto, Gemini, Resend, serta Firebase siap sesuai fitur yang diuji.
      Jika layanan belum siap, tandai **TERHALANG**, jangan dianggap lulus.

## 2. Checklist fitur — kerjakan berurutan

### Akun dan data awal

- [ ] **Login/profil:** login manager, tutup lalu buka aplikasi; sesi dan profil benar.
      Password salah ditolak. Logout lalu tombol kembali tidak membuka halaman privat.
- [ ] **Pengguna:** manager membuat akun QA, mengubah nama/peran, lalu menonaktifkannya.
      Perubahan akses mencabut sesi terkait; akun nonaktif tidak bisa login.
      Gunakan akun QA tambahan, bukan manager aktif terakhir.
- [ ] **Ruang/spesies:** manager tambah dan edit data QA; pilihan baru muncul pada
      formulir batch. Hapus data yang belum dipakai berhasil; yang sudah terkait
      data lain ditolak dengan alasan.
- [ ] **Buyer:** manager tambah, cari, edit, dan hapus buyer QA. Untuk email, gunakan
      channel `email`, alamat penerima yang bisa diperiksa, serta spesies dari pilihan
      aplikasi. Email tidak valid dan harga negatif ditolak.

### Stok dan suhu

- [ ] **Tambah batch/foto:** buat batch QA, pilih ruang/spesies, isi berat `10 kg`,
      pilih foto JPG/PNG, lalu simpan. Batch muncul sekali; detail, berat, dan foto benar.
      Coba juga batch tanpa foto; field wajib kosong/berat nol harus ditolak.
- [ ] **Koreksi batch:** ubah nama nelayan/berat tanpa mengganti foto; foto lama tetap.
      Ganti foto lalu buka ulang detail; foto baru tampil. Batch terkunci menolak koreksi.
- [ ] **Mutu/umur simpan AI:** pada detail batch berfoto, tekan Nilai ulang mutu foto
      dan konfirmasi penggunaan kuota AI. Skor, alasan, umur simpan, dan confidence
      diperbarui atau tampil error yang jelas. Tanpa foto, penilaian tidak dapat dijalankan;
      estimasi belum tersedia tidak boleh ditampilkan sebagai angka pasti.
- [ ] **Daftar batch:** cari kode QA; ubah status, ruang, spesies, dan pengurutan.
      Halaman kembali ke awal saat filter berubah; halaman berikutnya tidak menggandakan
      baris. Pencarian tanpa hasil menampilkan kondisi kosong.
- [ ] **Dashboard manager:** periksa stok, jumlah batch, ruang, usulan, dan prioritas.
      Bandingkan dengan daftar/detail. Tombol Perbarui dan akses cepat membuka fitur benar.
- [ ] **Tampilan staf:** login staf; suhu ruang dan stok berasal dari data yang sama.
      Setelah manager menambah batch atau mencatat suhu, data staf ikut diperbarui.
- [ ] **Suhu manual:** pada ruang QA dengan ideal `0°C` dan maksimum `4°C`, catat
      berturut-turut `1°C`, `3°C`, `5°C`: status menjadi GREEN, YELLOW, RED.
      Bacaan/waktu/catatan tersimpan; input di luar `-60` sampai `80°C` ditolak.
- [ ] **Sensor/API:** di Swagger `/docs`, kirim `POST /api/ingest/temperature`
      menggunakan `x-device-key`, ID ruang QA, dan `temp_c`. Bacaan/status bertambah;
      kunci salah ditolak. Uji perubahan ke RED jika ingin memeriksa kejadian suhu laporan.
- [ ] **Riwayat suhu:** sebagai manager, pilih 6 jam, 24 jam, dan 7 hari. Bacaan
      sesuai rentang; waktu WIB; batas aman benar. Jika lebih dari 250 bacaan,
      pindah halaman lalu Perbarui: rentang tetap saat pagination dan diperbarui
      saat refresh. Rentang tanpa bacaan menampilkan keadaan kosong.

### AI, keputusan, dan email

- [ ] **Chat:** manager bertanya “Ringkas stok dan suhu ruang QA”. Status proses
      tampil sampai jawaban selesai, riwayat tetap ada setelah keluar/masuk halaman.
      Coba pesan panjang, batalkan pekerjaan yang masih antre jika tersedia,
      dan hapus riwayat setelah pekerjaan selesai. Jangan kirim ulang otomatis
      ketika hasil pengiriman pesan belum pasti; gunakan pemeriksaan/percobaan ulang di UI.
- [ ] **Penawaran:** buat draf untuk batch QA aktif dan buyer email. Detail sesuai
      input; draf belum mengirim email. Ajukan pengiriman: satu usulan PENDING muncul.
- [ ] **Persetujuan:** buat dua usulan QA. Tolak yang pertama dengan alasan;
      efek bisnis tidak dijalankan. Setujui yang kedua; tunggu hasil eksekusi dan
      cek detail/audit. Ketukan ganda tidak menjalankan tindakan dua kali.
- [ ] **Email sungguhan:** setelah usulan kirim disetujui, cek antrean pengiriman
      dan kotak masuk/spam penerima. `EXECUTED` berarti pekerjaan tersimpan;
      `ACCEPTED` berarti penyedia menerima, belum membuktikan email masuk inbox.
      Retry hanya jika UI mengizinkan; jangan ulangi status yang belum pasti.
- [ ] **Stok keluar:** gunakan batch QA terpisah untuk usulan `jual_diskon` atau
      `buang_stok` melalui chat. Setelah manager menyetujui, status menjadi SOLD
      atau DISCARDED, stok aktif berkurang, dan perubahan tercatat. Jangan pakai batch operasional.
      Uji juga `terima_tawaran` pada penawaran QA: setelah disetujui, penawaran
      ACCEPTED dan batch SOLD; sebelum persetujuan, stok belum keluar.

### Laporan dan pemantauan

- [ ] **Laporan:** manager membuka Laporan dari dashboard/profil; uji harian,
      periode, dan periode tanpa aktivitas. Cocokkan stok masuk, kg terjual,
      pendapatan, stok dibuang, serta kejadian suhu dengan perubahan QA terhadap
      angka sebelum tes. Tanggal mengikuti Asia/Jakarta; rentang terbalik ditolak.
- [ ] **Aktivitas:** cari/filter riwayat, pindah halaman, dan buka detail tindakan QA.
      Pelaku, waktu, alasan, serta hasil sesuai tindakan yang dilakukan.
- [ ] **Harga pasar:** buka daftar, cari/filter yang tersedia, dan periksa acuan
      spesies serta tanggal sumber. Kondisi AVAILABLE/STALE/UNAVAILABLE jelas;
      data kosong/gagal sinkronisasi tidak ditampilkan seolah-olah harga terbaru.
- [ ] **Notifikasi aplikasi:** buka lonceng, periksa pesan, tandai dibaca, lalu
      masuk ulang; status baca dan jumlah belum dibaca tetap sesuai.
- [ ] **Push Android:** pada APK terbaru di HP dengan izin notifikasi aktif, tekan
      Tes push dan pastikan penjadwalan berhasil; tunggu sekitar 30 detik.
      Ulangi saat aplikasi terbuka dan saat diminimalkan. Notifikasi benar-benar
      muncul; ketuk notifikasi tes menuju Profil. Peringatan suhu menuju riwayat
      ruang untuk manager atau tampilan staf untuk staf. Logout saat online lalu pastikan
      perangkat tidak menerima pesan baru khusus akun sebelumnya.

## 3. Pemeriksaan lintas fitur

- [ ] **Hak akses:** staf boleh mengelola batch, mencatat suhu, dan membaca usulan.
      Staf tidak bisa membuka dashboard manager, buyer, chat, laporan, administrasi,
      riwayat suhu manager, atau memutuskan usulan; uji juga URL langsung di web.
- [ ] **Sesi dicabut:** login akun QA di HP dan web; manager mengganti password
      atau menonaktifkan akun itu. Permintaan berikutnya meminta login kembali,
      bukan menampilkan data privat akun sebelumnya.
- [ ] **Koneksi:** matikan internet saat membuka daftar/menyimpan data. Loading
      selesai dengan pesan error dan cara mencoba lagi. Setelah online, data dapat
      dimuat; penyimpanan yang hasilnya belum pasti tidak dikirim ulang otomatis.
- [ ] **Tampilan:** uji HP kecil, keyboard terbuka, teks panjang, serta browser
      komputer dengan jendela diperkecil. Konten/tombol dapat dijangkau; kembali,
      refresh browser, dan navigasi antarfitur tidak membawa ke halaman yang salah.
- [ ] **Ubah password, terakhir:** pada akun QA, password lama salah ditolak;
      password baru minimal 12 karakter berhasil. Login ulang memakai password baru.

## 4. Jika ada kegagalan

Catat: **fitur, akun/peran, perangkat/versi APK, langkah, hasil yang diharapkan,
hasil aktual, waktu WIB, ID batch/usulan/job**, lalu sertakan screenshot atau log terkait.
Jangan mencantumkan password, JWT, kunci perangkat, atau token FCM.

**Push masih dalam diagnosis:** commit mobile `8a88ed5` menambahkan stack trace,
bukan memperbaiki bug native. Build dan pasang APK yang memuat commit itu terlebih dulu.
Di folder mobile:

```bash
eas build --platform android --profile preview --clear-cache
```

Buka APK tersebut, lalu mulai rekaman sebelum menekan Tes push:

```bash
adb devices
adb logcat -v threadtime --pid="$(adb shell pidof -s id.segarlaut.app)" > /tmp/segarlaut-log.txt
```

Setelah error muncul, tekan **Control+C**. Cari `SegarLautPush` dan `Caused by`.
Jika dashboard/registrasi gagal dan backend merespons `502`, ambil juga **Railway →
Deployments → Deploy Logs** pada waktu yang sama. Pesan FCM `sent` saja belum berarti
notifikasi sudah tampil di HP.

Rekap akhir: `LULUS __ | GAGAL __ | TERHALANG __ | BELUM DIUJI __`.
