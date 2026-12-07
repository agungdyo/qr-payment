# QR Payment — Analisa Anti-Overlap Booking, Client Session ID, & Visual Mapping (Agent 03)

> Ringkasan hasil analisa kondisi saat ini, kebutuhan fungsional (*functional requirements*), dan daftar task implementasi untuk mencegah *double booking* serta menyiapkan visual *seat/hour map* ala bioskop.

---

## 1. Kondisi Saat Ini & Celah yang Ditemukan

Berdasarkan penelusuran kode (`src/api/public.rs`, `src/models.rs`, `migrations/20240101000001_init.sql`, `frontend/src/pages/PaymentFlowPage.tsx`):

1. **Belum ada validasi bentrok jam sewa (overlap)**:
   - `initiate_payment` di `src/api/public.rs` hanya mengecek `hours > 0` dan `workspace.is_active`, lalu langsung `INSERT INTO bookings`.
   - Tabel `bookings` di `migrations/20240101000001_init.sql` belum memiliki constraint anti-overlap pada `(workspace_code, tstzrange(start_at, end_at, '[)'))`.
   - Akibatnya, dua pelanggan berbeda dapat memesan dan membayar `workspace_code` yang sama di rentang jam yang bertabrakan.
2. **Resume invoice mengabaikan identitas pelanggan**:
   - Query resume di `src/api/public.rs` (`open_payment` & `initiate_payment`) dan `frontend/src/lib/api/mock.ts` hanya mencocokkan `workspace_code`, `billing_mode`, `hours`, dan `bank_code`.
   - Jika Pelanggan A punya invoice `status = 'issued'` (`pending`), Pelanggan B yang memilih kombinasi sama justru me-resume invoice milik Pelanggan A.
3. **Pilihan tanggal (`bookingDate`) belum terhubung ke backend**:
   - UI `PaymentFlowPage.tsx` sudah memiliki opsi *"Pesan Hari Ini / Pesan Hari Lain"* (`DatePicker`), namun `bookingDate` hanya hidup di state frontend dan tidak pernah dikirim dalam `InitiatePaymentRequest`.
   - Backend selalu menetapkan `start_at = Utc::now()`.

---

## 2. Kebutuhan Fungsional (Functional Requirements)

| ID | Kebutuhan Fungsional | Kriteria Diterima (*Acceptance Criteria*) |
| :--- | :--- | :--- |
| **FR-01** | **Identitas Sesi Browser (`clientSessionId`)** | Setiap browser pelanggan memiliki 1 UUID persisten di `localStorage` yang dikirim pada request `POST /api/v1/payments/initiate` (dan `open-payment` jika dipakai). |
| **FR-02** | **Resume Terisolasi per Pelanggan** | Invoice `issued` yang belum kedaluwarsa hanya boleh di-resume oleh `clientSessionId` yang sama. Pelanggan lain yang memesan slot bertabrakan tidak boleh mengambil alih invoice tersebut. |
| **FR-03** | **Jadwal Mulai (`startAt`) Eksplisit** | Pelanggan dapat mengirim waktu mulai (`startAt`, default waktu saat ini untuk walk-in *"Pesan Hari Ini"*). Backend menghitung `end_at` dari `start_at` + durasi/periode dan memvalidasi `start_at` tidak berada di masa lalu (dengan toleransi wajar, mis. 5 menit). |
| **FR-04** | **Pencegahan Double-Booking Atomik** | Sistem menolak pesanan baru (`409 Conflict`) apabila untuk `workspace_code` yang sama sudah ada `bookings` berstatus `confirmed` atau `pending` yang rentang `[start_at, end_at)`-nya beririsan, termasuk saat dua pelanggan menekan tombol bayar bersamaan (*race condition*). |
| **FR-05** | **API Ketersediaan Slot Publik** | Tersedia endpoint publik (mis. `GET /api/v1/availability?date=YYYY-MM-DD`) yang mengembalikan daftar slot terisi/tertahan (`workspaceCode`, `startAt`, `endAt`, `status`) tanpa membocorkan data pribadi pelanggan. |
| **FR-06** | **Visual Mapping Meja & Jam Ala Bioskop** | **1) Mapping Meja (`HomePage`):** Grid meja/ruangan per `location` menampilkan status warna (*Tersedia* / *Menunggu Bayar* / *Terisi*) pada tanggal & jam terpilih.<br>**2) Mapping Jam (`PaymentFlowPage`):** Grid slot jam operasional menampilkan jam kosong vs terisi sehingga pelanggan memilih jam mulai kosong dan sistem memblokir durasi yang menabrak slot terisi berikutnya. |

