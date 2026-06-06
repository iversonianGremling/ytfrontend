/** Session-level set of video IDs the user has dismissed from the feed.
 * Populated when a dislike reason is submitted; consumed by the queue to skip them. */
export const dismissedFeedVideoIds = new Set<string>()
