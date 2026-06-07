// --- API response types ---

export interface Storyboard {
  url: string
  templateUrl: string
  width: number
  height: number
  count: number
  interval: number
  storyboardWidth: number
  storyboardHeight: number
  storyboardCount: number
}

export interface VideoFormat {
  format_id: string
  height?: number
  has_audio?: boolean
  ext?: string
  filesize?: number
}

export interface Subtitle {
  label: string
  language?: string
}

export interface AlbumTrackMarker {
  index: number
  title: string
  start: number
  duration?: number
  source?: string
}

export interface VideoInfo {
  title: string
  description?: string
  thumbnail?: string
  thumbnails?: { quality: string; url: string }[]
  duration?: number
  view_count?: number
  upload_date?: string | number
  uploader?: string
  uploader_id?: string
  genre?: string
  /** User genre string from `music_library` (watch page editor). */
  library_genre?: string | null
  /** When embedded `genre` is vague (e.g. *Music*), best match from iTunes/Deezer search. */
  catalog_genre_hint?: string | null
  /** Music meta-tags assigned to this video in the library. */
  music_tags?: { id: number; name: string; group_name?: string | null }[]
  music_video_type?: string
  track?: string
  artist?: string
  album?: string
  media_override?: string | null
  playback_kind?: 'video' | 'music'
  is_music_video?: boolean
  download_mode?: 'video' | 'audio'
  cover_art?: string
  cover_art_origin?: 'metadata' | 'youtube_thumbnail' | string
  cover_art_note?: string
  album_track_markers?: AlbumTrackMarker[]
  album_track_markers_source?: string
  formats?: VideoFormat[]
  subtitles?: Subtitle[]
  /** Which fetch source served this metadata: Invidious → yt-dlp → camoufox → static fallback. */
  source?: 'invidious' | 'ytdlp' | 'camoufox' | 'fallback'
  stream_error?: {
    invidious?: string | null
    ytdlp?: string | null
    camoufox?: string | null
    bot_detected?: boolean
    served_by?: string
  } | null
}

export interface VideoThumbnail {
  url: string
  quality?: string
  width?: number
  height?: number
}

export interface InvidiousVideo {
  videoId: string
  title: string
  author?: string
  authorId?: string
  lengthSeconds?: number
  viewCount?: number
  published?: number
  videoThumbnails?: VideoThumbnail[]
}

export interface Recommendation {
  videoId: string
  title: string
  author?: string
  lengthSeconds?: number
  videoThumbnails?: VideoThumbnail[]
}

export interface Comment {
  author: string
  author_id: string
  author_thumbnail: string
  text: string
  likes: number
  time_text: string
  is_pinned: boolean
  is_hearted: boolean
}

export interface CommentsResponse {
  comments: Comment[]
  count: number
}

// --- Channel ---

export interface ChannelInfo {
  author: string
  authorId: string
  authorThumbnails?: VideoThumbnail[]
  authorBanners?: { url: string }[]
  subCount?: number
  videos?: InvidiousVideo[]
}

// --- Local data types ---

export interface Subscription {
  channel_id: string
  channel_name: string
  thumbnail: string
  added_at?: number
}

export interface SubFeedResponse {
  videos: InvidiousVideo[]
  total: number
  limit: number
  offset: number
  has_more: boolean
  fetched_channels: number
  total_channels?: number
  page?: number
  per_page?: number
  channels_loaded?: number
}

export interface Playlist {
  id: number
  title: string
  description?: string
  video_count: number
  first_thumb?: string
}

export interface PlaylistVideo {
  video_id: string
  title: string
  thumbnail?: string
  duration?: number
  author?: string
  author_id?: string
  added_at?: number
  position?: number
}

export interface PlaylistDetail extends Playlist {
  videos: PlaylistVideo[]
}

export interface SearchPlaylistResult {
  playlistId: string
  title: string
  author?: string
  authorId?: string
  videoCount?: number
  playlistThumbnail?: string
}

