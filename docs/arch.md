# Arsitektur Sistem — SegarLaut

> Catatan implementasi: dokumen ini merekam rancangan awal Firebase/Cloud Functions.
> Backend yang sekarang diimplementasikan memakai Bun, Fastify, Prisma 6,
> PostgreSQL (Neon/lokal), Gemini, object storage S3-compatible, SSE, dan FCM.
> Kontrak endpoint, migrasi, dan deployment aktual mengikuti [README](../README.md)
> serta kode `src/`. Firestore/Cloud Functions di diagram di bawah adalah rancangan awal.

Dokumen ini melengkapi `PRD-SegarLaut.md` dan `FLOW-SegarLaut.md`. Diagram ditulis dalam **Mermaid** (tampil otomatis di GitHub).

---

## 1. Gambaran Umum

SegarLaut memakai arsitektur **serverless berbasis event** di Google Cloud / Firebase. Setiap perubahan data (suhu baru, batch baru, keputusan persetujuan) memicu Cloud Function. Cloud Function lalu menjalankan agen atau mengeksekusi tool.

Prinsip desain:

1. **Event-driven:** agen bekerja karena kejadian, bukan karena ditanya.
2. **Gerbang persetujuan di backend:** keamanan tidak bergantung pada prompt.
3. **Semua tercatat:** setiap aksi agen dan manusia masuk ke `activity_logs`.
4. **Satu sumber data:** Firestore jadi satu-satunya sumber kebenaran. Agen hanya boleh membaca data lewat tool.

---

## 2. Diagram Arsitektur Tingkat Tinggi

```mermaid
flowchart TB
    subgraph Client["Lapisan Klien"]
        PWA["Web App / PWA<br/>Next.js + Tailwind"]
        STAFF["HP Staf<br/>(PWA yang sama)"]
    end

    subgraph Input["Sumber Data"]
        SIM["Simulator Sensor<br/>(script Node.js)"]
        IOT["Sensor IoT ESP32<br/>(fase lanjut)"]
        SCH["Cloud Scheduler<br/>tiap jam / 07.00 / 17.00"]
    end

    subgraph Firebase["Firebase / Google Cloud"]
        AUTH["Firebase Auth<br/>peran: manager, staff"]
        FS[("Cloud Firestore")]
        ST[("Cloud Storage<br/>foto ikan")]
        FCM["Firebase Cloud Messaging"]

        subgraph Functions["Cloud Functions (Node.js / TypeScript)"]
            ER["Event Router"]
            AS["Agent Service"]
            TRG["Tool Registry<br/>+ Approval Gate"]
            EX["Approval Executor"]
            API["HTTPS API<br/>chat & aksi UI"]
        end
    end

    subgraph AI["Google AI"]
        GEM["Gemini API<br/>function calling"]
        VIS["Gemini multimodal<br/>penilaian foto"]
    end

    subgraph External["Pihak Eksternal (fase lanjut)"]
        WA["WhatsApp Business API"]
        MAIL["Email"]
    end

    PWA <--> AUTH
    PWA <-->|realtime listener| FS
    PWA --> ST
    PWA --> API
    STAFF --> FS
    STAFF --> ST

    SIM --> FS
    IOT -.-> FS
    SCH --> ER

    FS -->|onCreate / onUpdate| ER
    ER --> AS
    API --> AS
    AS <--> GEM
    AS --> TRG
    TRG --> VIS
    TRG -->|risiko rendah / sedang| FS
    TRG -->|risiko tinggi| FS
    FS -->|approvals onUpdate| EX
    EX --> FS
    EX -.-> WA
    EX -.-> MAIL
    FS -->|trigger notifikasi| FCM
    FCM --> PWA
    FCM --> STAFF
```

---

## 3. Komponen

