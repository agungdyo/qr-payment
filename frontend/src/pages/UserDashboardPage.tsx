import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useSession } from '@/lib/api/client'

export function UserDashboardPage() {
  const { authenticated, user } = useSession()
  const navigate = useNavigate()
  const [bookings, setBookings] = useState<Array<{
    id: string
    code: string
    status: string
    workspace_code: string
    start_at: string
    end_at: string
  }>>([])

  useEffect(() => {
    if (!authenticated) {
      navigate('/login')
      return
    }
    // Fetch user's bookings/payments
    // In a real app, this would be an API call
    // For now, just show welcome message
  }, [authenticated, navigate])

  if (!authenticated) return null

  return (
    <div className="p-6">
      <h1 className="text-2xl font-semibold text-zinc-900 mb-4">
        Selamat Datang, {user?.name || user?.username}
      </h1>
      <p className="text-zinc-600 mb-6">
        Dashboard penyewa. Lihat booking aktif dan buat pemesanan baru.
      </p>
      <div className="grid gap-4">
        <div className="rounded-2xl bg-white p-4 shadow-sm">
          <h3 className="font-medium text-zinc-700 mb-3">Booking Aktif</h3>
          {bookings.length === 0 && (
            <p className="text-zinc-500">Belum ada booking aktif</p>
          )}
          <ul className="space-y-2 text-sm">
            {bookings.map((b) => (
              <li key={b.code} className="p-3 rounded border-zinc-200">
                <div>
                  <span className="font-medium">Meja {b.workspace_code}</span>
                  <span className="text-zinc-500">/{new Date(b.start_at).toLocaleDateString()}</span>
                </div>
                <span className="ml-auto text-zinc-400 capitalize">{b.status}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-2xl bg-white p-4 shadow-sm">
          <h3 className="font-medium text-zinc-700 mb-3">Buat Booking Baru</h3>
          <Link
            to="/w/:workspaceCode"
            className="w-full rounded-lg bg-zinc-900 text-white px-4 py-2.5 text-sm font-medium hover:bg-zinc-700"
          >
            Pesan Meja
          </Link>
        </div>
      </div>
    </div>
  )
}