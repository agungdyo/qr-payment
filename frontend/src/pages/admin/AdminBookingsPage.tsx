import { useEffect, useState } from 'react'
import { useApi } from '@/lib/api/client'
import { cn } from '@/lib/cn'

type BookingRow = {
  id: string
  booking_code: string
  workspace_code: string
  status: string
  start_at: string
  end_at: string
  total: string
  client_session_id: string | null
}

export function AdminBookingsPage() {
  const { get: apiGet } = useApi()
  const [bookings, setBookings] = useState<BookingRow[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    async function fetchBookings() {
      try {
        const data = await apiGet<BookingRow[]>('/api/v1/admin/payments?limit=20')
        // Transform payment data to booking-like format
        // This is a placeholder - real implementation would have dedicated bookings endpoint
        setBookings(data || [])
      } catch (err) {
        console.error('Gagal mengambil booking:', err)
      } finally {
        setLoading(false)
      }
    }
    fetchBookings()
  }, [apiGet])

  if (loading) {
    return (
      <div className="p-6">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-zinc-300 border-t-zinc-900 mx-auto my-6" />
        <p className="text-zinc-500 text-center">Memuat booking...</p>
      </div>
    )
  }

  return (
    <div className="p-6">
      <h1 className="text-2xl font-semibold text-zinc-900 mb-4">
        Manajemen Booking
      </h1>
      {bookings.length === 0 && (
        <p className="text-zinc-500 mb-4">Belum ada booking tercatat</p>
      )}
      <div className="overflow-x-auto">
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
            {bookings.map((b) => (
              <tr key={b.id} className="hover:bg-zinc-50">
                <td className="px-6 py-4 font-medium text-zinc-900">
                  {b.booking_code}
                </td>
                <td className="px-6 py-4">
                  {b.workspace_code}
                </td>
                <td className="px-6 py-4">
                  <span className={cn(
                    'inline-flex items-center rounded-md text-xs font-medium',
                    b.status === 'paid' && 'bg-green-100 text-green-800',
                    b.status === 'issued' && 'bg-zinc-100 text-zinc-800',
                    b.status === 'pending' && 'bg-zinc-100 text-zinc-800',
                  )}>
                    {b.status}
                  </span>
                </td>
                <td className="px-6 py-4">
                  <div className="text-sm text-zinc-500">
                    {new Date(b.start_at).toLocaleDateString()}</div>
                  <div className="text-xs text-zinc-400">{new Date(b.end_at).toLocaleDateString()}</div>
                </td>
                <td className="px-6 py-4">
                  <span className="text-zinc-600">Rp {Number(b.total).toLocaleString()}</span>
                </td>
                <td className="px-6 py-4">
                  {b.client_session_id ? (
                    <span className="text-zinc-400 truncate max-w-xs" title={b.client_session_id}>
                      {b.client_session_id.substring(0, 8)}...
                    </span>
                  ) : (
                    <span className="text-zinc-400">-</span>
                  )}
                </td>
                <td className="px-6 py-4">
                  <button
                    className="text-blue-600 underline hover:text-blue-800"
                  >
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