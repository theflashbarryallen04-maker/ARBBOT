import { getToken, clearAuth } from './auth'

const BASE = '/api' // v2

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
  if (!res.ok) throw new Error(data.error || 'Request failed')
  return data
}

export const api = {
  register: (username: string, password: string) =>
    request<{ token: string; username: string }>('/auth/register', {
      method: 'POST', body: JSON.stringify({ username, password })
    }),

  login: (username: string, password: string) =>
    request<{ token: string; username: string }>('/auth/login', {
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
    request<{ total_users: number; online_now: number }>('/admin/stats', { headers: { 'x-admin-password': adminPassword } })
}
