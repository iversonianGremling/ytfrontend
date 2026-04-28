import type { ReactNode } from 'react'

type HeroTone = 'default' | 'accent' | 'success' | 'warning'
type SegmentedBarVariant = 'default' | 'tabs'

interface HeroStat {
  label: string
  value: ReactNode
  detail?: ReactNode
  tone?: HeroTone
}

interface PageHeroProps {
  eyebrow?: string
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  stats?: HeroStat[]
  className?: string
  titleContainerClassName?: string
  titleClassName?: string
}

interface SectionCardProps {
  children: ReactNode
  className?: string
}

interface SectionTitleProps {
  eyebrow?: string
  title?: ReactNode
  description?: ReactNode
  actions?: ReactNode
  className?: string
  titleContainerClassName?: string
  titleClassName?: string
}

interface EmptyStateProps {
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  className?: string
}

interface SegmentedBarProps<T extends string> {
  value: T
  options: Array<{ id: T; label: ReactNode }>
  onChange: (value: T) => void
  className?: string
  variant?: SegmentedBarVariant
  equalWidth?: boolean
}

function cx(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ')
}

const toneClasses: Record<HeroTone, string> = {
  default: 'border-border bg-bg-3/80 text-text-2',
  accent: 'border-accent/30 bg-accent/12 text-accent',
  success: 'border-emerald-400/25 bg-emerald-500/12 text-emerald-200',
  warning: 'border-amber-400/25 bg-amber-500/12 text-amber-200',
}

export function PageHero({
  eyebrow,
  title,
  description,
  actions,
  stats,
  className,
  titleContainerClassName,
  titleClassName,
}: PageHeroProps) {
  return (
    <section className={cx('page-hero shell-reveal', className)}>
      <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
        <div className={cx('min-w-0 max-w-4xl', titleContainerClassName)}>
          {eyebrow ? (
            <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-text-2">
              {eyebrow}
            </p>
          ) : null}
          <h1 className={cx('mt-0.5 text-[1.05rem] font-semibold leading-tight tracking-[-0.02em] text-text sm:text-[1.2rem]', titleClassName)}>
            {title}
          </h1>
          {description ? (
            <p className="mt-1 text-[12px] leading-5 text-text-2">
              {description}
            </p>
          ) : null}
        </div>
        {actions ? (
          <div className="flex flex-wrap items-center gap-2 md:justify-end">
            {actions}
          </div>
        ) : null}
      </div>

      {stats?.length ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {stats.map((stat) => (
            <div
              key={stat.label}
              className={cx('hero-stat-card', toneClasses[stat.tone ?? 'default'])}
            >
              <span className="text-[10px] uppercase tracking-[0.12em] text-current/70">{stat.label}</span>
              <span className="text-[11px] font-medium text-text">{stat.value}</span>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  )
}

export function SectionCard({ children, className }: SectionCardProps) {
  return <section className={cx('surface-panel', className)}>{children}</section>
}

export function SectionTitle({
  eyebrow,
  title,
  description,
  actions,
  className,
  titleContainerClassName,
  titleClassName,
}: SectionTitleProps) {
  return (
    <div className={cx('flex flex-col gap-2 md:flex-row md:items-end md:justify-between', className)}>
      <div className={cx('min-w-0', titleContainerClassName)}>
        {eyebrow ? (
          <p className="text-[10px] uppercase tracking-[0.14em] text-text-2">
            {eyebrow}
          </p>
        ) : null}
        {title ? (
          <h2 className={cx('mt-0.5 text-[0.96rem] font-semibold tracking-[-0.02em] text-text sm:text-[1.04rem]', titleClassName)}>
            {title}
          </h2>
        ) : null}
        {description ? (
          <p className="mt-1 max-w-3xl text-[12px] leading-5 text-text-2">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  )
}

export function EmptyState({ title, description, action, className }: EmptyStateProps) {
  return (
    <div className={cx('empty-state', className)}>
      <div className="mx-auto max-w-xl">
        <p className="text-base font-semibold tracking-[-0.02em] text-text">{title}</p>
        {description ? (
          <p className="mt-2 text-[13px] leading-6 text-text-2">{description}</p>
        ) : null}
        {action ? <div className="mt-5 flex justify-center">{action}</div> : null}
      </div>
    </div>
  )
}

export function SegmentedBar<T extends string>({
  value,
  options,
  onChange,
  className,
  variant = 'default',
  equalWidth = false,
}: SegmentedBarProps<T>) {
  const isTabs = variant === 'tabs'

  return (
    <div
      className={cx(
        isTabs
          ? equalWidth
            ? 'flex w-full items-center gap-1 rounded-[18px] border border-border/80 bg-bg-2/80 p-1'
            : 'inline-flex flex-wrap items-center gap-1 rounded-[18px] border border-border/80 bg-bg-2/80 p-1'
          : 'flex flex-wrap gap-2',
        className,
      )}
    >
      {options.map((option) => {
        const active = option.id === value
        return (
          <button
            key={option.id}
            type="button"
            className={cx(
              isTabs
                ? '!rounded-[12px] !px-4 !py-2 text-[13px] font-semibold tracking-[-0.01em] transition-colors duration-200'
                : 'rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors duration-200',
              isTabs && equalWidth ? 'flex-1 justify-center text-center' : '',
              active
                ? isTabs
                  ? '!border !border-border/80 !bg-bg-3 !text-text shadow-[0_10px_24px_rgba(0,0,0,0.18)]'
                  : 'border-transparent bg-accent text-white'
                : isTabs
                  ? '!border !border-transparent !bg-transparent !text-text-2 hover:!border-border/70 hover:!bg-bg-3/70 hover:!text-text'
                  : 'border border-border bg-bg-3/70 text-text-2 hover:border-accent/35 hover:text-text',
            )}
            onClick={() => onChange(option.id)}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
