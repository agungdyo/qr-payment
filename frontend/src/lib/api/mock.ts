import { bankName } from '@/lib/banks'
import { quote } from '@/lib/pricing'
import { cloneDbValue, loadDb, mutate } from './store'
import {
  ApiError,
  type AdminApi,
  type AdminBooking,
  type AdminStats,
  type BillingMode,
  type DemoApi,
  type Locker,
  type Payment,
  type PaymentApi,
  type PaymentMethodItem,
  type PublicSettings,
  type VenueSettings,
  type Workspace,
  type WorkspaceInput,
} from './types'

/**
 * In-browser mock of the MAJA-backed backend. Simulates:
 *   - public: workspace lookup, register (VA), payment notification (DemoApi),
 *     inquiry, cancel, public settings
 *   - admin: workspace/locker/settings CRUD + stats (shared store)
 */

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const randomDigits = (length: number): string => {
  let out = ''
  for (let i = 0; i < length; i += 1) {
    out += Math.floor(Math.random() * 10).toString()
  }
  return out
}

const randomBookingCode = () => `BK-${randomDigits(4)}-${randomDigits(4)}`

const VA_PREFIXES: Record<string, string> = {
  bni: '8808',
  bca: '3901',
  mandiri: '89508',
  bri: '8808',
  bsi: '4518',
  permata: '8078',
}

const mockPaymentMethods: PaymentMethodItem[] = [
  { code: 'bni', name: 'BNI', category: 'va', isActive: true, sortOrder: 1 },
  { code: 'mandiri', name: 'Mandiri', category: 'va', isActive: true, sortOrder: 2 },
  { code: 'bri', name: 'BRI', category: 'va', isActive: true, sortOrder: 3 },
  { code: 'bsi', name: 'BSI', category: 'va', isActive: true, sortOrder: 4 },
  { code: 'permata', name: 'Permata', category: 'va', isActive: true, sortOrder: 5 },
  { code: 'bca', name: 'BCA', category: 'va', isActive: false, sortOrder: 6 },
  // Demo seed: active so the QRIS screen is reachable without the admin console.
  { code: 'bni-qris', name: 'QRIS', category: 'qris', isActive: true, sortOrder: 7 },
]

const createVa = (bankCode: string): string => {
  const prefix = VA_PREFIXES[bankCode] ?? '8808'
  return prefix + randomDigits(12 - Math.min(prefix.length, 12))
}

const isExpired = (payment: Payment, nowMs = Date.now()): boolean =>
  Date.parse(payment.inactiveDate) <= nowMs

/** Drop-in for MAJA's OAuth password grant — no-op in mock mode. */
const authorize = async () => {
  await delay(60)
}

function findActiveWorkspace(code: string): Workspace | null {
  const workspace = loadDb().workspaces.find((w) => w.code === code)
  if (!workspace) return null
  return workspace.isActive ? cloneDbValue(workspace) : null
}

