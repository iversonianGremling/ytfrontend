import { useEffect, useState } from 'react'
import type { HistoryOrder } from '../types'
import History from './History'
import Subscriptions from './Subscriptions'
import Playlists from './Playlists'
import Categories from './Categories'
import { CollectionsToolsDeck } from '../components/CollectionTools'
import Music from './Music'
import CollectionStatsTab from '../components/CollectionStatsTab'
import { SectionCard, SegmentedBar } from '../components/PageChrome'

type PrimaryTab = 'activity' | 'collections' | 'music'
type CollectionTab = 'subscriptions' | 'playlists' | 'categories' | 'import' | 'stats'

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
      <SectionCard>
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
                    <span>Activity</span>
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
              {
                id: 'music',
                label: (
                  <span className="inline-flex items-center justify-center gap-2">
                    <span>Music</span>
                  </span>
                ),
              },
            ]}
          />

          {primary === 'collections' ? (
            <div className="flex flex-col gap-2 border-t border-border/70 pt-3">
              <span className="text-[10px] font-medium uppercase tracking-[0.18em] text-text-2">Collections</span>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="inline-flex flex-wrap items-center gap-1 rounded-[18px] border border-border/80 bg-bg-2/80 p-1">
                  {([
                    ['subscriptions', 'Subscriptions'],
                    ['playlists', 'Playlists'],
                    ['categories', 'Categories'],
                  ] as const).map(([value, label]) => {
                    const active = collectionTab === value
                    return (
                      <button
                        key={value}
                        type="button"
                        className={
                          active
                            ? '!rounded-[12px] !border !border-border/80 !bg-bg-3 !px-4 !py-2 text-[13px] font-semibold tracking-[-0.01em] !text-text shadow-[0_10px_24px_rgba(0,0,0,0.18)] transition-colors duration-200'
                            : '!rounded-[12px] !border !border-transparent !bg-transparent !px-4 !py-2 text-[13px] font-semibold tracking-[-0.01em] !text-text-2 transition-colors duration-200 hover:!border-border/70 hover:!bg-bg-3/70 hover:!text-text'
                        }
                        onClick={() => setCollectionTab(value)}
                      >
                        {label}
                      </button>
                    )
                  })}
                </div>
                <div className="flex flex-wrap items-center gap-1 pt-1 sm:ml-auto sm:border-l sm:border-border/70 sm:pl-3 sm:pt-0">
                  <button
                    type="button"
                    className={
                      collectionTab === 'import'
                        ? 'rounded-[14px] border border-border/80 bg-bg-3 px-4 py-2 text-[13px] font-semibold tracking-[-0.01em] text-text shadow-[0_10px_24px_rgba(0,0,0,0.18)] transition-colors duration-200'
                        : 'rounded-[14px] border border-transparent bg-transparent px-4 py-2 text-[13px] font-semibold tracking-[-0.01em] text-text-2 transition-colors duration-200 hover:border-border/70 hover:bg-bg-3/70 hover:text-text'
                    }
                    onClick={() => setCollectionTab('import')}
                  >
                    Import
                  </button>
                  <button
                    type="button"
                    className={
                      collectionTab === 'stats'
                        ? 'rounded-[14px] border border-border/80 bg-bg-3 px-4 py-2 text-[13px] font-semibold tracking-[-0.01em] text-text shadow-[0_10px_24px_rgba(0,0,0,0.18)] transition-colors duration-200'
                        : 'rounded-[14px] border border-transparent bg-transparent px-4 py-2 text-[13px] font-semibold tracking-[-0.01em] text-text-2 transition-colors duration-200 hover:border-border/70 hover:bg-bg-3/70 hover:text-text'
                    }
                    onClick={() => setCollectionTab('stats')}
                  >
                    Stats
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </SectionCard>

      <div className="mt-4">
        {primary === 'music' ? (
          <Music embedded />
        ) : primary === 'activity' ? (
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
        ) : collectionTab === 'stats' ? (
          <CollectionStatsTab />
        ) : (
          <Categories key={`categories-${collectionsVersion}`} embedded />
        )}
      </div>
    </div>
  )
}
