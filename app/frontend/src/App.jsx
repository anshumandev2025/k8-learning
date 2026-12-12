import axios from 'axios'
import { useState } from 'react'

const App = () => {
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const fetchMessage = async () => {
    setLoading(true)
    setError('')

    try {
      const response = await axios.get('/api/message')
      setMessage(response.data.message)
    } catch {
      setError('Could not reach the backend API.')
      setMessage('')
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center">
      <div className="flex flex-col items-center gap-6 text-center">
        <button
          type="button"
          onClick={fetchMessage}
          disabled={loading}
          className="rounded bg-blue-600 px-6 py-3 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? 'Loading...' : 'Get Message'}
        </button>

        {message && <p className="text-2xl font-bold">{message}</p>}
        {error && <p className="text-red-600">{error}</p>}
      </div>
    </main>
  )
}

export default App