const publicApi: PaymentApi = {
  async listWorkspaces() {
    await authorize()
    await delay(150)
    return cloneDbValue(loadDb().workspaces.filter((w) => w.isActive))
  },

  async getWorkspace(code) {
    await authorize()
    await delay(180)
    const workspace = findActiveWorkspace(code)
    if (!workspace) {
      throw new ApiError('Meja/ruangan tidak ditemukan atau sedang nonaktif', {
        status: 404,
      })
    }
    return workspace
  },

  async findOpenPayment(
    workspaceCode: string,
    billingMode?: BillingMode,
    hours?: number,
    bankCode?: string,
    category?: 'va' | 'qris',
    clientSessionId?: string,
  ) {
    await authorize()
    await delay(120)
    const db = loadDb()
    const open = db.payments.find(
      (p) =>
        p.workspaceCode === workspaceCode &&
        p.status === 'issued' &&
        !isExpired(p) &&
        (!billingMode || p.billingMode === billingMode) &&
        (billingMode !== 'duration' || p.hours === hours) &&
        (!bankCode || p.bankCode === bankCode) &&
        (!category || Boolean(p.qrContent) === (category === 'qris')) &&
        (!clientSessionId || p.clientSessionId === clientSessionId),
    )
    return open ? cloneDbValue(open) : null
  },

  async initiatePayment(req) {
    await authorize()
    await delay(700)

    const workspace = findActiveWorkspace(req.workspaceCode)
    if (!workspace) {
      throw new ApiError('Meja/ruangan tidak ditemukan atau sedang nonaktif', {
        status: 404,
      })
    }
    const method = mockPaymentMethods.find((m) => m.code === req.bankCode)
    if (method && !method.isActive) {
      throw new ApiError(`metode pembayaran ${method.name} sedang tidak aktif`, {
        status: 400,
      })
    }
    const bank = bankName(req.bankCode)
    const mode = req.billingMode
    const hours = mode === 'duration' ? req.hours : 0
    if (mode === 'duration' && !workspace.durationEnabled) {
      throw new ApiError('Paket durasi tidak aktif untuk workspace ini', { status: 400 })
    }
    if (mode !== 'duration' && !workspace.periodicEnabled) {
      throw new ApiError('Paket bulanan/tahunan tidak aktif untuk workspace ini', {
        status: 400,
      })
    }
    const price = quote(workspace, {
      mode,
      hours,
      paymentCategory: method?.category ?? 'va',
    })
    if (!price) {
      throw new ApiError('Tarif untuk pilihan ini belum tersedia', { status: 400 })
    }

    return mutate((db) => {
      // Idempotency: resume an open (issued, unexpired) payment matching the channel AND client session.
      const open = db.payments.find(
        (p) =>
          p.workspaceCode === req.workspaceCode &&
          p.status === 'issued' &&
          !isExpired(p) &&
          p.billingMode === mode &&
          p.hours === hours &&
          p.bankCode === req.bankCode &&
          (!req.clientSessionId || p.clientSessionId === req.clientSessionId),
      )
      if (open) return cloneDbValue(open)

      // Expiry cron equivalent: close stale VAs before registering a new one.
      for (const p of db.payments) {
        if (
          p.workspaceCode === req.workspaceCode &&
          p.status === 'issued' &&
          isExpired(p)
        ) {
          p.status = 'cancelled'
        }
      }

      const now = Date.now()
      const clientSessionId = req.clientSessionId ?? crypto?.randomUUID?.() ?? `temp-${Date.now()}`
      const payment: Payment = {
        id: `pay_${randomDigits(16)}`,
        bookingCode: randomBookingCode(),
        workspaceCode: workspace.code,
        workspaceName: workspace.name,
        hours,
        billingMode: mode,
        subtotal: price.subtotal,
        tax: price.tax,
        adminFee: price.adminFee,
        serviceFee: price.serviceFee,
        total: price.total,
        bankCode: req.bankCode,
        bankName: bank,
        va: createVa(req.bankCode),
        qrContent:
          method?.category === 'qris'
            ? '00020101021226680016ID.CO.BNI.WWW011893600002011111111102150000000000000005204581253033605405550005802ID5915Coworking Space6007Jakarta6304ABCD'
            : null,
        status: 'issued',
        createdAt: new Date(now).toISOString(),
        // Mirrors the backend default PAYMENT_EXPIRES_IN=1h.
        inactiveDate: new Date(now + 60 * 60 * 1000).toISOString(),
        paidAt: null,
        ref: null,
        clientSessionId,
      }
      db.payments.push(payment)
      return cloneDbValue(payment)
    })
  },

  async getPayment(id) {
    await authorize()
    await delay(150)
    const payment = loadDb().payments.find((p) => p.id === id)
    if (!payment) {
      throw new ApiError('Pembayaran tidak ditemukan', { status: 404 })
    }
    return cloneDbValue(payment)
  },

  async inquiryPayment(id) {
    await authorize()
    await delay(600)
    return publicApi.getPayment(id)
  },

  async cancelPayment(id) {
    await authorize()
    await delay(400)
    return mutate((db) => {
      const payment = db.payments.find((p) => p.id === id)
      if (!payment) {
        throw new ApiError('Pembayaran tidak ditemukan', { status: 404 })
      }
      if (payment.status === 'paid') {
        throw new ApiError('Invoice sudah lunas — tidak dapat dibatalkan', {
          status: 409,
        })
      }
      payment.status = 'cancelled'
      return { cancelledAt: new Date().toISOString() }
    })
  },

  async getPublicSettings() {
    await authorize()
    await delay(100)
    const s = loadDb().settings
    const out: PublicSettings = {
      venueName: s.venueName,
      wifiSsid: s.wifiSsid,
      wifiPassword: s.wifiPassword,
      showWifiToCustomer: s.showWifiToCustomer,
    }
    return out
  },

  async getPaymentMethods() {
    await authorize()
    await delay(100)
    return cloneDbValue(mockPaymentMethods.filter((m) => m.isActive))
  },
}

function sortTiers(input: WorkspaceInput): WorkspaceInput {
  const tiers = [...input.tiers].sort((a, b) => a.durationHours - b.durationHours)
  return { ...input, tiers }
}