| Komponen                          | Teknologi                                              | Tanggung jawab                                                                   |
| --------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------- |
| **Web App (PWA)**                 | Next.js 15, React, Tailwind, Firebase JS SDK           | UI pengelola & staf, realtime listener ke Firestore, offline persistence         |
| **Auth**                          | Firebase Authentication + custom claims                | Login, peran `manager` / `staff`                                                 |
| **Database**                      | Cloud Firestore                                        | Data ruang, suhu, batch, pembeli, usulan, log                                    |
| **File**                          | Cloud Storage for Firebase                             | Foto ikan                                                                        |
| **Event Router**                  | Cloud Functions (Firestore triggers + Scheduler)       | Menerima kejadian, menyaring (debounce), memanggil Agent Service                 |
| **Agent Service**                 | Cloud Function + Gemini API (atau Google ADK / Genkit) | Menyusun konteks, menjalankan loop function calling, batas 8 langkah             |
| **Tool Registry + Approval Gate** | Modul TypeScript                                       | Daftar tool, validasi parameter, cek `requires_approval`, eksekusi atau antrekan |
| **Approval Executor**             | Cloud Function (trigger `approvals` onUpdate)          | Mengeksekusi tool berisiko tinggi setelah disetujui                              |
| **HTTPS API**                     | Cloud Functions (callable)                             | Endpoint chat agen & aksi dari UI                                                |
| **Notifikasi**                    | Firebase Cloud Messaging                               | Push ke HP pengelola & staf                                                      |
| **Simulator Sensor**              | Script Node.js                                         | Mengirim data suhu tiap 30 detik, bisa memicu skenario "suhu naik" untuk demo    |

---

## 4. Agent Service — Detail

```mermaid
flowchart LR
    IN[Event masuk] --> DB1[Debounce<br/>abaikan event sama < 5 menit]
    DB1 --> CTX[Context Builder]
    CTX --> P[Prompt =<br/>system prompt + konteks + event]
    P --> G[Gemini<br/>function calling]
    G -->|functionCall| TR[Tool Registry]
    TR -->|functionResponse| G
    G -->|teks akhir| OUT[Tulis ringkasan ke activity_logs]
```

**Context Builder** menyertakan:

- Status semua ruang (suhu terkini, batas)
- Batch aktif dengan sisa umur simpan
- Usulan yang masih `pending` (supaya tidak membuat usulan ganda)
- 5 keputusan terakhir pengelola, termasuk alasan penolakan (supaya agen belajar preferensi)

**Pengaturan model:**

- Model: Gemini versi terbaru yang mendukung function calling
- `temperature`: 0.2 (konsisten, tidak kreatif)
- Mode function calling: `AUTO`
- Batas: 8 tool call per siklus, timeout 60 detik

---

## 5. Tool Registry & Approval Gate

Setiap tool didefinisikan sekali, lalu dipakai untuk dua hal: deklarasi ke Gemini dan eksekusi di backend.

```ts
// functions/src/tools/registry.ts
type Risk = 'low' | 'medium' | 'high';

interface ToolDef<P> {
  name: string;
  description: string; // dikirim ke Gemini
  parameters: JSONSchema; // dikirim ke Gemini
  risk: Risk;
  requiresApproval: boolean; // dicek di backend, BUKAN di prompt
  execute: (params: P, ctx: Ctx) => Promise<unknown>;
}

export async function handleToolCall(call: FunctionCall, ctx: Ctx) {
  const tool = registry[call.name];
  if (!tool) return { error: 'Tool tidak dikenal' };

  const params = validate(tool.parameters, call.args); // tolak param tidak valid

  if (tool.requiresApproval) {
    const id = await createApproval({
      tool_name: tool.name,
      params,
      reason: params.reason,
      impact_rp: params.impact_rp,
      alternatives: params.alternatives,
      status: 'pending',
      run_id: ctx.runId,
    });
    await log(ctx, 'agent', 'approval_requested', { id, tool: tool.name });
    return { status: 'pending_approval', approval_id: id };
  }

  const result = await tool.execute(params, ctx);
  await log(ctx, 'agent', tool.name, { params, result });
  if (tool.risk === 'medium') await notifyManager(tool.name, result);
  return result;
}
```

**Contoh deklarasi tool untuk Gemini:**

```json
{
  "name": "jual_diskon",
  "description": "Mengusulkan penjualan batch dengan harga diskon. Butuh persetujuan pengelola.",
  "parameters": {
    "type": "object",
    "properties": {
      "batch_id": { "type": "string" },
      "harga_per_kg": { "type": "number", "description": "Harga baru dalam Rupiah" },
      "reason": { "type": "string", "description": "Alasan berbasis data dari tool" },
      "impact_rp": { "type": "number", "description": "Perkiraan Rupiah diselamatkan" },
      "alternatives": { "type": "array", "items": { "type": "string" } }
    },
    "required": ["batch_id", "harga_per_kg", "reason", "impact_rp"]
  }
}
```

---

## 6. Approval Executor

