import { useEffect, useState } from 'react'
import { X } from 'lucide-react'

import { Button } from '@/components/admin/controls'
import { adminApi } from '@/lib/api/client'
import type { AdminBooking } from '@/lib/api/types'
import { cn } from '@/lib/cn'
import { formatDateTime, formatIDR, groupDigits } from '@/lib/format'
import { billingSelectionLabel } from '@/lib/pricing'

const BOOKING_STATUS_META: Record<AdminBooking['bookingStatus'], { label: string; cls: string }> = {
  pending: { label: 'Menunggu', cls: 'bg-amber-50 text-amber-700' },
  confirmed: { label: 'Terkonfirmasi', cls: 'bg-emerald-50 text-emerald-700' },
  completed: { label: 'Selesai', cls: 'bg-blue-50 text-blue-700' },
  cancelled: { label: 'Dibatalkan', cls: 'bg-zinc-100 text-zinc-500' },
}

const PAYMENT_STATUS_META: Record<NonNullable<AdminBooking['paymentStatus']>, { label: string; cls: string }> = {
  draft: { label: 'Draft', cls: 'bg-zinc-100 text-zinc-600' },
  issued: { label: 'Menunggu bayar', cls: 'bg-amber-50 text-amber-700' },
  paid: { label: 'Lunas', cls: 'bg-emerald-50 text-emerald-700' },
  cancelled: { label: 'Dibatalkan', cls: 'bg-zinc-100 text-zinc-500' },
  failed: { label: 'Gagal', cls: 'bg-red-50 text-red-600' },
}

function durationText(b: AdminBooking): string {
  if (b.billingMode === 'duration' && b.hours == null) return '—'
  return billingSelectionLabel(b.billingMode, b.hours ?? 0)
}