---

## 3. Urutan Task Implementasi

### Fase 1 — Fondasi Anti-Overlap & `clientSessionId` (Wajib Duluan)

- [ ] **TASK-01 · Migrasi Database (`client_session_id` + `EXCLUDE USING gist`)**
  - Tambah kolom `client_session_id TEXT` pada `payments` (dan/atau `bookings`).
  - Aktifkan `CREATE EXTENSION IF NOT EXISTS btree_gist;`.
  - Tambah constraint `EXCLUDE USING gist (workspace_code WITH =, tstzrange(start_at, end_at, '[)') WITH &&) WHERE (status IN ('pending', 'confirmed'))` pada `bookings`.
- [ ] **TASK-02 · Backend DTO, Validasi Overlap, & Isolasi Resume (`src/models.rs`, `src/api/public.rs`, `src/error.rs`)**
  - Tambah `client_session_id` dan `start_at: Option<DateTime<Utc>>` pada `InitiatePaymentRequest`.
  - Filter query resume (`initiate_payment` & `open_payment`) dengan `client_session_id`.
  - Gunakan `start_at` (fallback `Utc::now()`) saat menghitung `end_at` dan `INSERT INTO bookings`.
  - Petakan error constraint exclusion PostgreSQL (`SQLSTATE 23P01`) menjadi `409 Conflict` dengan pesan jelas (`"Meja/ruangan pada jam tersebut baru saja dipesan pelanggan lain"`), sehingga transaksi di-rollback sebelum memanggil `MAJA register`.
  - Tambah unit/integration test untuk bentrok `[start_at, end_at)` dan isolasi `client_session_id`.
- [ ] **TASK-03 · Frontend `clientSessionId` & Pengiriman `startAt` (`frontend/src/lib/`, `PaymentFlowPage.tsx`)**
  - Buat helper kecil (mis. `getClientSessionId()` di `localStorage` dengan fallback jika `crypto.randomUUID` tidak tersedia di HTTP non-localhost).
  - Kirim `clientSessionId` dan `startAt` pada `api.initiatePayment` dan sinkronkan logika overlap + resume di `mock.ts`.

### Fase 2 — Endpoint Availability & Visual Seat/Hour Map

- [ ] **TASK-04 · Endpoint Publik Availability (`src/api/public.rs`, `client.ts`, `mock.ts`)**
  - Tambah `GET /api/v1/availability?date=YYYY-MM-DD` (opsional filter `workspaceCode`) yang membaca `bookings` berstatus `pending`/`confirmed` yang beririsan dengan rentang tanggal tersebut (zona waktu venue WIB `UTC+7`).
  - Tambahkan metode setara di `PaymentApi` (`client.ts` + `mock.ts`).
- [ ] **TASK-05 · Visual Slot Jam Operasional di `PaymentFlowPage.tsx`**
  - Ganti/lengkapi pemilih durasi dengan grid jam operasional (mis. `08:00`–`22:00` WIB) bergaya pemilihan kursi bioskop:
    - Slot `confirmed` / `pending` ditandai terisi & nonaktif.
    - Pelanggan memilih jam mulai yang kosong, dan pilihan durasi otomatis dibatasi agar tidak menabrak slot terisi berikutnya.
- [ ] **TASK-06 · Visual Mapping Meja di `HomePage.tsx`**
  - Tampilkan kartu/grid meja dikelompokkan per `location` dengan indikator status (*Tersedia* / *Menunggu Bayar* / *Terisi*) berdasarkan filter tanggal & jam dari endpoint availability.

---

## 4. Keputusan & Risiko yang Perlu Dikonfirmasi Sebelum Eksekusi

1. **Jam operasional venue**: rentang jam buka–tutup (mis. `08:00–22:00 WIB` atau 24 jam) dan aturan booking lintas tengah malam untuk paket `24 jam` / `Bulanan` / `Tahunan`.
2. **Dukungan `btree_gist` di PostgreSQL production**: pastikan role/user DB pada PostgreSQL eksternal diizinkan menjalankan `CREATE EXTENSION IF NOT EXISTS btree_gist` (atau jalankan sekali oleh DBA/superuser).
3. **Alur *"Pesan Makan"* (`userChoice === 'makan'`)**: pastikan apakah order makanan memang terikat ke slot meja atau perlu dipisah agar tidak ikut memblokir jam meja.
4. **Batas `clientSessionId` berbasis `localStorage`**: pelanggan yang berganti browser/Incognito dianggap sesi baru, sehingga tetap ditolak oleh slot `pending`-nya sendiri sampai invoice lama dibatalkan atau kedaluwarsa.
