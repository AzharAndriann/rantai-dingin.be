# Flow — SegarLaut

**Alur pengguna, alur agen, dan alur persetujuan**

Dokumen ini melengkapi `PRD-SegarLaut.md`. Diagram ditulis dalam **Mermaid**, jadi otomatis tampil sebagai diagram di GitHub, Notion, dan Obsidian. Untuk Figma/FigJam, kode Mermaid bisa ditempel lewat plugin Mermaid.

---

## Daftar Isi

1. Peta Halaman (Sitemap)
2. Flow A — Batch Ikan Masuk
3. Flow B — Siklus Kerja Agen (inti)
4. Flow C — Persetujuan (Human-in-the-Loop)
5. Flow D — Peringatan Suhu sampai Penjualan (skenario demo)
6. Flow E — Chat dengan Agen
7. Flow F — Laporan Harian Terjadwal
8. Siklus Status Batch
9. Siklus Status Persetujuan

---

## 1. Peta Halaman (Sitemap)

```mermaid
flowchart TD
    Login[Login] --> Role{Peran?}
    Role -->|Pengelola| Dash[Dashboard]
    Role -->|Staf| Batch[Stok & Batch]

    Dash --> Appr[Kotak Persetujuan]
    Dash --> Batch
    Dash --> Temp[Monitoring Suhu]
    Dash --> Log[Log Aktivitas]
    Dash --> Chat[Chat Agen]
    Dash --> Rep[Laporan]

    Batch --> Form[Form Batch Masuk + Foto]
    Batch --> Detail[Detail Batch]
    Appr --> Card[Detail Kartu Usulan]
    Card --> Edit[Edit Parameter]
```

| Peran       | Halaman yang bisa diakses                         |
| ----------- | ------------------------------------------------- |
| Pengelola   | Semua halaman                                     |
| Staf gudang | Stok & Batch, Form Batch Masuk, input suhu manual |

---

## 2. Flow A — Batch Ikan Masuk

**Pelaku:** Staf gudang. **Pemicu:** nelayan menyetor ikan.

```mermaid
flowchart TD
    A[Staf buka Form Batch Masuk] --> B[Isi jenis ikan, berat, nelayan, ruang]
    B --> C[Ambil foto ikan]
    C --> D[Simpan]
    D --> E[[Agen: catat_batch]]
    E --> F[[Agen: nilai_mutu_foto]]
    F --> G{Skor mutu}
    G -->|4-5 baik| H[[Agen: hitung_umur_simpan]]
    G -->|2-3 sedang| I[[Agen: kirim_peringatan_staf<br/>+ naikkan prioritas jual]]
    G -->|1 buruk| J[Usulan: buang_stok atau jual_diskon<br/>masuk Kotak Persetujuan]
    I --> H
    H --> K[Batch tampil di daftar<br/>dengan hitung mundur umur simpan]
    J --> K
```

**Aturan:**

- Skor mutu dari foto hanya faktor pendukung. Agen tidak pernah langsung membuang stok berdasarkan foto saja.
- Kalau upload foto gagal (sinyal lemah), data batch tetap tersimpan lokal dan foto diunggah ulang saat online.

---

## 3. Flow B — Siklus Kerja Agen (inti)

Ini alur yang membedakan SegarLaut dari chatbot: agen dipicu oleh kejadian, lalu berpikir, memanggil tool, dan berhenti di gerbang persetujuan bila perlu.

```mermaid
flowchart TD
    T1([Data suhu baru]) --> Trig
    T2([Batch baru]) --> Trig
    T3([Jadwal: tiap jam / pagi / sore]) --> Trig
    T4([Perintah chat pengelola]) --> Trig

    Trig[Event Router<br/>Cloud Function] --> Ctx[Susun konteks:<br/>stok, suhu, umur simpan, riwayat keputusan]
    Ctx --> LLM[Gemini: analisis & pilih tool]
    LLM --> Call{Ada tool call?}
    Call -->|Tidak| Done[Selesai: tulis ringkasan ke log]
    Call -->|Ya| Gate{Risiko tool?}

    Gate -->|Rendah| Exec[Eksekusi tool]
    Gate -->|Sedang| Exec2[Eksekusi tool + kirim notifikasi]
    Gate -->|Tinggi| Queue[Simpan usulan ke approvals<br/>status = pending]

    Exec --> Res[Hasil tool dikembalikan ke Gemini]
    Exec2 --> Res
    Res --> Limit{Langkah < 8?}
    Limit -->|Ya| LLM
    Limit -->|Tidak| Done

    Queue --> Notify[Push notification ke pengelola]
    Notify --> Stop[Agen berhenti, menunggu keputusan]
```

**Aturan penting:**

- **Batas langkah:** maksimal 8 tool call per siklus untuk mencegah loop tanpa akhir.
- **Gerbang persetujuan ada di backend.** Meskipun model mencoba memanggil tool berisiko tinggi, backend hanya menyimpan usulan, tidak mengeksekusi.
- **Idempotensi:** satu kejadian suhu yang sama tidak memicu usulan ganda. Kalau usulan untuk batch yang sama masih `pending`, agen memperbarui usulan itu, bukan membuat baru.

---

## 4. Flow C — Persetujuan (Human-in-the-Loop)

