import type {
  VideoInfo, VideoFormat, InvidiousVideo, Recommendation,
  CommentsResponse, ChannelInfo, Subscription, Playlist,
  PlaylistDetail, PlaylistVideo, FeedItem, VideoRating, HistoryItem, HistoryOrder, SubFeedResponse,
  CrawlerStats, WeightRule, Attribute, AttributeScores, ContinueWatchingItem,
  WhyResponse, CategoryNode, LikedItem, ExploreResult, CategoryTreeNode, CategoryDetail, TagInfo, TagItemsResponse, ItemAssignment, CategoryRecResponse,
  MusicSearchResponse, MusicArtistDetailResponse, MusicAlbumDetailResponse, MusicAlbumGroup, MusicRecognition, MusicRecommendation, MusicPlaylistRecommendationsResponse, MusicLyricsResponse, MusicStatsResponse, MusicFallbackResponse, SearchResponse,
  MusicJob, MusicLibraryItem, MusicPlaylistResult, MusicTagsResponse, MusicTopAlbumStat, MusicTopArtistStat, PlaylistProgress, AutoscanStatus, TakeoutImportJob,
  ChannelBrowsePage, ChannelStatsSummary, FeedFilter, MusicFollowOverviewResponse, ArtistFollowStateResponse, ArtistReleaseSummary,
} from '../types'

const BASE = '/api'

async function get<T>(path: string, params: Record<string, string | number | boolean | undefined | null> = {}): Promise<T> {
  const qs = new URLSearchParams(
    Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== null)
      .map(([k, v]) => [k, String(v)])
  ).toString()
  const url = qs ? `${BASE}${path}?${qs}` : `${BASE}${path}`
  const res = await fetch(url, { credentials: 'include' })
  if (!res.ok) throw new Error(`API error ${res.status}: ${await res.text()}`)
  return res.json()
}

async function post<T>(path: string, body: unknown = {}): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`API error ${res.status}: ${await res.text()}`)
  return res.json()
}

async function postForm<T>(path: string, body: FormData): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    credentials: 'include',
    body,
  })
  if (!res.ok) throw new Error(`API error ${res.status}: ${await res.text()}`)
  return res.json()
}

async function del<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: 'DELETE',
    credentials: 'include',
  })
  if (!res.ok) throw new Error(`API error ${res.status}: ${await res.text()}`)
  return res.json()
}

async function put<T>(path: string, body: unknown = {}): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`API error ${res.status}: ${await res.text()}`)
  return res.json()
}

export interface FetchHealthMethod { status: string; last_ok_ts: number | null; last_err: string | null; last_err_ts: number | null }
export interface FetchHealthRelay { relay: string; picks: number; blocks: number; conn_fail: number; score: number; on_cooldown: boolean; last_block_ts?: number; last_ok_ts?: number }
export interface FetchHealth {
  updated_at: number
  exit: {
    proxy: string
    current_ip: string | null
    current_relay: string | null
    rotations_total: number
    recent_bot_blocks: number
    interactive_active: boolean
    rotating: boolean
    last_rotate_ts: number
    relay_stats: FetchHealthRelay[]
  }
  methods: Record<string, FetchHealthMethod>
}

/** A single music-confirmed YouTube track returned by the radio engine (`/v1/radio`). */
export interface RadioTrack {
  video_id: string
  title: string
  thumbnail?: string | null
  duration?: number | null
  author?: string | null
  author_id?: string | null
  track?: string
  artist?: string
  sources?: string[]
  score?: number
  is_music_confirmed?: boolean
}

export interface RadioSeedInput {
  track?: string
  artist?: string
  video_id?: string
}

// ── classifier (genre / mood / decade) ──
export interface ClassifyLabel {
  name: string
  existing: boolean
  confidence: number
}
export interface ClassifySuggestion {
  genres: ClassifyLabel[]
  moods: ClassifyLabel[]
  decade: string | null
  year: number | null
  cover_art: string | null
  engine: string
  cached: boolean
}
export interface ClassifyAlbumClassification {
  genres: string[]
  moods: string[]
  decade: string | null
  year: number | null
}
export interface ClassifyQueueItem {
  album_key: string
  artist: string
  album: string
  rating: number | null
  cover_art: string
  source: string
  classification: ClassifyAlbumClassification | null
  classified: boolean
  has_suggestion: boolean
  suggestion: ClassifySuggestion | null
}
export interface ClassifyBulkStatus {
  running: boolean
  scope: string
  total: number
  done: number
  current: string
  errors: number
  started_at: number
}
export interface ClassifyQueueResponse {
  items: ClassifyQueueItem[]
  total: number
  page: number
  per_page: number
}
export interface ClassifyVocab {
  genres: string[]
  moods: string[]
}

