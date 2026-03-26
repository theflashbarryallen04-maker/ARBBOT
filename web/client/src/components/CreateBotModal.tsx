import { useState, useEffect, FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../lib/api'

interface Credential {
  id: number
  exchange: string
  label: string
}

const EXCHANGES = [
  'binance', 'bybit', 'okx', 'gate', 'mexc', 'phemex', 'bingx', 'bitget', 'kucoin',
]

const ACTIONS = ['long', 'short']
const MODES = ['open', 'close', 'dual']

interface Props {
  onClose: () => void
  onCreate: (data: any) => void
}

export default function CreateBotModal({ onClose, onCreate }: Props) {
  const { t } = useTranslation()
  const [coin, setCoin] = useState('BTC')
  const [exchangeA, setExchangeA] = useState(EXCHANGES[0])
  const [actionA, setActionA] = useState(ACTIONS[0])
  const [exchangeB, setExchangeB] = useState(EXCHANGES[1])
  const [actionB, setActionB] = useState(ACTIONS[1])
  const [mode, setMode] = useState(MODES[0])
  const [leverage, setLeverage] = useState(5)
  const [chunkSize, setChunkSize] = useState(100)
  const [totalSize, setTotalSize] = useState(1000)
  const [entrySpread, setEntrySpread] = useState(0.025)
  const [password, setPassword] = useState('')
  const [credentials, setCredentials] = useState<Credential[]>([])
  const [credentialAId, setCredentialAId] = useState<number | ''>('')
  const [credentialBId, setCredentialBId] = useState<number | ''>('')

  useEffect(() => {
    api.listCredentials()
      .then((list: Credential[]) => setCredentials(list))
      .catch(() => setCredentials([]))
  }, [])

  const credsForA = credentials.filter(c => c.exchange === exchangeA)
  const credsForB = credentials.filter(c => c.exchange === exchangeB)

  // Reset credential selection when exchange changes and current pick no longer matches
  useEffect(() => {
    if (credentialAId !== '' && !credsForA.some(c => c.id === credentialAId)) {
      setCredentialAId('')
    }
  }, [exchangeA]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (credentialBId !== '' && !credsForB.some(c => c.id === credentialBId)) {
      setCredentialBId('')
    }
  }, [exchangeB]) // eslint-disable-line react-hooks/exhaustive-deps

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    onCreate({
      coin: coin.toUpperCase(),
      exchangeA, actionA, exchangeB, actionB,
      mode, leverage, chunkSize, totalSize, entrySpread, password,
      credentialAId: credentialAId || undefined,
      credentialBId: credentialBId || undefined,
    })
  }

  const inputCls = 'w-full bg-dark-700 border border-neutral-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500'
  const selectCls = `${inputCls} capitalize`
  const labelCls = 'block text-xs text-neutral-400 mb-1'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="w-full max-w-lg bg-dark-800 border border-neutral-800 rounded-xl p-6 shadow-xl max-h-[90vh] overflow-y-auto">
        <h2 className="text-lg font-semibold text-white mb-5">{t('trading.createBot')}</h2>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className={labelCls}>{t('trading.coin')}</label>
            <input type="text" value={coin} onChange={e => setCoin(e.target.value)} className={inputCls} placeholder="BTC" required />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>{t('trading.exchangeA')}</label>
              <select value={exchangeA} onChange={e => setExchangeA(e.target.value)} className={selectCls}>
                {EXCHANGES.map(ex => <option key={ex} value={ex}>{ex}</option>)}
              </select>
            </div>
            <div>
              <label className={labelCls}>{t('trading.actionA')}</label>
              <select value={actionA} onChange={e => setActionA(e.target.value)} className={selectCls}>
                {ACTIONS.map(a => <option key={a} value={a}>{a}</option>)}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>{t('trading.exchangeB')}</label>
              <select value={exchangeB} onChange={e => setExchangeB(e.target.value)} className={selectCls}>
                {EXCHANGES.map(ex => <option key={ex} value={ex}>{ex}</option>)}
              </select>
            </div>
            <div>
              <label className={labelCls}>{t('trading.actionB')}</label>
              <select value={actionB} onChange={e => setActionB(e.target.value)} className={selectCls}>
                {ACTIONS.map(a => <option key={a} value={a}>{a}</option>)}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>{t('trading.credentialA')}</label>
              <select value={credentialAId} onChange={e => setCredentialAId(e.target.value ? Number(e.target.value) : '')} className={selectCls}>
                <option value="">{t('trading.selectCredential')}</option>
                {credsForA.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </div>
            <div>
              <label className={labelCls}>{t('trading.credentialB')}</label>
              <select value={credentialBId} onChange={e => setCredentialBId(e.target.value ? Number(e.target.value) : '')} className={selectCls}>
                <option value="">{t('trading.selectCredential')}</option>
                {credsForB.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </div>
          </div>

          <div title={t('trading.modeTooltip')}>
            <label className={labelCls}>{t('trading.mode')}</label>
            <select value={mode} onChange={e => setMode(e.target.value)} className={selectCls}>
              {MODES.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div title={t('trading.leverageTooltip')}>
              <label className={labelCls}>{t('trading.leverage')}</label>
              <input type="number" min={1} max={20} value={leverage} onChange={e => setLeverage(Number(e.target.value))} className={inputCls} required />
            </div>
            <div title={t('trading.chunkSizeTooltip')}>
              <label className={labelCls}>{t('trading.chunkSize')}</label>
              <input type="number" min={1} value={chunkSize} onChange={e => setChunkSize(Number(e.target.value))} className={inputCls} required />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div title={t('trading.totalSizeTooltip')}>
              <label className={labelCls}>{t('trading.totalSize')}</label>
              <input type="number" min={1} value={totalSize} onChange={e => setTotalSize(Number(e.target.value))} className={inputCls} required />
            </div>
            <div title={t('trading.entrySpreadTooltip')}>
              <label className={labelCls}>{t('trading.entrySpread')}</label>
              <input type="number" step={0.001} min={0} value={entrySpread} onChange={e => setEntrySpread(Number(e.target.value))} className={inputCls} required />
            </div>
          </div>

          <div>
            <label className={labelCls}>{t('credentials.password')}</label>
            <input type="password" value={password} onChange={e => setPassword(e.target.value)} className={inputCls} placeholder="••••••••" required />
            <p className="text-neutral-500 text-[11px] mt-1">{t('credentials.passwordDecrypt')}</p>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button type="button" onClick={onClose} className="px-3 py-1.5 rounded text-sm text-neutral-400 border border-neutral-700 hover:border-neutral-500 hover:text-neutral-200 transition-colors">
              {t('common.cancel')}
            </button>
            <button type="submit" className="px-3 py-1.5 rounded text-sm text-white bg-blue-600 hover:bg-blue-700 transition-colors">
              {t('common.create')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
