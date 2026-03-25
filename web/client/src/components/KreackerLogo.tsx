export default function KreackerLogo() {
  return (
    <svg width="120" height="22" viewBox="0 0 120 22" aria-label="KREAKER">
      <defs>
        <linearGradient id="kg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%"   stopColor="#F2CA7A" />
          <stop offset="42%"  stopColor="#C97C28" />
          <stop offset="100%" stopColor="#7A3E08" />
        </linearGradient>
        <pattern id="kp" patternUnits="userSpaceOnUse" width="5" height="5">
          <circle cx="2.5" cy="2.5" r="0.85" fill="rgba(60,25,0,0.55)" />
        </pattern>
        <clipPath id="kc">
          <text x="1" y="17"
            fontFamily="'Arial Black', Arial, sans-serif"
            fontSize="17" fontWeight="900" letterSpacing="3">KREAKER</text>
        </clipPath>
      </defs>

      {/* Drop shadow */}
      <text x="2" y="18"
        fontFamily="'Arial Black', Arial, sans-serif"
        fontSize="17" fontWeight="900" letterSpacing="3"
        fill="#4A2206" opacity="0.55">KREAKER</text>

      {/* Gradient base */}
      <text x="1" y="17"
        fontFamily="'Arial Black', Arial, sans-serif"
        fontSize="17" fontWeight="900" letterSpacing="3"
        fill="url(#kg)">KREAKER</text>

      {/* Cracker perforations */}
      <rect x="0" y="0" width="120" height="22"
        fill="url(#kp)" clipPath="url(#kc)" />
    </svg>
  )
}
