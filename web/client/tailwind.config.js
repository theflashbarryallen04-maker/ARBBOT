/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        // Surface palette
        dark: {
          900: '#06060a',
          800: '#0a0a10',
          700: '#0e0e15',
          600: '#12121a',
          500: '#0c0c12',
        },
        border: {
          subtle: 'rgba(255, 255, 255, 0.04)',
          medium: 'rgba(255, 255, 255, 0.08)',
          active: 'rgba(255, 255, 255, 0.14)',
        },
        // Accents
        gold: { DEFAULT: '#d4a843', dim: 'rgba(212, 168, 67, 0.15)', glow: 'rgba(212, 168, 67, 0.08)' },
        accent: {
          green: '#2dd4a0',
          'green-dim': 'rgba(45, 212, 160, 0.12)',
          red: '#f0546e',
          'red-dim': 'rgba(240, 84, 110, 0.12)',
          blue: '#5b8def',
          purple: '#a78bfa',
          orange: '#e89b3e',
          cyan: '#00f0ff',
        },
        // Exchange colors
        exchange: {
          binance: '#F3BA2F',
          bybit: '#F7931A',
          phemex: '#5E6AD2',
          okx: '#FFFFFF',
          bitget: '#00F0FF',
          mexc: '#2DA8E5',
          gate: '#2354E6',
          kucoin: '#23AF91',
        },
      },
      fontFamily: {
        display: ['Outfit', 'sans-serif'],
        mono: ['JetBrains Mono', 'monospace'],
      },
      animation: {
        'shimmer': 'shimmer 1.5s infinite',
        'pulse-dot': 'pulse-dot 2s infinite',
        'slide-in': 'slide-in-right 0.2s ease-out',
      },
      keyframes: {
        shimmer: {
          '0%': { backgroundPosition: '200% 0' },
          '100%': { backgroundPosition: '-200% 0' },
        },
        'pulse-dot': {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.4' },
        },
        'slide-in-right': {
          from: { transform: 'translateX(100%)', opacity: '0' },
          to: { transform: 'translateX(0)', opacity: '1' },
        },
      },
    },
  },
  plugins: [],
}