export interface SearchChannelResult {
  author: string
  authorId: string
  authorThumbnails?: VideoThumbnail[]
  subCount?: number
  videoCount?: number
  description?: string
}

export interface SearchResponse {
  videos: InvidiousVideo[]
  playlists: SearchPlaylistResult[]
  channels: SearchChannelResult[]
}

export interface FeedItem {
  video_id: string
  title: string
  thumbnail?: string
  duration?: number
  author?: string
  author_id?: string
  source_video_title?: string
  ppr_score?: number
  category?: string
  added_at?: number
  /** Unix seconds — real upload/public time from Invidious when known (not “added to feed”). */
  published_at?: number
}

export type VideoRating = number  // 1–10: 1=block, 5=neutral, 10=best

export interface CrawlerStats {
  pending: number
  done: number
  failed: number
  total: number
  retryable: number
}

export interface AutoscanStatus {
  running: boolean
  total: number
  done: number
  current_channel: string | null
  errors: number
}

export interface TakeoutImportJob {
  id: number
  source_name: string
  source_kind: 'zip' | 'folder' | 'files'
  status: 'uploading' | 'pending' | 'running' | 'done' | 'failed'
  phase?: string | null
  message?: string | null
  error_text?: string | null
  fetch_metadata: boolean
  total_steps: number
  completed_steps: number
  subscriptions_imported: number
  playlists_imported: number
  history_imported: number
  created_at: number
  updated_at: number
  finished_at?: number | null
}

export interface WeightRule {
  id: number
  rule_type: string
  match_value: string
  multiplier: number
  created_at: number
}

export interface FeedFilter {
  id: number
  filter_type: 'keyword' | 'channel_id' | 'channel_name'
  match_value: string
  created_at: number
}

export interface Attribute {
  name: string
  description: string
}

export type AttributeScores = Record<string, number>

export type HistoryOrder = 'watched_at' | 'score' | 'title' | 'channel' | 'duration'

export interface HistoryItem {
  video_id: string
  title: string
  thumbnail?: string
  duration?: number
  author?: string
  author_id?: string
  watched_at: number
  genre?: string
  category?: string
  rating?: VideoRating | null
}

export interface WatchProgress {
  kind?: 'video'
  video_id: string
  title?: string
  thumbnail?: string
  duration?: number
  author?: string
  author_id?: string
  media_type?: string
  position: number
  last_updated: number
}

export interface LikedItem {
  video_id: string
  rating: number
  rated_at: number
  title?: string
  thumbnail?: string
  duration?: number
  author?: string
  author_id?: string
}

export interface WhySource {
  video_id: string
  title: string
  author?: string
  author_id?: string
  edge_weight: number
  factors: string[]
  rating?: number | null
}

export interface WhyResponse {
  sources: WhySource[]
  top_weight_rules: { rule_type: string; match_value: string; multiplier: number }[]
}

export interface CategoryNode {
  name: string
  path: string
  children: CategoryNode[]
}

// --- Channel browse ---

export type UploadPattern =
  | 'inactive' | 'bursty' | 'daily' | 'frequent'
  | 'weekly' | 'biweekly' | 'monthly' | 'sporadic' | 'rare' | 'unknown'

export interface ChannelRecentVideo {
  video_id: string
  title: string
  thumbnail?: string
  published?: number
  view_count?: number
  length_seconds?: number
  my_rating?: number
}

export interface ChannelStat {
  channel_id: string
  channel_name: string
  thumbnail?: string
  sub_count?: number
  video_count?: number
  last_upload_at?: number
  avg_interval_days?: number
  pattern?: UploadPattern
  themes: string[]
  recent_videos: ChannelRecentVideo[]
  fetched_at?: number
  rating?: number
  category_name?: string
  category_id?: number
}

export interface ChannelBrowsePage {
  items: ChannelStat[]
  total: number
  page: number
  per_page: number
}