```ts
// functions/src/approvals/onDecision.ts
export const onApprovalDecision = onDocumentUpdated('approvals/{id}', async (event) => {
  const before = event.data.before.data();
  const after = event.data.after.data();

  // hanya proses transisi pending -> approved/edited
  if (before.status !== 'pending') return;
  if (!['approved', 'edited'].includes(after.status)) return;

  // validasi pemutus adalah manager
  const user = await getAuth().getUser(after.decided_by);
  if (user.customClaims?.role !== 'manager') throw new Error('Tidak berwenang');

  const tool = registry[after.tool_name];
  const params = after.edited_params ?? after.params;

  try {
    const result = await tool.execute(params, ctxFrom(after));
    await event.data.after.ref.update({ status: 'executed', result });
    await log(ctxFrom(after), after.decided_by, `${tool.name}_executed`, { params, result });
    await resumeAgent(after.run_id, { approval_id: event.params.id, result });
  } catch (e) {
    await event.data.after.ref.update({ status: 'failed', error: String(e) });
  }
});
```

Pengaman tambahan:

- Transisi status hanya boleh `pending → approved/edited/rejected`, dijaga oleh Security Rules **dan** Cloud Function.
- Eksekusi memakai transaksi Firestore supaya satu usulan tidak dieksekusi dua kali.

---

## 7. Model Data (Firestore)

```mermaid
erDiagram
    ROOMS ||--o{ TEMPERATURE_LOGS : mencatat
    ROOMS ||--o{ BATCHES : menyimpan
    FISHERS ||--o{ BATCHES : menyetor
    BATCHES ||--o{ OFFERS : ditawarkan
    BUYERS ||--o{ OFFERS : menerima
    BATCHES ||--o{ APPROVALS : terkait
    APPROVALS ||--o{ ACTIVITY_LOGS : dicatat
    USERS ||--o{ APPROVALS : memutuskan

    ROOMS {
        string id
        string name
        number target_temp_min
        number target_temp_max
        number current_temp
        string status "normal|warning|critical"
    }
    TEMPERATURE_LOGS {
        string room_id
        number temp
        timestamp ts
    }
    BATCHES {
        string id
        string species
        number weight_kg
        string fisher_id
        string room_id
        timestamp received_at
        number quality_score
        string photo_url
        number shelf_life_hours
        string confidence "tinggi|sedang|rendah"
        string status "stored|at_risk|offered|discounted|sold|discarded"
        number priority
    }
    FISHERS {
        string id
        string name
        string phone
    }
    BUYERS {
        string id
        string name
        string contact
        array species_interest
        number typical_price
    }
    OFFERS {
        string batch_id
        string buyer_id
        number price_per_kg
        string status "draft|sent|accepted|declined"
    }
    APPROVALS {
        string id
        string tool_name
        map params
        map edited_params
        string reason
        number impact_rp
        array alternatives
        string status "pending|approved|edited|rejected|expired|executed|failed"
        string decided_by
        timestamp decided_at
        string rejection_reason
        string run_id
    }
    ACTIVITY_LOGS {
        string actor "agent|user_id"
        string action
        map params
        map result
        timestamp ts
    }
    USERS {
        string uid
        string name
        string role "manager|staff"
    }
```

**Index Firestore yang dibutuhkan:**

- `batches`: `status ASC, shelf_life_hours ASC` (daftar batch paling berisiko)
- `temperature_logs`: `room_id ASC, ts DESC` (grafik suhu)
- `approvals`: `status ASC, created_at DESC` (Kotak Persetujuan)

---

## 8. Keamanan

### 8.1 Firestore Security Rules (inti)

```
rules_version = '2';
service cloud.firestore {
  match /databases/{db}/documents {
    function role() { return request.auth.token.role; }
    function signedIn() { return request.auth != null; }

    match /batches/{id} {
      allow read: if signedIn();
      allow create: if role() in ['manager', 'staff'];
      allow update, delete: if false;   // hanya lewat Cloud Function
    }

    match /approvals/{id} {
      allow read: if role() == 'manager';
      allow create, delete: if false;   // hanya agen (Admin SDK)
      allow update: if role() == 'manager'
        && resource.data.status == 'pending'
        && request.resource.data.status in ['approved', 'edited', 'rejected']
        && request.resource.data.decided_by == request.auth.uid;
    }

    match /activity_logs/{id} {
      allow read: if role() == 'manager';
      allow write: if false;            // append-only lewat backend
    }
  }
}
```

### 8.2 Lapisan pengaman agen

