import { Icon } from './Icons'

export function PageBack({ onClick, title, subtitle }: { onClick: () => void; title: string; subtitle?: string }) {
  return (
    <header className="subpage-heading">
      <button className="back-button" onClick={onClick} aria-label="На indietro">
        <Icon name="back" size={22} />
      </button>
      <div>
        <h1>{title}</h1>{subtitle && <p className="muted">{subtitle}</p>}
      </div>
    </header>
  )
}
