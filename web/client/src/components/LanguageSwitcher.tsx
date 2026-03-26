import { useTranslation } from 'react-i18next'

export default function LanguageSwitcher() {
  const { i18n } = useTranslation()

  const toggle = () => {
    const next = i18n.language === 'ru' ? 'en' : 'ru'
    i18n.changeLanguage(next)
    localStorage.setItem('lang', next)
  }

  return (
    <button
      onClick={toggle}
      className="text-xs text-neutral-500 hover:text-neutral-300 transition-colors px-1.5 py-0.5 rounded border border-neutral-700 hover:border-neutral-500"
    >
      {i18n.language === 'ru' ? 'EN' : 'RU'}
    </button>
  )
}