export const api = {
  // Fetch pipeline observability
  fetchHealth: () => get<FetchHealth>('/fetch/health'),
  fetchRotate: () => post<{ changed: boolean; new_ip: string | null; skipped: boolean }>('/fetch/rotate'),

  // Video playback
  videoInfo: (id: string) => get<VideoInfo>(`/video/${id}/info`),
  streamUrl: (id: string, format_id: string) =>
    `${BASE}/video/${id}/stream?format_id=${encodeURIComponent(format_id)}`,
  muxUrl: (id: string, quality: number, start?: number) =>
    `${BASE}/video/${id}/mux?quality=${quality}${start !== undefined ? `&start=${start}` : ''}`,
  subtitleUrl: (id: string, label: string) =>
    `${BASE}/video/${id}/subtitle?label=${encodeURIComponent(label)}`,
  localUrl: (id: string) => `${BASE}/video/${id}/local`,
  lqUrl: (id: string) => `${BASE}/video/${id}/lq`,
  mpvUrl: (id: string, quality = 720, start?: number) =>
    `${BASE}/mpv/stream?v=${id}&quality=${quality}${start !== undefined && start > 0 ? `&start=${start}` : ''}`,
  lqStatus: (id: string) => get<{ status: string; url?: string }>(`/video/${id}/lq/status`),
  triggerDownload: (id: string) => post<{ status: string; progress: number; eta?: number | null; phase?: string | null; mode?: 'video' | 'audio' }>(`/video/${id}/download`),
  deleteDownload: (id: string) => del<{ ok: boolean; deleted: boolean }>(`/video/${id}/download`),
  downloadStatus: (id: string) => get<{ status: string; progress: number; eta?: number | null; phase?: string | null; mode?: 'video' | 'audio' }>(`/video/${id}/download-status`),
  getMediaOverride: (id: string) => get<{ media_override: string | null }>(`/video/${id}/media-override`),
  setMediaOverride: (id: string, mode: 'music_video' | 'not_music') =>
    post<{ ok: boolean; media_override: string }>(`/video/${id}/media-override`, { mode }),
  clearMediaOverride: (id: string) => del<{ ok: boolean }>(`/video/${id}/media-override`),
  prefetch: (id: string) => get<Record<string, never>>(`/video/${id}/prefetch`),
  ytdlpStatus: (id: string) => get<{ ready: boolean; status?: string; message?: string }>(`/video/${id}/ytdlp-status`),
  ytdlpFormats: (id: string) => get<VideoFormat[]>(`/video/${id}/formats`),
  recommendations: (id: string) => get<Recommendation[]>(`/video/${id}/recommendations`),

  // Music
  musicSearch: (q: string, page = 1) => get<MusicSearchResponse>('/music/search', { q, page }),
  /** Combined recommenderr feed generation across music graphs; bumps on every music recompute. */
  musicFeedVersion: () => get<{ generation: number }>('/music/feed-version'),
  /** A track's YouTube tags + which are already filtered (for the music dislike panel). */
  musicVideoKeywords: (videoId: string) =>
    get<{ video_id: string; keywords: string[]; filtered: string[] }>(`/music/video-keywords/${videoId}`),
  /** Stop recommending music tracks tagged/titled with this keyword. */
  suppressMusicKeyword: (keyword: string) =>
    post<{ ok: boolean; keyword: string }>('/music/suppress-keyword', { keyword }),
  musicArtistDetail: (artistName: string) => get<MusicArtistDetailResponse>(`/music/artist/${encodeURIComponent(artistName)}`),
  musicAlbumDetail: (albumKey: string, params: { title?: string; artist?: string } = {}) =>
    get<MusicAlbumDetailResponse>(`/music/album/${encodeURIComponent(albumKey)}`, params),
  /** Bandcamp album page “you may also like” → ``MusicAlbumGroup`` rows (same scraper as watch-page Bandcamp seeds). */
  musicBandcampAlbumRecommendations: (bandcampUrl: string) =>
    get<{ albums: MusicAlbumGroup[] }>('/music/recommendations/bandcamp', { url: bandcampUrl }),
  musicPlaylistAlbum: (playlistId: string) => get<MusicPlaylistResult>(`/music/playlist/${playlistId}/album`),
  musicPlaylistRecommendations: (
    playlistId: string,
    params: { max_seed_tracks?: number; limit?: number } = {},
  ) =>
    get<MusicPlaylistRecommendationsResponse>(`/music/playlist/${playlistId}/recommendations`, params),
  musicRecognize: (id: string) => get<MusicRecognition>(`/music/${id}/recognize`),
  musicRecommendations: (id: string, params?: { bandcamp_url?: string }) =>
    get<MusicRecommendation[]>(`/music/${id}/recommendations`, params ?? {}),
  /**
   * Per-track radio: seed (track, artist) pairs → ranked music-confirmed YouTube
   * stream. Lives at /v1/radio (recommenderr), outside the /api base.
   */
  radio: async (
    seeds: RadioSeedInput[],
    opts: { limit?: number; exclude_video_ids?: string[] } = {},
  ): Promise<RadioTrack[]> => {
    const res = await fetch('/v1/radio', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        seeds,
        limit: opts.limit ?? 30,
        hops: 1,
        exclude_video_ids: opts.exclude_video_ids ?? [],
      }),
    })
    if (!res.ok) throw new Error(`radio error ${res.status}`)
    const data = (await res.json()) as { tracks?: RadioTrack[] }
    return data.tracks ?? []
  },
  musicLyrics: (id: string, params?: { track?: string; artist?: string; album?: string }) =>
    get<MusicLyricsResponse>(`/music/${id}/lyrics`, params ?? {}),
  musicStats: (limit = 6) => get<MusicStatsResponse>('/music/stats', { limit }),
  musicFallback: (params: { video_id?: string; title?: string; artist?: string }) =>
    get<MusicFallbackResponse>('/music/fallback', params),
  musicFollowedArtists: (limit = 24, release_limit = 24) =>
    get<MusicFollowOverviewResponse>('/music/follows/artists', { limit, release_limit }),
  checkFollowedMusicArtists: () =>
    post<{ ok: boolean; checked: number }>('/music/follows/artists/check'),
  musicSyncFollowsFromRatings: (min_rating = 8) =>
    post<{ ok: boolean; added: number; already_following: number; distinct_artists: number }>(
      `/music/follows/artists/sync-from-ratings?min_rating=${encodeURIComponent(min_rating)}`,
      {},
    ),
  musicArtistFollowState: (artistName: string) =>
    get<ArtistFollowStateResponse>(`/music/artist/${encodeURIComponent(artistName)}/follow`),
  followMusicArtist: (artistName: string, body: {
    name?: string
    image?: string
    source?: string
    spotify_artist_id?: string
    deezer_artist_id?: string
    itunes_artist_id?: string
  } = {}) =>
    post<{ followed: boolean; artist: ArtistFollowStateResponse['artist']; latest_release?: ArtistReleaseSummary | null }>(
      `/music/artist/${encodeURIComponent(artistName)}/follow`,
      body,
    ),
  unfollowMusicArtist: (artistName: string) =>
    del<{ ok: boolean }>(`/music/artist/${encodeURIComponent(artistName)}/follow`),

  // Music jobs & library
  musicJobs: () => get<MusicJob[]>('/music/jobs'),
  musicJob: (id: number) => get<MusicJob>(`/music/jobs/${id}`),
  submitMusicJob: (playlist_id: number) => post<{ id: number; status: string }>('/music/jobs', { playlist_id }),
  deleteMusicJob: (id: number) => del<{ ok: boolean }>(`/music/jobs/${id}`),
  musicTags: () => get<MusicTagsResponse>('/music/tags'),
  createMusicTagGroup: (body: { name: string }) =>
    post<{ id: number }>('/music/tag-groups', body),
  updateMusicTagGroup: (group_id: number, body: { name: string }) =>
    put<{ ok: boolean }>(`/music/tag-groups/${group_id}`, body),
  createMusicTag: (body: { name: string; parent_id?: number | null; group_id?: number | null; kind?: string }) =>
    post<{ id: number }>('/music/tags', body),
  moveMusicTag: (tag_id: number, body: { parent_id?: number | null; position: number; group_id?: number | null; kind?: string }) =>
    post<{ ok: boolean }>(`/music/tags/${tag_id}/move`, body),
  mergeMusicTag: (tag_id: number, body: { target_id: number; preserve_source: boolean }) =>
    post<{ ok: boolean }>(`/music/tags/${tag_id}/merge`, body),
  renameMusicTag: (tag_id: number, name: string) =>
    put<{ ok: boolean }>(`/music/tags/${tag_id}`, { name }),
  deleteMusicTag: (tag_id: number) =>
    del<{ ok: boolean }>(`/music/tags/${tag_id}`),
  musicGenres: () => get<string[]>('/music/genres'),
  musicLibrary: (opts: {
    genre?: string
    job_id?: number
    playlist_id?: number
    tag_id?: number
    include_descendants?: boolean
    page?: number
    per_page?: number
    kind?: 'seed' | 'recommended'
    source_video_id?: string
    q?: string
    sort?: 'rating' | 'added' | 'artist' | 'album' | 'plays'
  } = {}) => {
    const params: Record<string, string | number> = { page: opts.page ?? 1 }
    if (opts.genre) params.genre = opts.genre
    if (opts.job_id != null) params.job_id = opts.job_id
    if (opts.playlist_id != null) params.playlist_id = opts.playlist_id
    if (opts.tag_id != null) params.tag_id = opts.tag_id
    if (opts.include_descendants != null) params.include_descendants = String(opts.include_descendants)
    if (opts.per_page != null) params.per_page = opts.per_page
    if (opts.kind) params.kind = opts.kind
    if (opts.source_video_id) params.source_video_id = opts.source_video_id
    if (opts.q != null && opts.q.trim() !== '') params.q = opts.q.trim()
    if (opts.sort) params.sort = opts.sort
    return get<{ items: MusicLibraryItem[]; total: number; page: number; per_page: number }>('/music/library', params)
  },
  musicLibraryArtists: (opts: {
    q?: string
    tag_id?: number
    include_descendants?: boolean
    sort?: 'name' | 'tracks' | 'plays' | 'recent'
    limit?: number
    kind?: 'seed' | 'recommended'
  } = {}) => {
    const params: Record<string, string | number> = { limit: opts.limit ?? 200 }
    if (opts.q != null && opts.q.trim() !== '') params.q = opts.q.trim()
    if (opts.tag_id != null) params.tag_id = opts.tag_id
    if (opts.include_descendants != null) params.include_descendants = String(opts.include_descendants)
    if (opts.sort) params.sort = opts.sort
    if (opts.kind) params.kind = opts.kind
    return get<{ artists: MusicTopArtistStat[] }>('/music/library/artists', params)
  },
  musicLibraryAlbums: (opts: {
    q?: string
    tag_id?: number
    include_descendants?: boolean
    sort?: 'name' | 'tracks' | 'plays' | 'recent'
    limit?: number
    kind?: 'seed' | 'recommended'
  } = {}) => {
    const params: Record<string, string | number> = { limit: opts.limit ?? 200 }
    if (opts.q != null && opts.q.trim() !== '') params.q = opts.q.trim()
    if (opts.tag_id != null) params.tag_id = opts.tag_id
    if (opts.include_descendants != null) params.include_descendants = String(opts.include_descendants)
    if (opts.sort) params.sort = opts.sort
    if (opts.kind) params.kind = opts.kind
    return get<{ albums: MusicTopAlbumStat[] }>('/music/library/albums', params)
  },
  deleteMusicLibraryItem: (videoId: string, playlist_id?: number) =>
    del<{ ok: boolean; deleted: boolean; removed_from_playlist: boolean }>(
      `/music/library/${encodeURIComponent(videoId)}${playlist_id != null ? `?playlist_id=${playlist_id}` : ''}`
    ),
  musicLibraryManualAssign: (body: { video_id: string; tag_id?: number; tag_ids?: number[]; title?: string; thumbnail?: string; duration?: number; author?: string; author_id?: string }) =>
    post<{ ok: boolean; video_id: string; tag_ids: number[] }>('/music/library/manual', body),
  setMusicLibraryGenre: (videoId: string, genre: string | null) =>
    put<{ ok: boolean }>(`/music/library/${encodeURIComponent(videoId)}/genre`, { genre }),

  // ── genre / mood / decade classifier ──
  classifyQueue: (scope: 'rated' | 'all' = 'rated', page = 1, perPage = 40) =>
    get<ClassifyQueueResponse>('/music/classify/queue', { scope, page, per_page: perPage }),
  classifyVocab: () => get<ClassifyVocab>('/music/classify/vocab'),
  classifySuggest: (body: { album_key?: string; artist: string; album: string; refresh?: boolean }) =>
    post<ClassifySuggestion>('/music/classify/suggest', body),
  classifyApply: (body: {
    album_key?: string; artist: string; album: string
    genres: string[]; moods: string[]; decade?: string | null; year?: number | null; cover_art?: string | null
  }) => post<{ ok: boolean; tagged_tracks: number; tag_ids: number[] }>('/music/classify/apply', body),
  classifySuggestAll: (scope: 'rated' | 'all' = 'rated') =>
    post<{ started: boolean } & ClassifyBulkStatus>(`/music/classify/suggest-all?scope=${scope}`),
  classifySuggestAllStatus: () => get<ClassifyBulkStatus>('/music/classify/suggest-all/status'),
  classifySuggestAllStop: () => post<ClassifyBulkStatus>('/music/classify/suggest-all/stop'),

  comments: (id: string, max = 30) => get<CommentsResponse>(`/video/${id}/comments`, { max }),

  // Invidious browse
  search: (q: string, page = 1) => get<SearchResponse>('/search', { q, page }),
  trending: () => get<InvidiousVideo[]>('/trending'),
  channel: (id: string, page = 1) => get<ChannelInfo>(`/channel/${id}`, { page }),
  playlist: (id: string, page = 1) => get<{ videos: InvidiousVideo[] }>(`/playlist/${id}`, { page }),

  // Auth
  login: (username: string, password: string) =>
    post<{ token: string }>('/auth/login', { username, password }),
  logout: () => post<void>('/auth/logout'),
  me: () => get<{ username: string }>('/auth/me'),

  // Local subscriptions
  localSubscriptions: () => get<Subscription[]>('/local/subscriptions'),
  checkSubscription: (channelId: string) =>
    get<{ subscribed: boolean }>(`/local/subscriptions/${channelId}/check`),
  subscribe: (channel_id: string, channel_name: string, thumbnail: string) =>
    post<Subscription>('/local/subscriptions', { channel_id, channel_name, thumbnail }),
  unsubscribe: (channelId: string) => del<void>(`/local/subscriptions/${channelId}`),
  subscriptionFeed: (limit = 12, offset = 0, opts?: { musicLabeledOnly?: boolean }) =>
    get<SubFeedResponse>('/local/subscriptions/feed', {
      limit,
      offset,
      ...(opts?.musicLabeledOnly ? { music_labeled_only: true } : {}),
    }),
  subscriptionRecentUploads: (limit = 36, offset = 0) =>
    get<SubFeedResponse>('/local/subscriptions/recent-uploads', { limit, offset }),

  // Local playlists
  localPlaylists: (tag_id?: number) =>
    get<Playlist[]>(tag_id != null ? `/local/playlists?tag_id=${tag_id}` : '/local/playlists'),
  localPlaylist: (id: number, limit = 100, offset = 0) => get<PlaylistDetail>(`/local/playlists/${id}`, { limit, offset }),
  createPlaylist: (title: string, description?: string) =>
    post<Playlist>('/local/playlists', { title, description }),
  updatePlaylist: (id: number, title: string, description?: string) =>
    put<Playlist>(`/local/playlists/${id}`, { title, description }),
  deletePlaylist: (id: number) => del<void>(`/local/playlists/${id}`),
  addToPlaylist: (playlistId: number, video: Partial<PlaylistVideo>) =>
    post<{ ok: boolean; added: boolean }>(`/local/playlists/${playlistId}/videos`, video),
  removeFromPlaylist: (playlistId: number, videoId: string) =>
    del<void>(`/local/playlists/${playlistId}/videos/${videoId}`),

  // Local feed
  localFeed: async (limit = 100, offset = 0, category?: string, sort: 'score' | 'date' | 'title' | 'channel' | 'duration' = 'score') => {
    const params: Record<string, string | number> = { limit, offset, sort }
    if (category) params.category = category
    const res = await get<{ videos: FeedItem[] } | FeedItem[]>('/local/feed', params)
    return (Array.isArray(res) ? res : (res as { videos: FeedItem[] }).videos ?? []) as FeedItem[]
  },
  feedCategories: () => get<string[]>('/local/feed/categories'),
  /** Recommenderr feed generation for the video graph; bumps on every recompute. */
  feedVersion: () => get<{ generation: number | null }>('/local/feed/version'),
  /** A video's YouTube tags + which are already filtered (for the dislike panel). */
  videoKeywords: (videoId: string) =>
    get<{ video_id: string; keywords: string[]; filtered: string[] }>(`/local/feed/${videoId}/keywords`),
  /** Stop recommending anything tagged (or titled) with this keyword. */
  suppressKeyword: (keyword: string) =>
    post<{ ok: boolean; keyword: string }>('/local/feed/suppress-keyword', { keyword }),
  recomputeFeed: () => post<{ ok: boolean }>('/local/feed/recompute'),
  clearFeed: () => del<void>('/local/feed'),
  saveRecs: (videoId: string, title: string) =>
    post<void>(`/local/feed/save-recs?video_id=${encodeURIComponent(videoId)}&title=${encodeURIComponent(title)}`),
  /** Targets previously saved for this watch URL (Invidious related snapshot); naive internal pool. */
  feedRecommendationsForSource: (videoId: string, limit = 24) =>
    get<
      {
        video_id: string
        title?: string
        thumbnail?: string
        duration?: number
        author?: string
        author_id?: string
      }[]
    >('/local/feed/for-source', { video_id: videoId, limit }),
  setVideoCategory: (videoId: string, category: string) =>
    put<{ ok: boolean }>(`/local/videos/${videoId}/category`, { category }),

  // Weight rules
  getWeightRules: () => get<WeightRule[]>('/local/weight-rules'),
  addWeightRule: (rule_type: string, match_value: string, multiplier: number) =>
    post<{ ok: boolean }>('/local/weight-rules', { rule_type, match_value, multiplier }),
  deleteWeightRule: (id: number) => del<{ ok: boolean }>(`/local/weight-rules/${id}`),

  // Attributes
  getAttributes: () => get<Attribute[]>('/local/attributes'),
  addAttribute: (name: string, description?: string) =>
    post<{ ok: boolean }>('/local/attributes', { name, description: description ?? '' }),
  deleteAttribute: (name: string) => del<{ ok: boolean }>(`/local/attributes/${name}`),

  // Video attribute scores
  getVideoAttributes: (videoId: string) => get<AttributeScores>(`/local/videos/${videoId}/attributes`),
  setVideoAttribute: (videoId: string, attribute: string, score: number) =>
    post<{ ok: boolean }>(`/local/videos/${videoId}/attributes/${attribute}`, { score }),
  deleteVideoAttribute: (videoId: string, attribute: string) =>
    del<{ ok: boolean }>(`/local/videos/${videoId}/attributes/${attribute}`),

  // Channel attribute scores
  getChannelAttributes: (channelId: string) => get<AttributeScores>(`/local/channels/${channelId}/attributes`),
  setChannelAttribute: (channelId: string, attribute: string, score: number, channelName = '') =>
    post<{ ok: boolean }>(`/local/channels/${channelId}/attributes/${attribute}`, { score, channel_name: channelName }),
  deleteChannelAttribute: (channelId: string, attribute: string) =>
    del<{ ok: boolean }>(`/local/channels/${channelId}/attributes/${attribute}`),

  // Ratings
  getRating: (videoId: string) =>
    get<{ rating: VideoRating | null }>(`/local/ratings/${videoId}`),
  setRating: (videoId: string, rating: VideoRating) =>
    post<{ ok: boolean; rating: VideoRating }>(`/local/ratings/${videoId}`, { rating }),
  removeRating: (videoId: string) =>
    del<{ ok: boolean }>(`/local/ratings/${videoId}`),

  // Channel ratings
  getChannelRating: (channelId: string) =>
    get<{ rating: VideoRating | null }>(`/local/ratings/channel/${channelId}`),
  setChannelRating: (channelId: string, rating: VideoRating, channelName = '') =>
    post<{ ok: boolean; rating: VideoRating }>(`/local/ratings/channel/${channelId}`, { rating, channel_name: channelName }),
  removeChannelRating: (channelId: string) =>
    del<{ ok: boolean }>(`/local/ratings/channel/${channelId}`),

  // Album ratings
  getAlbumRating: (albumKey: string) =>
    get<{ rating: VideoRating | null } & Record<string, unknown>>(`/music/ratings/albums/${encodeURIComponent(albumKey)}`),
  setAlbumRating: (albumKey: string, body: {
    rating: VideoRating
    album_title: string
    album_artist?: string
    cover_art?: string
    source?: string
    playlist_id?: string
    playlist_title?: string
    video_ids?: string[]
  }) =>
    post<{ ok: boolean; rating: VideoRating }>(`/music/ratings/albums/${encodeURIComponent(albumKey)}`, body),
  removeAlbumRating: (albumKey: string) =>
    del<{ ok: boolean }>(`/music/ratings/albums/${encodeURIComponent(albumKey)}`),

  // Crawler
  crawlerStatus: () => get<CrawlerStats>('/local/crawler/status'),
  crawlerResetFailed: () => post<{ ok: boolean }>('/local/crawler/reset-failed'),

  // Watch history
  addToHistory: (video: { video_id: string; title: string; thumbnail?: string; duration?: number; author?: string; author_id?: string }) =>
    post<{ ok: boolean }>('/local/history', video),
  getHistory: (
    limit = 100,
    offset = 0,
    search = '',
    category = '',
    likedOnly = false,
    orderBy: HistoryOrder = 'watched_at',
  ) =>
    get<HistoryItem[]>('/local/history', {
      limit,
      offset,
      search,
      category,
      liked_only: likedOnly,
      order_by: orderBy,
    }),
  deleteFromHistory: (videoId: string) =>
    del<{ ok: boolean }>(`/local/history/${videoId}`),
  clearHistory: () =>
    del<{ ok: boolean }>('/local/history'),
  getHistoryGenres: () => get<string[]>('/local/history/genres'),

  // Watch progress
  saveProgress: (videoId: string, body: { position: number; title?: string; thumbnail?: string; duration?: number; author?: string; author_id?: string; media_type?: string }) =>
    post<{ ok: boolean }>(`/local/history/${videoId}/progress`, body),
  getProgress: (videoId: string) =>
    get<{ position: number }>(`/local/history/${videoId}/progress`),
  deleteProgress: (videoId: string) =>
    del<{ ok: boolean }>(`/local/history/${videoId}/progress`),
  savePlaylistProgress: (playlistId: string, body: {
    title?: string
    thumbnail?: string
    author?: string
    author_id?: string
    current_video_id?: string
    current_video_title?: string
    current_video_thumbnail?: string
    current_video_position: number
    current_video_duration?: number
    queue_index: number
    total_items?: number
    kind?: 'playlist' | 'album'
  }) =>
    post<{ ok: boolean }>(`/local/playlists/progress/${encodeURIComponent(playlistId)}`, body),
  getPlaylistProgress: (playlistId: string) =>
    get<PlaylistProgress>(`/local/playlists/progress/${encodeURIComponent(playlistId)}`),
  deletePlaylistProgress: (playlistId: string) =>
    del<{ ok: boolean }>(`/local/playlists/progress/${encodeURIComponent(playlistId)}`),
  continueWatching: (limit = 20) =>
    get<ContinueWatchingItem[]>('/local/continue-watching', { limit }),

  // Feed feedback
  getFeedFeedback: (videoId: string, category = '') =>
    get<{ feedback: number | null; category: string; dislike_reason?: string | null }>(
      `/local/feed/${videoId}/feedback`,
      category ? { category } : {},
    ),
  setFeedFeedback: (
    videoId: string,
    category: string,
    feedback: number,
    authorId?: string,
    dislikeReason?: 'already_watched' | 'too_much_channel' | 'not_interesting' | 'its_music' | null,
  ) =>
    post<{ ok: boolean }>(`/local/feed/${videoId}/feedback`, {
      category,
      feedback,
      author_id: authorId,
      dislike_reason: dislikeReason ?? undefined,
    }),
  removeFeedFeedback: (videoId: string, category = '') =>
    del<{ ok: boolean }>(`/local/feed/${videoId}/feedback${category ? `?category=${encodeURIComponent(category)}` : ''}`),
  explainFeed: (videoId: string) => get<WhyResponse>(`/local/feed/${videoId}/why`),

  // Feed filters
  getFeedFilters: () => get<FeedFilter[]>('/local/feed-filters'),
  addFeedFilter: (filter_type: string, match_value: string) =>
    post<{ ok: boolean }>('/local/feed-filters', { filter_type, match_value }),
  deleteFeedFilter: (id: number) => del<{ ok: boolean }>(`/local/feed-filters/${id}`),

  // Categories (flat/tree)
  getCategories: () => get<string[]>('/local/categories'),
  getCategoryTree: () => get<CategoryNode[]>('/local/categories/tree'),
  addCategory: (name: string, parent = '', keywords = '') =>
    post<{ ok: boolean; name: string }>('/local/categories', { name, parent, keywords }),
  removeCategory: (name: string) =>
    del<{ ok: boolean }>(`/local/categories?name=${encodeURIComponent(name)}`),

  // Playlist → category
  playlistCreateCategory: (playlistId: number, body: { category_name: string; boost?: number }) =>
    post<{ ok: boolean; category: string }>(`/local/playlists/${playlistId}/create-category`, body),

  // Liked videos
  likedVideos: (limit = 200, offset = 0, sort = 'rating') =>
    get<LikedItem[]>('/local/liked', { limit, offset, sort }),

  // Channel browse & autoscan
  browseChannels: (params: { page?: number; per_page?: number; search?: string; pattern?: string; hide_rated?: boolean; sort?: string; hide_categorized?: boolean }) =>
    get<ChannelBrowsePage>('/local/subscriptions/browse', params as Record<string, string | number>),
  browseChannelsSummary: () => get<ChannelStatsSummary>('/local/subscriptions/browse/summary'),
  refreshOneChannelStats: (channelId: string) =>
    post<{ ok: boolean }>(`/local/subscriptions/${channelId}/refresh-stats`),
  /** Refetch Invidious/RSS stats for up to `batch` stale channels; invalidates subscription feed cache server-side. */
  refreshSubscriptionStatsBatch: (batch = 25) =>
    post<{ ok: boolean; refreshed: number; remaining: number }>(`/local/subscriptions/refresh-stats?batch=${batch}`),
  autoscanStatus: () => get<AutoscanStatus>('/local/subscriptions/autoscan/status'),
  autoscanStart: (skipFreshHours = 0, forceAll = false) =>
    post<{ ok: boolean }>(`/local/subscriptions/autoscan/start?skip_fresh_hours=${skipFreshHours}&force_all=${forceAll}`),
  autoscanStop: () => post<{ ok: boolean }>('/local/subscriptions/autoscan/stop'),

  // Google Takeout imports
  takeoutImportJobs: () => get<TakeoutImportJob[]>('/local/imports/takeout/jobs'),
  takeoutImportJob: (id: number) => get<TakeoutImportJob>(`/local/imports/takeout/jobs/${id}`),
  submitTakeoutImport: (files: Array<{ file: File; relativePath?: string }>, fetch_metadata = false) => {
    const form = new FormData()
    form.append('fetch_metadata', fetch_metadata ? 'true' : 'false')
    for (const item of files) {
      form.append('files', item.file, item.relativePath || item.file.name)
    }
    return postForm<TakeoutImportJob>('/local/imports/takeout/jobs', form)
  },

  // Explore
  explore: (seeds: { type: string; id: string }[], limit = 50) =>
    post<ExploreResult[]>('/local/explore', { seeds, limit }),
  exploreSaveCategory: (name: string, video_ids: string[]) =>
    post<{ ok: boolean; category: string; count: number }>('/local/explore/save-category', { name, video_ids }),

  // Storyboards
  storyboards: (videoId: string) => get<unknown>(`/video/${videoId}/storyboards`),
}