export interface ChannelStatsSummary {
  total: number
  cached: number
  patterns: Record<string, number>
}

// --- Queue ---

export interface QueueItem {
  videoId: string
  title: string
  thumbnail?: string
  duration?: number
  author?: string
  /** Clean track/artist metadata (when known) used to seed per-track radio. */
  track?: string
  artist?: string
  /** True when this item was appended automatically by radio auto-extend. */
  fromRadio?: boolean
}

export interface QueueSource {
  kind: 'playlist' | 'album'
  playlistId: string
  title: string
  thumbnail?: string
  author?: string
  authorId?: string
  totalItems?: number
}

export interface ExploreResult {
  video_id: string
  title: string
  author?: string
  author_id?: string
  thumbnail?: string
  duration?: number
  score: number
}


// ── V2 Categories / Tags ─────────────────────────────────

export interface TagInfo {
  id: number
  name: string
  description?: string
  video_count?: number
  channel_count?: number
  category_count?: number
  source?: string  // 'category' | 'peer' | 'global'
}

export interface TagItemVideo {
  video_id: string
  title: string
  thumbnail: string | null
  author: string | null
  author_id: string | null
}
export interface TagItemChannel {
  channel_id: string
  channel_name: string
  thumbnail: string | null
}
export interface TagItemCategory {
  id: number
  name: string
}
export interface TagItemsResponse {
  videos: TagItemVideo[]
  channels: TagItemChannel[]
  categories: TagItemCategory[]
}

export interface CategoryRef {
  id: number
  name: string
  path: string
}

export interface CategoryTreeNode {
  id: number
  name: string
  description: string
  parent_id?: number | null
  path?: string
  video_count: number
  channel_count: number
  tags: TagInfo[]
  children: CategoryTreeNode[]
}

export interface CategoryDetail extends CategoryTreeNode {
  parent?: CategoryRef | null
  created_at: number
}

export interface ItemAssignment {
  category: CategoryRef | null
  tags: TagInfo[]
  source?: string | null
}

export interface CategoryRecItem {
  video_id: string
  score: number
  title?: string
  author?: string
  author_id?: string
  thumbnail?: string
  duration?: number
  computed_at?: number
}

export interface CategoryRecResponse {
  status: 'ready' | 'computing' | 'pending' | 'running' | 'failed' | 'done'
  items: CategoryRecItem[]
  last_run_at?: number | null
}

// ── Music ────────────────────────────────────────────────────────────────────

export interface MusicRecognition {
  is_music: boolean
  confidence: number
  track?: string
  artist?: string
  album?: string
  isrc?: string
  sources: string[]
}

export interface MusicSearchMatch {
  track?: string
  artist?: string
  album?: string
  source?: string
  score: number
}

export interface MusicSearchResult extends InvidiousVideo {
  music?: MusicRecognition
  search_match?: MusicSearchMatch
}

export interface AlbumMatch {
  album_key: string
  base_album_key?: string
  base_title?: string
  title: string
  artist?: string
  bandcamp_url?: string
  bandcamp_embed_url?: string
  cover_art?: string
  cover_art_origin?: 'metadata' | 'youtube_thumbnail' | string
  cover_art_note?: string
  release_date?: string
  year?: string
  track_count?: number
  source?: string
  sources?: string[]
  source_count?: number
  matched?: boolean
  confidence?: number
  rating?: number | null
  version_label?: string
  library_album_matches?: number
  library_artist_matches?: number
  youtube_popularity?: number
  popularity_score?: number
  library_score?: number
  default_score?: number
  primary_target_kind?: 'playlist' | 'video' | 'metadata' | 'bandcamp'
}

export interface MusicPlaylistResult {
  playlistId: string
  title: string
  author?: string
  authorId?: string
  playlistThumbnail?: string
  description?: string
  videoCount?: number
  viewCount?: number
  updated?: number
  isAlbumLike?: boolean
  album?: AlbumMatch | null
}

