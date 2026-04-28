"""Shim: implementation lives in ``services.bandcamp_recommendations``."""

from services.bandcamp_recommendations import (
    BandcampRecommender,
    bandcamp_sidebar_to_music_recommendation_rows,
    get_shared_bandcamp_recommender,
)

__all__ = [
    "BandcampRecommender",
    "bandcamp_sidebar_to_music_recommendation_rows",
    "get_shared_bandcamp_recommender",
]