const adminApi: AdminApi = {
  async getStats() {
    await delay(120)
    const db = loadDb()
    const stats: AdminStats = {
      workspaceTotal: db.workspaces.length,
      workspaceActive: db.workspaces.filter((w) => w.isActive).length,
      lockerTotal: db.lockers.length,
      lockerAvailable: db.lockers.filter((l) => l.status === 'available').length,
      paymentPaidTotal: db.payments.filter((p) => p.status === 'paid').length,
      paymentPendingTotal: db.payments.filter((p) => p.status === 'issued').length,
    }
    return stats
  },

  async listWorkspaces() {
    await delay(120)
    return cloneDbValue(loadDb().workspaces)
  },

  async createWorkspace(input) {
    await delay(300)
    return mutate((db) => {
      const code = input.code.trim().toLowerCase()
      if (!/^[a-z0-9][a-z0-9-]{1,38}$/.test(code)) {
        throw new ApiError('Kode tidak valid — gunakan huruf kecil, angka, dan "-"')
      }
      if (db.workspaces.some((w) => w.code === code)) {
        throw new ApiError('Kode workspace sudah dipakai', { status: 409 })
      }
      const workspace: Workspace = {
        code,
        venueName: db.settings.venueName,
        ...sortTiers(input),
      }
      db.workspaces.push(workspace)
      return cloneDbValue(workspace)
    })
  },

  async updateWorkspace(code, input) {
    await delay(300)
    return mutate((db) => {
      const workspace = db.workspaces.find((w) => w.code === code)
      if (!workspace) {
        throw new ApiError('Workspace tidak ditemukan', { status: 404 })
      }
      Object.assign(workspace, sortTiers(input))
      return cloneDbValue(workspace)
    })
  },

  async listLockers() {
    await delay(120)
    return cloneDbValue(loadDb().lockers)
  },

  async createLocker(input) {
    await delay(250)
    return mutate((db) => {
      if (db.lockers.some((l) => l.code === input.code)) {
        throw new ApiError('Kode loker sudah dipakai', { status: 409 })
      }
      const locker: Locker = { id: `lk-${randomDigits(6)}`, ...input }
      db.lockers.push(locker)
      return cloneDbValue(locker)
    })
  },

  async updateLocker(id, input) {
    await delay(250)
    return mutate((db) => {
      const locker = db.lockers.find((l) => l.id === id)
      if (!locker) {
        throw new ApiError('Loker tidak ditemukan', { status: 404 })
      }
      if (input.code !== locker.code && db.lockers.some((l) => l.code === input.code)) {
        throw new ApiError('Kode loker sudah dipakai', { status: 409 })
      }
      Object.assign(locker, input)
      return cloneDbValue(locker)
    })
  },

  async deleteLocker(id) {
    await delay(200)
    return mutate((db) => {
      const index = db.lockers.findIndex((l) => l.id === id)
      if (index === -1) {
        throw new ApiError('Loker tidak ditemukan', { status: 404 })
      }
      db.lockers.splice(index, 1)
      return { ok: true as const }
    })
  },

  async getSettings() {
    await delay(100)
    return cloneDbValue(loadDb().settings)
  },

  async updateSettings(input: VenueSettings) {
    await delay(250)
    return mutate((db) => {
      db.settings = { ...input }
      // Keep workspace venue names in sync with the venue display name.
      for (const w of db.workspaces) w.venueName = input.venueName
      return cloneDbValue(db.settings)
    })
  },

  async listPayments(limit = 8) {
    await delay(120)
    const sorted = [...loadDb().payments].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
    )
    return cloneDbValue(sorted.slice(0, limit))
  },

  async listBookings(limit = 20) {
    await delay(120)
    const sorted = [...loadDb().payments].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
    )
    const rows: AdminBooking[] = sorted.slice(0, limit).map((p) => {
      const startMs = Date.parse(p.createdAt)
      const endDate = new Date(startMs)
      if (p.billingMode === 'monthly') {
        endDate.setMonth(endDate.getMonth() + 1)
      } else if (p.billingMode === 'annual') {
        endDate.setFullYear(endDate.getFullYear() + 1)
      } else {
        endDate.setHours(endDate.getHours() + p.hours)
      }
      const bookingStatus: AdminBooking['bookingStatus'] =
        p.status === 'paid'
          ? 'confirmed'
          : p.status === 'issued'
            ? 'pending'
            : 'cancelled'
      return {
        id: p.id,
        bookingCode: p.bookingCode,
        workspaceCode: p.workspaceCode,
        workspaceName: p.workspaceName,
        bookingStatus,
        paymentStatus: p.status,
        startAt: p.createdAt,
        endAt: endDate.toISOString(),
        hours: p.hours,
        billingMode: p.billingMode,
        total: p.total,
        bankCode: p.bankCode,
        bankName: p.bankName,
        va: p.va,
        clientSessionId: p.clientSessionId ?? null,
      }
    })
    return rows
  },

  async listPaymentMethods() {
    await delay(120)
    return cloneDbValue(mockPaymentMethods)
  },

  async togglePaymentMethod(code, isActive) {
    await delay(200)
    const method = mockPaymentMethods.find((m) => m.code === code)
    if (!method) {
      throw new ApiError('Metode pembayaran tidak ditemukan', { status: 404 })
    }
    method.isActive = isActive
    return cloneDbValue(method)
  },
}

/** Simulates MAJA's payment notification hitting the merchant webhook. */
const demoApi: DemoApi = {
  isAvailable: true,
  async markPaid(id) {
    await delay(400)
    return mutate((db) => {
      const payment = db.payments.find((p) => p.id === id)
      if (!payment) {
        throw new ApiError('Pembayaran tidak ditemukan', { status: 404 })
      }
      payment.status = 'paid'
      payment.paidAt = new Date().toISOString()
      payment.ref = `REF${randomDigits(12)}`
      return cloneDbValue(payment)
    })
  },
}

export { publicApi as mockApi, adminApi as mockAdminApi, demoApi }
