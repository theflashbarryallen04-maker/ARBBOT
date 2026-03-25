/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        dark: { 900: '#0d0d0d', 800: '#141414', 700: '#1a1a1a', 600: '#222222', 500: '#2a2a2a' }
      }
    }
  },
  plugins: []
}