| Ancaman                                                  | Pengaman                                                                                                 |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Model memanggil tool berisiko tinggi langsung            | `requiresApproval` dicek di Tool Registry, bukan di prompt                                               |
| Prompt injection dari teks (misal catatan batch)         | Data dari pengguna dibungkus sebagai data, bukan instruksi; tool berisiko tinggi tetap butuh persetujuan |
| Parameter tidak masuk akal (harga negatif, berat > stok) | Validasi JSON Schema + aturan bisnis sebelum eksekusi                                                    |
| Loop tak berujung                                        | Batas 8 tool call per siklus, timeout 60 detik                                                           |
| Usulan ganda                                             | Debounce event + cek usulan `pending` untuk batch yang sama                                              |
| Eksekusi ganda                                           | Transaksi Firestore pada Approval Executor                                                               |
| API key bocor                                            | Gemini API key hanya di Secret Manager, tidak pernah ada di klien                                        |

---

## 9. Struktur Repository

```
segarlaut/
├── apps/
│   └── web/                      # Next.js PWA
│       ├── app/
│       │   ├── (auth)/login/
│       │   ├── dashboard/
│       │   ├── persetujuan/
│       │   ├── batch/
│       │   ├── suhu/
│       │   ├── log/
│       │   ├── chat/
│       │   └── laporan/
│       ├── components/
│       │   ├── ApprovalCard.tsx
│       │   ├── RoomStatus.tsx
│       │   ├── ShelfLifeCountdown.tsx
│       │   └── TempChart.tsx
│       └── lib/firebase.ts
├── functions/                    # Cloud Functions (TypeScript)
│   └── src/
│       ├── agent/
│       │   ├── agentService.ts
│       │   ├── contextBuilder.ts
│       │   └── systemPrompt.ts
│       ├── tools/
│       │   ├── registry.ts
│       │   ├── batch.ts
│       │   ├── temperature.ts
│       │   ├── shelfLife.ts
│       │   ├── market.ts
│       │   └── offers.ts
│       ├── approvals/onDecision.ts
│       ├── triggers/
│       │   ├── onTemperature.ts
│       │   ├── onBatchCreated.ts
│       │   └── scheduled.ts
│       └── index.ts
├── simulator/
│   └── sensor.ts                 # kirim suhu + skenario demo "suhu naik"
├── firestore.rules
├── firestore.indexes.json
├── storage.rules
├── firebase.json
└── docs/
    ├── PRD-SegarLaut.md
    ├── FLOW-SegarLaut.md
    └── ARSITEKTUR-SegarLaut.md
```

---

## 10. Deployment & Lingkungan

```mermaid
flowchart LR
    DEV[Laptop dev<br/>Firebase Emulator Suite] -->|git push| GH[GitHub]
    GH -->|GitHub Actions| CI[Lint + test + build]
    CI -->|branch main| PROD[Firebase Project: segarlaut-prod<br/>Hosting + Functions + Firestore]
    CI -->|branch dev| STG[Firebase Project: segarlaut-dev]
```

| Lingkungan         | Kegunaan                                           |
| ------------------ | -------------------------------------------------- |
| **Emulator lokal** | Development tanpa biaya, data dummy                |
| **segarlaut-dev**  | Uji bersama tim, link untuk juri tahap preliminary |
| **segarlaut-prod** | Versi final untuk demo                             |

**Secret yang dibutuhkan:** `GEMINI_API_KEY` (Secret Manager). Tidak ada secret di repo.

---

## 11. Estimasi Biaya (skala demo)

Untuk satu koperasi dan volume demo, semua layanan masih masuk kuota gratis Firebase (Spark/Blaze free tier) dan kuota gratis Gemini API. Cloud Functions butuh paket **Blaze** (bayar sesuai pemakaian) dengan biaya mendekati nol di skala ini.

> Cek ulang harga & kuota terbaru Firebase dan Gemini sebelum mencantumkan angka di proposal.

---

## 12. Rencana Skalabilitas (untuk pitch deck)

| Tahap    | Skala               | Perubahan arsitektur                                                       |
| -------- | ------------------- | -------------------------------------------------------------------------- |
| MVP      | 1 koperasi, 3 ruang | Seperti dokumen ini                                                        |
| Pilot    | 5–10 koperasi       | Multi-tenant: semua koleksi di bawah `cooperatives/{coopId}/...`           |
| Regional | 100+ koperasi       | Data suhu dipindah ke BigQuery untuk analitik, Pub/Sub untuk ingest sensor |