export function AdminBookingsPage() {
  const [bookings, setBookings] = useState<AdminBooking[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedBooking, setSelectedBooking] = useState<AdminBooking | null>(null)

  useEffect(() => {
    let alive = true
    adminApi
      .listBookings(20)
      .then((data) => {
        if (alive) setBookings(data)
      })
      .catch((err) => {
        console.error('Gagal mengambil booking:', err)
        if (alive) setBookings([])
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (!selectedBooking) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedBooking(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedBooking])

  if (loading) {
    return (
      <div className="p-6">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-zinc-300 border-t-zinc-900 mx-auto my-6" />
        <p className="text-zinc-500 text-center">Memuat booking...</p>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold text-zinc-900">Manajemen Booking</h1>
      {bookings.length === 0 ? (
        <p className="text-sm text-zinc-500">Belum ada booking tercatat</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-zinc-200 bg-white">
          <table className="min-w-full divide-y divide-zinc-200">
            <thead className="bg-zinc-50">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">Kode</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">Meja</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">Status</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">Waktu</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">Total</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">Session ID</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">Aksi</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-zinc-200">
              {bookings.map((b) => {
                const statusMeta = BOOKING_STATUS_META[b.bookingStatus] ?? {
                  label: b.bookingStatus,
                  cls: 'bg-zinc-100 text-zinc-700',
                }
                return (
                  <tr key={b.id} className="hover:bg-zinc-50">
                    <td className="px-6 py-4 font-mono text-sm font-medium text-zinc-900">
                      {b.bookingCode}
                    </td>
                    <td className="px-6 py-4 text-sm text-zinc-700">
                      {b.workspaceName || b.workspaceCode}
                    </td>
                    <td className="px-6 py-4">
                      <span
                        className={cn(
                          'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold',
                          statusMeta.cls,
                        )}
                      >
                        {statusMeta.label}
                      </span>
                    </td>
                    <td className="px-6 py-4">
                      <div className="text-sm text-zinc-600">{formatDateTime(b.startAt)}</div>
                      <div className="text-xs text-zinc-400">s.d. {formatDateTime(b.endAt)}</div>
                    </td>
                    <td className="px-6 py-4 text-sm font-medium text-zinc-700 tabular-nums">
                      {formatIDR(b.total)}
                    </td>
                    <td className="px-6 py-4 text-sm">
                      {b.clientSessionId ? (
                        <span className="font-mono text-zinc-500" title={b.clientSessionId}>
                          {b.clientSessionId.substring(0, 8)}...
                        </span>
                      ) : (
                        <span className="text-zinc-400">—</span>
                      )}
                    </td>
                    <td className="px-6 py-4">
                      <button
                        type="button"
                        onClick={() => setSelectedBooking(b)}
                        className="text-sm font-medium text-blue-600 underline hover:text-blue-800"
                      >
                        Detail
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {selectedBooking && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="booking-detail-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedBooking(null)
          }}
        >
          <div className="w-full max-w-lg rounded-2xl border border-zinc-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-zinc-100 px-6 py-4">
              <div>
                <h2 id="booking-detail-title" className="text-base font-bold text-zinc-900">
                  Detail Booking
                </h2>
                <p className="mt-0.5 font-mono text-xs text-zinc-500">
                  {selectedBooking.bookingCode}
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup"
                onClick={() => setSelectedBooking(null)}
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>

            <dl className="divide-y divide-zinc-100 px-6 py-2 text-sm">
              <DetailRow label="Kode booking">
                <span className="font-mono font-semibold text-zinc-900">
                  {selectedBooking.bookingCode}
                </span>
              </DetailRow>
              <DetailRow label="Meja / workspace">
                <span className="font-medium text-zinc-900">
                  {selectedBooking.workspaceName}
                </span>
                {selectedBooking.workspaceCode && (
                  <span className="ml-1.5 font-mono text-xs text-zinc-400">
                    ({selectedBooking.workspaceCode})
                  </span>
                )}
              </DetailRow>
              <DetailRow label="Status booking">
                <StatusBadge
                  meta={
                    BOOKING_STATUS_META[selectedBooking.bookingStatus] ?? {
                      label: selectedBooking.bookingStatus,
                      cls: 'bg-zinc-100 text-zinc-700',
                    }
                  }
                />
              </DetailRow>
              <DetailRow label="Status pembayaran">
                {selectedBooking.paymentStatus ? (
                  <StatusBadge
                    meta={
                      PAYMENT_STATUS_META[selectedBooking.paymentStatus] ?? {
                        label: selectedBooking.paymentStatus,
                        cls: 'bg-zinc-100 text-zinc-700',
                      }
                    }
                  />
                ) : (
                  <span className="text-zinc-400">—</span>
                )}
              </DetailRow>
              <DetailRow label="Waktu mulai">
                {formatDateTime(selectedBooking.startAt)}
              </DetailRow>
              <DetailRow label="Waktu selesai">
                {formatDateTime(selectedBooking.endAt)}
              </DetailRow>
              <DetailRow label="Durasi">
                {durationText(selectedBooking)}
              </DetailRow>
              <DetailRow label="Total pembayaran">
                <span className="font-semibold text-zinc-900 tabular-nums">
                  {formatIDR(selectedBooking.total)}
                </span>
              </DetailRow>
              <DetailRow label="Bank">
                {selectedBooking.bankName || selectedBooking.bankCode || '—'}
              </DetailRow>
              <DetailRow label="Nomor VA">
                {selectedBooking.va ? (
                  <span className="font-mono text-zinc-900 break-all">
                    {groupDigits(selectedBooking.va)}
                  </span>
                ) : (
                  <span className="text-zinc-400">—</span>
                )}
              </DetailRow>
              <DetailRow label="Session ID">
                {selectedBooking.clientSessionId ? (
                  <span className="font-mono text-xs text-zinc-700 break-all">
                    {selectedBooking.clientSessionId}
                  </span>
                ) : (
                  <span className="text-zinc-400">—</span>
                )}
              </DetailRow>
            </dl>

            <div className="flex justify-end border-t border-zinc-100 px-6 py-3.5">
              <Button type="button" variant="outline" onClick={() => setSelectedBooking(null)}>
                Tutup
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5">
      <dt className="shrink-0 text-zinc-500">{label}</dt>
      <dd className="text-right text-zinc-900">{children}</dd>
    </div>
  )
}

function StatusBadge({ meta }: { meta: { label: string; cls: string } }) {
  return (
    <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold', meta.cls)}>
      {meta.label}
    </span>
  )
}
