# -*- coding: utf-8 -*-
"""Unit tests for Clip Downloader Media Core worker logic and vault sealing compatibility."""

from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path

ENGINE_CORE_DIR = Path(__file__).resolve().parent
if str(ENGINE_CORE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_CORE_DIR))

import build_vault  # noqa: E402
import core_runner  # noqa: E402


class TestCoreRunnerLogic(unittest.TestCase):
    def test_normalize_download_url_preserves_youtube_ids_and_strips_trackers(self) -> None:
        raw = "https://www.youtube.com/watch?v=gicEOsFtMxw&t=125s&si=abc123&feature=shared&utm_source=copy"
        self.assertEqual(
            core_runner.normalize_download_url(raw),
            "https://www.youtube.com/watch?v=gicEOsFtMxw&t=125s",
        )

        tw = "https://vxtwitter.com/user/status/123456789?s=20&t=xyz"
        self.assertEqual(
            core_runner.normalize_download_url(tw),
            "https://x.com/user/status/123456789",
        )

        ig = "https://ddinstagram.com/reel/ABC123/?igsh=xyz&utm_medium=share"
        self.assertEqual(
            core_runner.normalize_download_url(ig),
            "https://www.instagram.com/reel/ABC123/",
        )

        tt_mob = "https://m.tiktok.com/v/7711573561923620116.html?_r=1&_t=abc"
        self.assertEqual(
            core_runner.normalize_download_url(tt_mob),
            "https://www.tiktok.com/@_/video/7711573561923620116",
        )

    def test_extract_tiktok_photo_to_video_url(self) -> None:
        photo = "https://www.tiktok.com/@frealyy11/photo/7711573561923620116"
        self.assertEqual(
            core_runner.extract_tiktok_photo_to_video_url(photo),
            "https://www.tiktok.com/@frealyy11/video/7711573561923620116",
        )
        self.assertIsNone(
            core_runner.extract_tiktok_photo_to_video_url("https://www.youtube.com/watch?v=gicEOsFtMxw")
        )

    def test_classifies_youtube_bot_check_and_formats_clean_error(self) -> None:
        raw_err = (
            "ERROR: [youtube] gicEOsFtMxw: Sign in to confirm you're not a bot. "
            "This helps protect our community. Use --cookies-from-browser or --cookies for the "
            "authentication. See https://github.com/example/wiki for how to manually pass cookies."
        )
        self.assertEqual(core_runner.classify_error(raw_err), "bot_check")
        formatted = core_runner.format_user_facing_error(
            raw_err, "https://www.youtube.com/watch?v=gicEOsFtMxw"
        )
        self.assertIn("YouTube", formatted)
        self.assertNotIn("--cookies-from-browser", formatted)
        self.assertNotIn("--cookies", formatted)
        self.assertNotIn("http://", formatted)
        self.assertNotIn("https://", formatted)

    def test_primary_and_recovery_plans_for_long_format_youtube(self) -> None:
        yt_url = "https://www.youtube.com/watch?v=gicEOsFtMxw"
        primary = core_runner.build_attempt_plan(yt_url, "bv*+ba/b", audio_only=False)
        self.assertEqual(len(primary), 1)
        clients = primary[0]["extractor_args"]["youtube"]["player_client"]
        self.assertEqual(clients[0], "android_vr")
        self.assertIn("web", clients)

        recovery = core_runner.build_attempt_plan(
            yt_url,
            "bv*[height<=1080]+ba/b[height<=1080]",
            audio_only=False,
            error_kind="bot_check",
            enable_browser_cookies=True,
        )
        self.assertGreaterEqual(len(recovery), 3)
        self.assertEqual(recovery[0]["label"], "alternate_client_fallback")
        self.assertIn("tv_embedded", recovery[0]["extractor_args"]["youtube"]["player_client"])
        self.assertIn("[height<=1080]", recovery[0]["format"])
        self.assertEqual(recovery[1]["browser_cookie"], "firefox")
        self.assertEqual(recovery[2]["browser_cookie"], "edge")

    def test_recovery_plan_handles_network_timeout_and_trim_errors(self) -> None:
        yt_url = "https://www.youtube.com/watch?v=gicEOsFtMxw"
        net_plan = core_runner.build_attempt_plan(yt_url, "bv*+ba/b", audio_only=False, error_kind="network_timeout")
        self.assertEqual(len(net_plan), 1)
        self.assertTrue(net_plan[0]["ipv4"])
        self.assertEqual(net_plan[0]["max_fragments_override"], 2)

        trim_plan = core_runner.build_attempt_plan(yt_url, "bv*+ba/b", audio_only=False, error_kind="trim_unsupported")
        self.assertEqual(len(trim_plan), 1)
        self.assertFalse(trim_plan[0]["allow_trim"])

        priv_plan = core_runner.build_attempt_plan(yt_url, "bv*+ba/b", audio_only=False, error_kind="private_or_deleted")
        self.assertEqual(priv_plan, [])

    def test_scrub_output_and_forbidden_tokens_absent_from_source(self) -> None:
        tok_dash = "".join(chr(c) for c in (121, 116, 45, 100, 108, 112))
        tok_under = "".join(chr(c) for c in (121, 116, 95, 100, 108, 112))
        cleaned = core_runner.scrub_output(f"ERROR: {tok_dash}.exe failed; please report this issue on https://example.com")
        self.assertNotIn(tok_dash, cleaned.lower())
        self.assertNotIn("please report this issue", cleaned.lower())
        self.assertIn("media core", cleaned.lower())

        src = (ENGINE_CORE_DIR / "core_runner.py").read_text(encoding="utf-8")
        self.assertNotIn(tok_dash, src.lower())
        self.assertNotIn(tok_under, src.lower())
        self.assertNotIn("github.com/", src.lower())
        self.assertNotIn("do not double-click", src.lower())

    def test_vault_handshake_sealing_still_matches_core_runner(self) -> None:
        src = (ENGINE_CORE_DIR / "core_runner.py").read_text(encoding="utf-8")
        key = os.urandom(32)
        sealed = build_vault.seal_handshake_in_source(src, key, require_host=True)
        self.assertIn("_IS_PRODUCTION_SEALED: bool = True", sealed)
        self.assertIn("_REQUIRE_HOST_PROCESS: bool = True", sealed)


if __name__ == "__main__":
    unittest.main()
