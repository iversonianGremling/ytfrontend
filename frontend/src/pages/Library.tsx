import { useEffect, useState } from 'react'
import type { HistoryOrder } from '../types'
import History from './History'
import Subscriptions from './Subscriptions'
import Playlists from './Playlists'
import Categories from './Categories'
import { CollectionsToolsDeck } from '../components/CollectionTools'
import { SectionCard, SegmentedBar } from '../components/PageChrome'

type PrimaryTab = 'activity' | 'collections'
type CollectionTab = 'subscriptions' | 'playlists' | 'categories' | 'import'

interface LibraryProps {
  initialPrimary?: PrimaryTab
  initialCollection?: CollectionTab
  initialHistoryLikedOnly?: boolean
  initialHistoryOrderBy?: HistoryOrder
}

export default function Library({
  initialPrimary = 'activity',
  initialCollection = 'subscriptions',
  initialHistoryLikedOnly = false,
  initialHistoryOrderBy = 'watched_at',
}: LibraryProps) {
  const [primary, setPrimary] = useState<PrimaryTab>(initialPrimary)
  const [collectionTab, setCollectionTab] = useState<CollectionTab>(initialCollection)
  const [collectionsVersion, setCollectionsVersion] = useState(0)

  useEffect(() => {
    setPrimary(initialPrimary)
  }, [initialPrimary])

  useEffect(() => {
    setCollectionTab(initialCollection)
  }, [initialCollection])

  return (
    <div className="page-container">
      <SectionCard className="!p-0 overflow-hidden">
        <div className="flex flex-col gap-3">
          <SegmentedBar
            value={primary}
            onChange={setPrimary}
            variant="tabs"
            equalWidth
            className="w-full"
            options={[
              {
                id: 'activity',
                label: (
                  <span className="inline-flex items-center justify-center gap-2">
                    <span aria-hidden="true" className="text-[14px] leading-none">◷</span>
                    <span>History</span>
                  </span>
                ),
              },
              {
                id: 'collections',
                label: (
                  <span className="inline-flex items-center justify-center gap-2">
                    <span aria-hidden="true" className="text-[14px] leading-none">▦</span>
                    <span>Collections</span>
                  </span>
                ),
              },
            ]}
          />

          {primary === 'collections' ? (
            <div className="border-t border-border/70">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="inline-flex flex-wrap items-center gap-0">
                  {([
                    ['subscriptions', 'Subscriptions', (
                      <svg viewBox="0 0 24 24" className="h-[17px] w-[17px]" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <circle cx="12" cy="8" r="4" />
                        <path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" />
                      </svg>
                    )],
                    ['playlists', 'Playlists', (
                      <svg viewBox="0 0 24 24" className="h-[17px] w-[17px]" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M3 6h18M3 12h18M3 18h12" />
                      </svg>
                    )],
                    ['categories', 'Categories', (
                      <svg viewBox="0 0 24 24" className="h-[17px] w-[17px]" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="3" y="3" width="7" height="7" rx="1.5" />
                        <rect x="14" y="3" width="7" height="7" rx="1.5" />
                        <rect x="3" y="14" width="7" height="7" rx="1.5" />
                        <rect x="14" y="14" width="7" height="7" rx="1.5" />
                      </svg>
                    )],
                    ['import', 'Import', (
                      <svg viewBox="0 0 24 24" className="h-[17px] w-[17px]" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M12 3v13M7 11l5 5 5-5" />
                        <path d="M5 21h14" />
                      </svg>
                    )],
                  ] as const).map(([value, label, icon]) => {
                    const active = collectionTab === value
                    return (
                      <button
                        key={value}
                        type="button"
                        className={
                          active
                            ? '!rounded-none !border-none !bg-bg-3 !px-5 !py-3 text-[14px] font-semibold tracking-[-0.01em] !text-text transition-colors duration-200 inline-flex items-center gap-2'
                            : '!rounded-none !border-none !bg-transparent !px-5 !py-3 text-[14px] font-semibold tracking-[-0.01em] !text-text-2 transition-colors duration-200 hover:!bg-bg-3/70 hover:!text-text inline-flex items-center gap-2'
                        }
                        onClick={() => setCollectionTab(value)}
                      >
                        <span className="opacity-70">{icon}</span>
                        {label}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </SectionCard>

      <div className="mt-4">
        {primary === 'activity' ? (
          <History
            embedded
            initialLikedOnly={initialHistoryLikedOnly}
            initialOrderBy={initialHistoryOrderBy}
          />
        ) : collectionTab === 'subscriptions' ? (
          <Subscriptions key={`subscriptions-${collectionsVersion}`} embedded />
        ) : collectionTab === 'playlists' ? (
          <Playlists key={`playlists-${collectionsVersion}`} embedded />
        ) : collectionTab === 'import' ? (
          <CollectionsToolsDeck onCollectionsChanged={() => setCollectionsVersion((value) => value + 1)} />
        ) : (
          <Categories key={`categories-${collectionsVersion}`} embedded />
        )}
      </div>
    </div>
  )
}
