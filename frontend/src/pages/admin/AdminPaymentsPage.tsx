import { useEffect, useState, type ReactNode } from 'react'
import { Download, X } from 'lucide-react'
import { QRCodeCanvas, QRCodeSVG } from 'qrcode.react'

import { Button } from '@/components/admin/controls'
import { adminApi } from '@/lib/api/client'
import type { Payment } from '@/lib/api/types'
import { cn } from '@/lib/cn'
import { formatDateTime, formatIDR, groupDigits } from '@/lib/format'
import { billingSelectionLabel } from '@/lib/pricing'

const PAYMENT_STATUS_META: Record<string, { label: string; cls: string }> = {
  draft: { label: 'Draft', cls: 'bg-zinc-100 text-zinc-600' },
  issued: { label: 'Menunggu bayar', cls: 'bg-amber-50 text-amber-700' },
  paid: { label: 'Lunas', cls: 'bg-emerald-50 text-emerald-700' },
  cancelled: { label: 'Dibatalkan', cls: 'bg-zinc-100 text-zinc-500' },
  failed: { label: 'Gagal', cls: 'bg-red-50 text-red-600' },
}

function qrisValue(p: Payment): string | null {
  return p.qrContent || (p.bankCode === 'bni-qris' ? p.va : null)
}

function downloadQrisCanvas(id: string, bookingCode: string) {
  const canvas = document.getElementById(`qris-canvas-${id}`)
  if (!(canvas instanceof HTMLCanvasElement)) return
  const link = document.createElement('a')
  link.download = `qris-${bookingCode}.png`
  link.href = canvas.toDataURL('image/png')
  link.click()
}