export interface MusicArtistMatch {
  name: string
  image?: string
  source?: string
  sources?: string[]
  match_confidence?: number
  album_count?: number
  popularity?: number
  spotify_artist_id?: string
  deezer_artist_id?: string
  itunes_artist_id?: string
}

export interface ArtistReleaseSummary {
  release_key: string
  title: string
  release_date?: string
  cover_art?: string
  source?: string
}

export interface FollowedArtist {
  artist_key: string
  artist_name: string
  image?: string
  source?: string
  spotify_artist_id?: string
  deezer_artist_id?: string
  itunes_artist_id?: string
  last_release_key?: string
  last_release_title?: string
  last_release_date?: string
  last_release_cover_art?: string
  last_release_source?: string
  last_checked_at?: number
  created_at: number
  updated_at: number
}

export interface ArtistReleaseEvent {
  id: number
  artist_key: string
  artist_name: string
  release_key: string
  title: string
  release_date?: string
  cover_art?: string
  source?: string
  created_at: number
}

export interface MusicFollowOverviewResponse {
  artists: FollowedArtist[]
  releases: ArtistReleaseEvent[]
}

export interface ArtistFollowStateResponse {
  followed: boolean
  artist: FollowedArtist | null
}

export interface MusicAlbumGroup {
  album_key: string
  title: string
  artist?: string
  release_date?: string
  year?: string
  bandcamp_url?: string
  bandcamp_embed_url?: string
  cover_art?: string
  cover_art_origin?: 'metadata' | 'youtube_thumbnail' | string
  cover_art_note?: string
  track_count?: number
  source?: string
  sources?: string[]
  source_count?: number
  matched?: boolean
  confidence?: number
  version_label?: string
  library_album_matches?: number
  library_artist_matches?: number
  rating?: number | null
  default_score?: number
  popularity_score?: number
  library_score?: number
  chronological_key?: number | null
  youtube_popularity?: number
  primary_target_kind?: 'playlist' | 'video' | 'metadata' | 'bandcamp'
  primary_playlist_id?: string
  primary_playlist_title?: string
  primary_video_id?: string
  primary_video_title?: string
  primary_video_author?: string
  primary_video_thumbnail?: string
  primary_video_duration?: number
  /** Best-effort total album runtime (metadata track sum, YT playlist sum, single full-album video, or Bandcamp). */
  total_duration_seconds?: number
  primary_video_view_count?: number
  primary_video_published?: number
  primary_video_is_full_album?: boolean
  variants: MusicPlaylistResult[]
}

export interface MusicTrackMatch {
  track_key: string
  track: string
  artist?: string
  album?: string
  cover_art?: string
  duration?: number
  release_date?: string
  source?: string
  sources?: string[]
  source_count?: number
  catalog_genres?: string[]
  match_score?: number
  matched_video_id?: string
  matched_video_title?: string
  matched_video_author?: string
  matched_video_thumbnail?: string
  matched_video_duration?: number
  matched_video_view_count?: number
  rating?: VideoRating | null
  library_genre?: string | null
  playlists?: { id: number; title: string }[]
  tags?: { id: number; name: string }[]
}

export interface MusicSearchResponse {
  artist?: MusicArtistMatch | null
  tracks: MusicTrackMatch[]
  videos: MusicSearchResult[]
  playlists: MusicPlaylistResult[]
  albums: MusicAlbumGroup[]
}

export interface MusicAlbumTrack {
  position: number
  title: string
  duration?: number | null
  artist?: string
  disc_number?: number | null
  source?: string
}

export interface MusicArtistDetailResponse {
  artist: MusicArtistMatch
  albums: MusicAlbumGroup[]
  related_artists: MusicArtistMatch[]
}

export interface MusicAlbumDetailResponse {
  album: MusicAlbumGroup
  tracks: MusicAlbumTrack[]
  tracks_source?: string
  more_from_artist: MusicAlbumGroup[]
}

export interface LyricsLine {
  start: number
  text: string
}