```mermaid
flowchart TD
    N[Pengelola menerima notifikasi] --> O[Buka Kotak Persetujuan]
    O --> P[Baca kartu: Aksi, Alasan, Dampak Rp, Alternatif]
    P --> Q{Keputusan}

    Q -->|Setujui| R[status = approved]
    Q -->|Edit| S[Ubah parameter, misal harga/kg] --> S2[status = edited]
    Q -->|Tolak| U[Isi alasan penolakan] --> U2[status = rejected]

    R --> V[[Cloud Function eksekusi tool]]
    S2 --> V
    V --> W[Catat hasil ke activity_logs]
    W --> X[Kirim hasil ke agen sebagai konteks]

    U2 --> Y[Catat ke activity_logs]
    Y --> Z[Alasan dikirim ke agen<br/>agen boleh menyusun usulan alternatif]

    P -.->|Tidak dijawab 30 menit| Esc[Notifikasi ulang + tandai URGENT]
    Esc -.->|Batch hampir habis umur simpan| Exp[status = expired<br/>agen TIDAK mengeksekusi apa pun]
```

**Sequence persetujuan (detail teknis):**

```mermaid
sequenceDiagram
    autonumber
    participant AG as Agen (Gemini)
    participant TR as Tool Registry
    participant DB as Firestore
    participant FCM as Notifikasi
    participant PG as Pengelola
    participant CF as Executor (Cloud Function)

    AG->>TR: call jual_diskon(batch, harga)
    TR->>TR: cek requires_approval = true
    TR->>DB: simpan approvals/{id} status=pending
    TR-->>AG: "Menunggu persetujuan #id"
    DB->>FCM: trigger onCreate
    FCM->>PG: push "Usulan baru: Jual diskon tongkol"
    PG->>DB: update status=edited, harga=19000
    DB->>CF: trigger onUpdate
    CF->>CF: validasi peran pengelola & status
    CF->>DB: eksekusi: update batch, buat offer
    CF->>DB: tulis activity_logs
    CF->>AG: kirim hasil eksekusi sebagai konteks
```

---

## 5. Flow D — Peringatan Suhu sampai Penjualan (skenario demo)

```mermaid
sequenceDiagram
    autonumber
    participant SN as Sensor (simulasi)
    participant AG as Agen
    participant ST as Staf
    participant PG as Pengelola
    participant BY as Pembeli

    SN->>AG: Ruang 2 = 6.0°C (batas 4°C)
    AG->>AG: baca_suhu → naik sejak 4 jam lalu
    AG->>AG: hitung_umur_simpan(B-0412) → 18 jam, keyakinan sedang
    AG->>ST: kirim_peringatan_staf "Cek pintu & kompresor Ruang 2"
    AG->>AG: ubah_prioritas_jual → B-0412 naik ke #1
    AG->>AG: cek_harga_pasar(tongkol) → Rp24.000/kg
    AG->>AG: cari_pembeli(tongkol, 150kg) → 3 pembeli
    AG->>AG: susun_draf_penawaran(CV Laut Jaya, Rp18.000)
    AG->>PG: Usulan: kirim_penawaran + jual_diskon (pending)
    PG->>PG: Edit harga → Rp19.000, Setujui
    PG-->>BY: Penawaran terkirim
    BY-->>AG: Tawaran diterima
    AG->>PG: Usulan: terima_tawaran (pending)
    PG->>PG: Setujui
    AG->>AG: buat_laporan → "Rp2.850.000 diselamatkan"
```

Angka di atas adalah ilustrasi untuk demo.

---

## 6. Flow E — Chat dengan Agen

```mermaid
flowchart LR
    A[Pengelola mengetik:<br/>'Batch mana paling berisiko?'] --> B[Agen memanggil<br/>hitung_umur_simpan semua batch]
    B --> C[Agen menjawab dengan daftar 3 batch<br/>+ sisa jam + alasan]
    C --> D{Pengelola minta tindakan?<br/>'Siapkan penawaran untuk yang pertama'}
    D -->|Ya| E[Agen menyusun draf<br/>lalu membuat usulan persetujuan]
    D -->|Tidak| F[Selesai]
```

Chat memakai siklus agen yang sama (Flow B), jadi aturan persetujuan tetap berlaku. Perintah lewat chat **tetap harus** melalui gerbang persetujuan, tidak ada jalan pintas.

---

## 7. Flow F — Laporan Harian Terjadwal

```mermaid
flowchart LR
    A([Cloud Scheduler 17.00 WIB]) --> B[[buat_laporan hari ini]]
    B --> C[Rekap: stok masuk/keluar,<br/>kejadian suhu, stok terbuang,<br/>Rp diselamatkan, keputusan]
    C --> D[Simpan di halaman Laporan]
    D --> E[Notifikasi ke pengelola]
```

---

## 8. Siklus Status Batch

```mermaid
stateDiagram-v2
    [*] --> stored: catat_batch
    stored --> at_risk: umur simpan < 24 jam / suhu melewati batas
    at_risk --> stored: suhu normal kembali & umur simpan cukup
    stored --> offered: kirim_penawaran (disetujui)
    at_risk --> offered: kirim_penawaran (disetujui)
    offered --> sold: terima_tawaran (disetujui)
    offered --> at_risk: tawaran ditolak pembeli
    at_risk --> discounted: jual_diskon (disetujui)
    discounted --> sold: terjual
    at_risk --> discarded: buang_stok (disetujui)
    sold --> [*]
    discarded --> [*]
```

## 9. Siklus Status Persetujuan

```mermaid
stateDiagram-v2
    [*] --> pending: agen membuat usulan
    pending --> approved: Setujui
    pending --> edited: Edit lalu Setujui
    pending --> rejected: Tolak
    pending --> expired: tidak dijawab & batch tidak bisa diselamatkan
    approved --> executed: executor berhasil
    edited --> executed: executor berhasil
    approved --> failed: executor gagal
    edited --> failed: executor gagal
    executed --> [*]
    rejected --> [*]
    expired --> [*]
    failed --> pending: agen mengajukan ulang
```