const CAT = '/local/v2'

export const catApi = {
  // Categories
  tree: () => get<CategoryTreeNode[]>(`${CAT}/categories`),
  search: (q: string, limit = 20) => get<CategoryDetail[]>(`${CAT}/categories/search`, { q, limit }),
  create: (name: string, parent_id?: number, description = '') =>
    post<CategoryDetail>(`${CAT}/categories`, { name, parent_id, description }),
  get: (catId: number) => get<CategoryDetail>(`${CAT}/categories/${catId}`),
  update: (catId: number, body: { name?: string; parent_id?: number; description?: string; clear_parent?: boolean }) =>
    put<CategoryDetail>(`${CAT}/categories/${catId}`, body),
  remove: (catId: number) => del<{ ok: boolean }>(`${CAT}/categories/${catId}`),
  videos: (catId: number, include_children = true, limit = 50, offset = 0) =>
    get<unknown[]>(`${CAT}/categories/${catId}/videos`, { include_children: String(include_children), limit, offset }),
  channels: (catId: number, include_children = true, limit = 50, offset = 0) =>
    get<unknown[]>(`${CAT}/categories/${catId}/channels`, { include_children: String(include_children), limit, offset }),
  addCategoryTag: (catId: number, tag_id: number) =>
    post<{ ok: boolean }>(`${CAT}/categories/${catId}/tags`, { tag_id }),
  removeCategoryTag: (catId: number, tagId: number) =>
    del<{ ok: boolean }>(`${CAT}/categories/${catId}/tags/${tagId}`),
  videoIds: (catId: number, include_children = true) =>
    get<string[]>(`${CAT}/categories/${catId}/video-ids`, { include_children: String(include_children) }),
  channelIds: (catId: number, include_children = true) =>
    get<string[]>(`${CAT}/categories/${catId}/channel-ids`, { include_children: String(include_children) }),
  playlistOverlap: (catId: number, include_children = true) =>
    get<{id:number;overlap_count:number;total_count:number}[]>(`${CAT}/categories/${catId}/playlist-overlap`, { include_children: String(include_children) }),
  recommendations: (catId: number, limit = 30) =>
    get<CategoryRecResponse>(`${CAT}/categories/${catId}/recommendations`, { limit }),
  recompute: (catId: number) =>
    post<{ ok: boolean }>(`${CAT}/categories/${catId}/recompute`, {}),

  // Tags
  allTags: (limit = 500) => get<TagInfo[]>(`${CAT}/tags`, { limit }),
  tagItems: (tagId: number, limit = 300) => get<TagItemsResponse>(`${CAT}/tags/${tagId}/items`, { limit }),
  searchTags: (q: string, limit = 15) => get<TagInfo[]>(`${CAT}/tags/search`, { q, limit }),
  suggestTags: (params: { q?: string; category_id?: number; video_id?: string; channel_id?: string; limit?: number }) =>
    get<TagInfo[]>(`${CAT}/tags/suggest`, params as Record<string, string | number>),
  conflicts: (name: string) => get<{ conflicts: string[] }>(`${CAT}/tags/conflicts`, { name }),
  createTag: (name: string, description = '') =>
    post<TagInfo>(`${CAT}/tags`, { name, description }),
  deleteTag: (tagId: number) => del<{ ok: boolean }>(`${CAT}/tags/${tagId}`),

  // Video assignments
  videoAssignment: (videoId: string) => get<ItemAssignment>(`${CAT}/videos/${videoId}/assignment`),
  setVideoCategory: (videoId: string, category_id: number) =>
    put<ItemAssignment>(`${CAT}/videos/${videoId}/category`, { category_id }),
  removeVideoCategory: (videoId: string) =>
    del<{ ok: boolean }>(`${CAT}/videos/${videoId}/category`),
  addVideoTag: (videoId: string, tag_id: number) =>
    post<ItemAssignment>(`${CAT}/videos/${videoId}/tags`, { tag_id }),
  removeVideoTag: (videoId: string, tagId: number) =>
    del<{ ok: boolean }>(`${CAT}/videos/${videoId}/tags/${tagId}`),

  // Channel assignments
  channelAssignment: (channelId: string) => get<ItemAssignment>(`${CAT}/channels/${channelId}/assignment`),
  setChannelCategory: (channelId: string, category_id: number) =>
    put<ItemAssignment>(`${CAT}/channels/${channelId}/category`, { category_id }),
  removeChannelCategory: (channelId: string) =>
    del<{ ok: boolean }>(`${CAT}/channels/${channelId}/category`),
  addChannelTag: (channelId: string, tag_id: number) =>
    post<ItemAssignment>(`${CAT}/channels/${channelId}/tags`, { tag_id }),
  removeChannelTag: (channelId: string, tagId: number) =>
    del<{ ok: boolean }>(`${CAT}/channels/${channelId}/tags/${tagId}`),
}

