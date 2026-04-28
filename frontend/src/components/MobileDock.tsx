import { NavLink } from 'react-router-dom'

const links = [
  { to: '/feed', label: 'Feed', icon: '◉' },
  { to: '/mixes', label: 'Mixes', icon: '✦' },
  { to: '/library', label: 'Library', icon: '▣' },
]

export default function MobileDock() {
  return (
    <div className="fixed inset-x-0 bottom-0 z-[130] border-t border-border/80 bg-[rgba(8,12,22,0.96)] px-3 py-2 backdrop-blur-xl lg:hidden">
      <div className="mx-auto flex max-w-[480px] items-center justify-around gap-2">
        {links.map((link) => (
          <NavLink
            key={link.to}
            to={link.to}
            className={({ isActive }) =>
              `flex min-w-[82px] flex-col items-center justify-center gap-1 rounded-[14px] px-3 py-2 text-[11px] font-medium transition-colors ${
                isActive ? 'bg-bg-3 text-text' : 'text-text-2'
              }`
            }
          >
            <span className="text-base leading-none">{link.icon}</span>
            <span>{link.label}</span>
          </NavLink>
        ))}
      </div>
    </div>
  )
}
