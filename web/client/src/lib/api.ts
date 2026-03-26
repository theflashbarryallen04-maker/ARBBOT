import { getToken, clearAuth } from './auth'

const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api'

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken()
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers
    }
  })
  const data = await res.json()
  if (res.status === 401) {
    clearAuth()
    window.location.href = '/login'
    throw new Error('Session expired')
  }
  if (!res.ok) throw new Error(data.message || data.error || 'Request failed')
  return data
}

interface AuthUser { id: string; username: string; role: string }
interface AuthResult { token: string; user: AuthUser }

export const api = {
  register: (username: string, password: string, sitePassword: string) =>
    request<AuthResult>('/auth/register', {
      method: 'POST', body: JSON.stringify({ username, password, sitePassword })
    }),

  login: (username: string, password: string) =>
    request<AuthResult>('/auth/login', {
      method: 'POST', body: JSON.stringify({ username, password })
    }),

  logout: () => request('/auth/logout', { method: 'POST' }),

  getSetup: () => request<{
    setup: any; spreadHistory: any[]; fundingA: any[]; fundingB: any[];
    intervalHoursA: number; intervalHoursB: number
  } | null>('/setup'),

  putSetup: (data: { coin: string; exchange_a: string; action_a: string; exchange_b: string; action_b: string }) =>
    request<any>('/setup', { method: 'PUT', body: JSON.stringify(data) }),

  confirmSetup: (entry_price_a: number, entry_price_b: number) =>
    request<{ entry_spread: number }>('/setup/confirm', {
      method: 'POST', body: JSON.stringify({ entry_price_a, entry_price_b })
    }),

  resetConfirm: () => request('/setup/confirm', { method: 'DELETE' }),

  checkSymbol: (coin: string, signal?: AbortSignal) =>
    request<Record<string, { spot: boolean; futures: boolean; supportedTypes: string[] }>>(`/symbols/check?coin=${coin}`, { signal }),

  adminLogin: (password: string) =>
    request<{ ok: boolean }>('/admin/login', { method: 'POST', body: JSON.stringify({ password }) }),

  adminUsers: (adminPassword: string) =>
    request<any[]>('/admin/users', { headers: { 'x-admin-password': adminPassword } }),

  adminStats: (adminPassword: string) =>
    request<{ total_users: number; online_now: number }>('/admin/stats', { headers: { 'x-admin-password': adminPassword } }),

  // Credentials
  listCredentials: () => request<any[]>('/credentials'),
  addCredential: (data: { exchange: string; label: string; apiKey: string; apiSecret: string; passphrase?: string; password?: string }) =>
    request<any>('/credentials', { method: 'POST', body: JSON.stringify(data) }),
  verifyCredential: (id: number, userPassword: string) =>
    request<{ verified: boolean }>(`/credentials/${id}/verify`, { method: 'POST', body: JSON.stringify({ userPassword }) }),
  deleteCredential: (id: number) =>
    request<{ ok: boolean }>(`/credentials/${id}`, { method: 'DELETE' }),

  // Trading bots
  listBots: () => request<any[]>('/bots'),
  createBot: (data: any) => request<any>('/bots', { method: 'POST', body: JSON.stringify(data) }),
  startBot: (id: number, password: string) =>
    request<any>(`/bots/${id}/start`, { method: 'POST', body: JSON.stringify({ password }) }),
  stopBot: (id: number) => request<any>(`/bots/${id}/stop`, { method: 'POST' }),
  deleteBot: (id: number) => request<{ ok: boolean }>(`/bots/${id}`, { method: 'DELETE' }),
  getBotLogs: (id: number) => request<any[]>(`/bots/${id}/logs`),

  // Monitoring (POST to avoid password in URL)
  getBalances: (password?: string) => request<any[]>('/monitoring/balances', { method: 'POST', body: JSON.stringify({ password }) }),
  getPositions: (password?: string) => request<any[]>('/monitoring/positions', { method: 'POST', body: JSON.stringify({ password }) }),
  getOrders: (botId?: number) => request<any[]>(`/monitoring/orders${botId != null ? `?bot_id=${botId}` : ''}`),
  getPnl: (botId?: number) => request<any>(`/monitoring/pnl${botId != null ? `?bot_id=${botId}` : ''}`),

  // Radar
  getRadarPairs: (params?: { minSpread?: number; maxSpread?: number; minApr?: number; exchanges?: string; interval?: string; sortBy?: string }) =>
    request<any[]>(`/radar${params ? `?${new URLSearchParams(params as any).toString()}` : ''}`),

  // Watchlist
  getWatchlist: () => request<any[]>('/watchlist'),
  addToWatchlist: (data: { coin: string; exchangeA: string; exchangeB: string }) =>
    request<any>('/watchlist', { method: 'POST', body: JSON.stringify(data) }),
  removeFromWatchlist: (id: number) =>
    request<{ ok: boolean }>(`/watchlist/${id}`, { method: 'DELETE' }),
}
