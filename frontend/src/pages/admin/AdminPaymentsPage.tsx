import { useEffect, useState } from 'react'
import { useApi } from '@/lib/api/client'
import { cn } from '@/lib/cn'

type PaymentRow = {
  id: string
  booking_code: string
  status: string
  bank_code: string | null
  amount: string
  va: string | null
  created_at: string
  client_session_id: string | null
}

export function AdminPaymentsPage() {
  const { get: apiGet } = useApi()
  const [payments, setPayments] = useState<PaymentRow[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    async function fetchPayments() {
      try {
        const data = await apiGet<PaymentRow[]>('/api/v1/admin/payments?limit=20')
        setPayments(data || [])
      } catch (err) {
        console.error('Gagal mengambil pembayaran:', err)
      } finally {
        setLoading(false)
      }
    }
    fetchPayments()
  }, [apiGet])

  if (loading) {
    return (
      <div className="p-6">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-zinc-300 border-t-zinc-900 mx-auto my-6" />
        <p className="text-zinc-500 text-center">Memuat pembayaran...</p>
      </div>
    )
  }

  return (
    <div className="p-6">
      <h1 className="text-2xl font-semibold text-zinc-900 mb-4">
        Manajemen Pembayaran
      </h1>
      {payments.length === 0 && (
        <p className="text-zinc-500 mb-4">Belum ada pembayaran tercatat</p>
      )}
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-zinc-200">
          <thead className="bg-zinc-50">
            <tr>
              <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">ID</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">Booking Code</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">Status</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">Bank</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">Amount</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">VA</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">Dibuat</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">Session</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">Aksi</th>
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-zinc-200">
            {payments.map((p) => (
              <tr key={p.id} className="hover:bg-zinc-50">
                <td className="px-6 py-4 font-medium text-zinc-900">{p.id.substring(0, 8)}...</td>
                <td className="px-6 py-4 font-medium text-zinc-500">{p.booking_code}</td>
                <td className="px-6 py-4">
                  <span className={cn(
                    'inline-flex items-center rounded-md text-xs font-medium',
                    p.status === 'paid' && 'bg-green-100 text-green-800',
                    p.status === 'issued' && 'bg-zinc-100 text-zinc-800',
                    p.status === 'pending' && 'bg-zinc-100 text-zinc-800',
                  )}>
                    {p.status}
                  </span>
                </td>
                <td className="px-6 py-4 text-sm text-zinc-500">
                  {p.bank_code || '-'}
                </td>
                <td className="px-6 py-4">
                  <span className="text-zinc-600">Rp {Number(p.amount).toLocaleString()}</span>
                </td>
                <td className="px-6 py-4">
                  {p.va ? (
                    <span className="text-blue-600 monospace break-all"
                      title={p.va}
                    >
                      {p.va}
                    </span>
                  ) : (
                    <span className="text-zinc-400">-</span>
                  )}
                </td>
                <td className="px-6 py-4">
                  <span className="text-zinc-400 text-sm">
                    {new Date(p.created_at).toLocaleDateString()}
                  </span>
                </td>
                <td className="px-6 py-4">
                  {p.client_session_id ? (
                    <span className="text-zinc-400 truncate max-w-xs" title={p.client_session_id}>
                      {p.client_session_id.substring(0, 8)}...
                    </span>
                  ) : (
                    <span className="text-zinc-400">-</span>
                  )}
                </td>
                <td className="px-6 py-4">
                  <button className="text-blue-600 underline hover:text-blue-800">
                    Detail
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}