export function AdminPaymentsPage() {
  const [payments, setPayments] = useState<Payment[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedPayment, setSelectedPayment] = useState<Payment | null>(null)

  useEffect(() => {
    let alive = true
    adminApi
      .listPayments(20)
      .then((data) => {
        if (alive) setPayments(data)
      })
      .catch((err) => {
        console.error('Gagal mengambil pembayaran:', err)
        if (alive) setPayments([])
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (!selectedPayment) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedPayment(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedPayment])

  if (loading) {
    return (
      <div className="p-6">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-zinc-300 border-t-zinc-900 mx-auto my-6" />
        <p className="text-zinc-500 text-center">Memuat pembayaran...</p>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold text-zinc-900">Manajemen Pembayaran</h1>
      {payments.length === 0 ? (
        <p className="text-sm text-zinc-500">Belum ada pembayaran tercatat</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-zinc-200 bg-white">
          <table className="min-w-full divide-y divide-zinc-200">
            <thead className="bg-zinc-50">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">Booking Code</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">Status</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">Bank</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">Amount</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">VA / QRIS</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">Dibuat</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">Aksi</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-zinc-200">
              {payments.map((p) => {
                const statusMeta = PAYMENT_STATUS_META[p.status] ?? {
                  label: p.status,
                  cls: 'bg-zinc-100 text-zinc-700',
                }
                const qris = qrisValue(p)
                return (
                  <tr key={p.id} className="hover:bg-zinc-50">
                    <td className="px-6 py-4 font-mono text-sm text-zinc-700">{p.bookingCode}</td>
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
                    <td className="px-6 py-4 text-sm text-zinc-600">
                      {p.bankName || p.bankCode || '—'}
                    </td>
                    <td className="px-6 py-4 text-sm font-medium text-zinc-700 tabular-nums">
                      {formatIDR(p.total)}
                    </td>
                    <td className="px-6 py-4 text-sm whitespace-nowrap">
                      {qris ? (
                        <div className="flex items-center gap-2">
                          <div className="rounded border border-zinc-200 bg-white p-1">
                            <QRCodeCanvas
                              id={`qris-canvas-${p.id}`}
                              value={qris}
                              size={256}
                              level="M"
                              marginSize={2}
                              title={`QRIS ${p.bookingCode}`}
                              style={{ width: 48, height: 48 }}
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => downloadQrisCanvas(p.id, p.bookingCode)}
                            className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                            title="Download gambar QRIS"
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden />
                            Download
                          </button>
                        </div>
                      ) : p.va ? (
                        <span className="font-mono text-blue-600" title={p.va}>
                          {groupDigits(p.va)}
                        </span>
                      ) : (
                        <span className="text-zinc-400">—</span>
                      )}
                    </td>
                    <td className="px-6 py-4 text-sm text-zinc-500">
                      {formatDateTime(p.createdAt)}
                    </td>
                    <td className="px-6 py-4">
                      <button
                        type="button"
                        onClick={() => setSelectedPayment(p)}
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

      {selectedPayment && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="payment-detail-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedPayment(null)
          }}
        >
          <div className="w-full max-w-lg rounded-2xl border border-zinc-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-zinc-100 px-6 py-4">
              <div>
                <h2 id="payment-detail-title" className="text-base font-bold text-zinc-900">
                  Detail Pembayaran
                </h2>
                <p className="mt-0.5 font-mono text-xs text-zinc-500">
                  {selectedPayment.bookingCode}
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup"
                onClick={() => setSelectedPayment(null)}
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>

            <dl className="max-h-[75vh] divide-y divide-zinc-100 overflow-y-auto px-6 py-2 text-sm">
              <DetailRow label="Payment ID">
                <span className="font-mono text-xs text-zinc-700 break-all">
                  {selectedPayment.id}
                </span>
              </DetailRow>
              <DetailRow label="Kode booking">
                <span className="font-mono font-semibold text-zinc-900">
                  {selectedPayment.bookingCode}
                </span>
              </DetailRow>
              <DetailRow label="Meja / workspace">
                <span className="font-medium text-zinc-900">
                  {selectedPayment.workspaceName}
                </span>
                {selectedPayment.workspaceCode && (
                  <span className="ml-1.5 font-mono text-xs text-zinc-400">
                    ({selectedPayment.workspaceCode})
                  </span>
                )}
              </DetailRow>
              <DetailRow label="Status pembayaran">
                <StatusBadge
                  meta={
                    PAYMENT_STATUS_META[selectedPayment.status] ?? {
                      label: selectedPayment.status,
                      cls: 'bg-zinc-100 text-zinc-700',
                    }
                  }
                />
              </DetailRow>
              <DetailRow label="Durasi / paket">
                {billingSelectionLabel(selectedPayment.billingMode, selectedPayment.hours)}
              </DetailRow>
              <DetailRow label="Bank / metode">
                {selectedPayment.bankName || selectedPayment.bankCode || '—'}
              </DetailRow>
              {(() => {
                const qris = qrisValue(selectedPayment)
                return qris ? (
                  <DetailRow label="QRIS">
                    <div className="inline-block rounded-xl border border-zinc-200 bg-white p-2">
                      <QRCodeSVG
                        value={qris}
                        size={144}
                        level="M"
                        marginSize={0}
                        title={`QRIS ${selectedPayment.bookingCode}`}
                      />
                    </div>
                  </DetailRow>
                ) : (
                  <DetailRow label="Nomor VA">
                    {selectedPayment.va ? (
                      <span className="font-mono text-zinc-900 break-all">
                        {groupDigits(selectedPayment.va)}
                      </span>
                    ) : (
                      <span className="text-zinc-400">—</span>
                    )}
                  </DetailRow>
                )
              })()}
              <DetailRow label="Subtotal">
                <span className="tabular-nums">{formatIDR(selectedPayment.subtotal)}</span>
              </DetailRow>
              <DetailRow label="PPN">
                <span className="tabular-nums">{formatIDR(selectedPayment.tax)}</span>
              </DetailRow>
              <DetailRow label="Biaya admin">
                <span className="tabular-nums">{formatIDR(selectedPayment.adminFee)}</span>
              </DetailRow>
              <DetailRow label="Biaya layanan">
                <span className="tabular-nums">{formatIDR(selectedPayment.serviceFee)}</span>
              </DetailRow>
              <DetailRow label="Total pembayaran">
                <span className="font-semibold text-zinc-900 tabular-nums">
                  {formatIDR(selectedPayment.total)}
                </span>
              </DetailRow>
              <DetailRow label="Dibuat">
                {formatDateTime(selectedPayment.createdAt)}
              </DetailRow>
              <DetailRow label="Batas bayar">
                {formatDateTime(selectedPayment.inactiveDate)}
              </DetailRow>
              <DetailRow label="Dibayar">
                {formatDateTime(selectedPayment.paidAt)}
              </DetailRow>
              <DetailRow label="Referensi MAJA">
                {selectedPayment.ref ? (
                  <span className="font-mono text-xs text-zinc-700 break-all">
                    {selectedPayment.ref}
                  </span>
                ) : (
                  <span className="text-zinc-400">—</span>
                )}
              </DetailRow>
            </dl>

            <div className="flex justify-end border-t border-zinc-100 px-6 py-3.5">
              <Button type="button" variant="outline" onClick={() => setSelectedPayment(null)}>
                Tutup
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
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
