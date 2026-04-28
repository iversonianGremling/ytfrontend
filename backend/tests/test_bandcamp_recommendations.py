import importlib.util
import os
import unittest
from unittest.mock import MagicMock, patch

import bs4
import requests

# Relative to this file: ../services/bandcamp_recommendations.py
MODULE_PATH = os.path.normpath(
    os.path.join(os.path.dirname(__file__), "..", "services", "bandcamp_recommendations.py")
)
SPEC = importlib.util.spec_from_file_location("bandcamp_recommendations", MODULE_PATH)
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(MODULE)

BandcampRecommender = MODULE.BandcampRecommender


class TestBandcampRecommender(unittest.TestCase):
    def setUp(self):
        self.recommender = BandcampRecommender(limit_req_per_minute=0)

    def test_get_recommendations_parses_links_and_artist(self):
        html = """
        <div class="recommendations-container">
          <ul>
            <li>
              <a href="/album/foo" title="Foo Album">ignored</a>
              <span class="artist">Artist A</span>
            </li>
            <li>
              <a href="/track/bar">Bar Track</a>
            </li>
          </ul>
        </div>
        """
        response = MagicMock()
        response.ok = True
        response.text = html
        self.recommender.session.get = MagicMock(return_value=response)

        result = self.recommender.get_recommendations(
            "https://example.bandcamp.com/album/seed"
        )

        self.assertEqual(len(result), 2)
        self.assertEqual(result[0]["title"], "Foo Album")
        self.assertEqual(result[0]["artist"], "Artist A")
        self.assertEqual(result[0]["url"], "https://example.bandcamp.com/album/foo")
        self.assertEqual(result[1]["title"], "Bar Track")
        self.assertIsNone(result[1]["artist"])

    def test_get_recommendations_splits_glued_by(self):
        html = """
        <div class="recommendations-container">
          <ul>
            <li>
              <a href="/album/x">Everywhere at the end of timeby The Caretaker</a>
            </li>
          </ul>
        </div>
        """
        response = MagicMock()
        response.ok = True
        response.text = html
        self.recommender.session.get = MagicMock(return_value=response)
        result = self.recommender.get_recommendations("https://example.bandcamp.com/album/seed")
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]["title"], "Everywhere at the end of time")
        self.assertEqual(result[0]["artist"], "The Caretaker")

    def test_get_recommendations_returns_empty_on_request_exception(self):
        self.recommender.session.get = MagicMock(
            side_effect=requests.exceptions.RequestException("boom")
        )

        result = self.recommender.get_recommendations("https://example.bandcamp.com")

        self.assertEqual(result, [])

    def test_get_recommendations_falls_back_when_lxml_unavailable(self):
        html = '<div class="recommendations-container"><li><a href="/x">X</a></li></div>'
        response = MagicMock()
        response.ok = True
        response.text = html
        self.recommender.session.get = MagicMock(return_value=response)

        original_bs = bs4.BeautifulSoup

        def flaky_parser(markup, parser_name, *args, **kwargs):
            if parser_name == "lxml":
                raise bs4.FeatureNotFound("lxml not installed")
            return original_bs(markup, parser_name, *args, **kwargs)

        with patch.object(MODULE.bs4, "BeautifulSoup", side_effect=flaky_parser):
            result = self.recommender.get_recommendations(
                "https://example.bandcamp.com/album/seed"
            )

        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]["title"], "X")

    def test_get_bulk_recommendations_maps_all_urls(self):
        with patch.object(
            self.recommender, "get_recommendations", side_effect=[[{"title": "a"}], []]
        ), patch.object(MODULE.time, "sleep", return_value=None):
            result = self.recommender.get_bulk_recommendations(
                [
                    "https://example.bandcamp.com/album/one",
                    "https://example.bandcamp.com/album/two",
                ],
                delay_seconds=0.01,
            )

        self.assertEqual(result["https://example.bandcamp.com/album/one"], [{"title": "a"}])
        self.assertEqual(result["https://example.bandcamp.com/album/two"], [])

    def test_sidebar_rows_shape(self):
        raw = [{"title": "AB", "url": "https://x.bandcamp.com/album/ab?from=1", "artist": None}]
        rows = MODULE.bandcamp_sidebar_to_music_recommendation_rows(raw)
        self.assertEqual(rows[0]["bandcamp_url"], "https://x.bandcamp.com/album/ab")
        self.assertEqual(rows[0]["source"], "bandcamp")
        self.assertEqual(rows[0]["video_id"], "")


if __name__ == "__main__":
    unittest.main()