// ── Music categories ───────────────────────────────────────
// Recommendations per music tag or tag-group (external discovery + library),
// computed by recommenderr and proxied via ytmusic at /api/music/categories/*.

export type MusicCategoryKind = 'tag' | 'group'

export interface MusicCategoryGroup {
  id: number
  name: string
  system_key?: string | null
  position?: number
}
export interface MusicCategoryTag {
  id: number
  name: string
  group_id: number | null
  parent_id: number | null
  kind?: string
  track_count: number
}
export interface MusicCategoryCatalog {
  groups: MusicCategoryGroup[]
  tags: MusicCategoryTag[]
}
export interface MusicCategoryRec {
  video_id: string
  score: number
  title?: string
  artist?: string
  album?: string | null
  author?: string
  author_id?: string
  thumbnail?: string
  duration?: number
  /** 1 = external discovery (not already in your library), 0 = in-library. */
  external?: number
}
export interface MusicCategoryRecResponse {
  status: string
  items: MusicCategoryRec[]
  last_run_at: number | null
}

export const musicCatApi = {
  catalog: () => get<MusicCategoryCatalog>('/music/categories'),
  recommendations: (kind: MusicCategoryKind, refId: number, limit = 40) =>
    get<MusicCategoryRecResponse>(`/music/categories/${kind}/${refId}/recommendations`, { limit }),
  recompute: (kind: MusicCategoryKind, refId: number) =>
    post<{ ok: boolean }>(`/music/categories/${kind}/${refId}/recompute`, {}),
}
