type BrandLockupProps = {
  className?: string
}

export function BrandLockup({ className = '' }: BrandLockupProps) {
  return (
    <span className={`brand-lockup ${className}`.trim()}>
      <img className="brand-lockup-icon" src="/gymcore-mark.svg" alt="" />
      <span className="brand-wordmark"><span>Gym</span><strong>Core</strong></span>
    </span>
  )
}