export interface MusicLyricsResponse {
  track: string
  artist: string
  album?: string
  source?: string
  synced: boolean
  plain_lyrics: string
  lines: LyricsLine[]
  /** Synced translation lines (same indices as `lines` when provided). */
  lines_translation?: LyricsLine[]
  plain_translation?: string
}

export interface MusicRecommendation {
  track: string
  artist: string
  album?: string
  source: string
  /** Invidious / YouTube match when available; catalog-only recommendations omit this. */
  video_id?: string
  title: string
  author?: string
  thumbnail?: string
  lengthSeconds?: number
  graph_score?: number
  /** Album/track link from Bandcamp sidebar recommendations (no YouTube id). */
  bandcamp_url?: string
}

/** Aggregate `/music/playlist/:id/recommendations` (per-track pipeline merged for the playlist). */
export interface MusicPlaylistRecommendationsResponse {
  recommendations: MusicRecommendation[]
  seed_tracks_used: number
}

export interface MusicTopTrackStat {
  video_id: string
  track: string
  artist?: string
  album?: string
  thumbnail?: string
  listens: number
  last_played: number
}

export interface MusicTopArtistStat {
  artist: string
  listens: number
  track_count: number
  last_played: number
  /** Present for /music/library/artists aggregates */
  artist_key?: string
  thumbnail?: string
  /** Real artist photo resolved from Deezer/iTunes (cached); not a YouTube thumb. */
  image?: string | null
}

export interface MusicTopAlbumStat {
  album_key: string
  title: string
  artist?: string
  thumbnail?: string
  /** Real album cover resolved from Deezer/iTunes (cached); not a YouTube thumb. */
  cover_art?: string | null
  listens: number
  track_count: number
  last_played: number
}

export interface MusicStatsResponse {
  recent_seed?: MusicTopTrackStat | null
  top_tracks: MusicTopTrackStat[]
  top_artists: MusicTopArtistStat[]
  top_albums: MusicTopAlbumStat[]
  similar_tracks: MusicRecommendation[]
}

export interface MusicFallbackResponse {
  query: string
  track?: string
  artist?: string
  album?: string
  bandcamp_url?: string
  bandcamp_audio_url?: string
  bandcamp_embed_url?: string
  bandcamp_track_id?: string
  source?: string
}

export interface MusicJob {
  id: number
  playlist_id: number
  playlist_title: string
  status: 'pending' | 'running' | 'done' | 'failed'
  total: number
  processed: number
  errors: number
  created_at: number
  updated_at: number
}

export interface MusicTagGroup {
  id: number
  name: string
  system_key?: string | null
  position: number
  root_count: number
  tag_count: number
}

export interface MusicTagNode {
  id: number
  name: string
  kind: string
  group_id: number
  group_name: string
  group_system_key?: string | null
  parent_id?: number | null
  position: number
  direct_item_count: number
  item_count: number
  playlist_count: number
  children: MusicTagNode[]
}

export interface MusicTagsResponse {
  groups: MusicTagGroup[]
  tags: MusicTagNode[]
}

export interface MusicLibraryItem {
  id: number
  video_id: string
  title?: string
  thumbnail?: string
  duration?: number
  author?: string
  author_id?: string
  track?: string
  artist?: string
  album?: string
  genre?: string
  source_job_id?: number
  source_video_id?: string
  source_track?: string
  source_artist?: string
  source_title?: string
  source_playlist_id?: number
  source_playlist_title?: string
  video_rating?: number | null
  album_rating?: number | null
  channel_rating?: number | null
  effective_rating?: number | null
  relation_kind?: 'seed' | 'recommended'
  added_at: number
  /** Local play count from watch history (same video_id) */
  listen_count?: number
}

export interface PlaylistProgress {
  kind: 'playlist' | 'album'
  playlist_id: string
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
  last_updated: number
}

export type ContinueWatchingItem = WatchProgress | PlaylistProgress
