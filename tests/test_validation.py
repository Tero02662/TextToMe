#!/usr/bin/env python3
"""Unit tests for the TextToMe request validation (app.validate_*).

Run with:  python3 tests/test_validation.py
"""
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app import validate_config, validate_variants, ValidationError  # noqa: E402


def base_config(**over):
    cfg = {
        "title": "Год с того самого дня",
        "participants": {"left": {"name": "Аня"}, "right": {"name": "Максим"}},
        "messages": [
            {"side": "left", "text": "Привет", "delay": 0},
            {"side": "right", "text": "Привет-привет", "delay": 30},
        ],
        "startMinutes": 1290,
        "speed": 1,
        "uiLang": "ru",
        "showTimestamps": True,
    }
    cfg.update(over)
    return cfg


class TestValidateConfig(unittest.TestCase):
    def test_valid_config_passes(self):
        out = validate_config(base_config())
        self.assertEqual(out["title"], "Год с того самого дня")
        self.assertEqual(len(out["messages"]), 2)
        self.assertEqual(out["participants"]["left"]["name"], "Аня")

    def test_first_message_delay_normalized(self):
        cfg = base_config(messages=[
            {"side": "left", "text": "a", "delay": 99},
            {"side": "right", "text": "b", "delay": 30},
        ])
        out = validate_config(cfg)
        self.assertEqual(out["messages"][0]["delay"], 0)

    def test_config_must_be_object(self):
        with self.assertRaises(ValidationError):
            validate_config([])

    def test_participants_required(self):
        with self.assertRaises(ValidationError):
            validate_config(base_config(participants=None))

    def test_same_names_rejected(self):
        with self.assertRaises(ValidationError):
            validate_config(base_config(participants={
                "left": {"name": "Ann"}, "right": {"name": "ann"}}))

    def test_both_sides_required(self):
        cfg = base_config(messages=[
            {"side": "left", "text": "a", "delay": 0},
            {"side": "left", "text": "b", "delay": 30},
        ])
        with self.assertRaises(ValidationError):
            validate_config(cfg)

    def test_empty_messages_rejected(self):
        with self.assertRaises(ValidationError):
            validate_config(base_config(messages=[]))

    def test_bad_side_rejected(self):
        cfg = base_config(messages=[
            {"side": "middle", "text": "a", "delay": 0},
            {"side": "right", "text": "b", "delay": 30},
        ])
        with self.assertRaises(ValidationError):
            validate_config(cfg)

    def test_negative_delay_rejected(self):
        cfg = base_config(messages=[
            {"side": "left", "text": "a", "delay": 0},
            {"side": "right", "text": "b", "delay": -5},
        ])
        with self.assertRaises(ValidationError):
            validate_config(cfg)

    def test_speed_out_of_range_rejected(self):
        with self.assertRaises(ValidationError):
            validate_config(base_config(speed=3))
        with self.assertRaises(ValidationError):
            validate_config(base_config(speed=0.1))

    def test_speed_in_range_ok(self):
        out = validate_config(base_config(speed=1.5))
        self.assertEqual(out["speed"], 1.5)

    def test_start_minutes_range(self):
        with self.assertRaises(ValidationError):
            validate_config(base_config(startMinutes=1500))
        out = validate_config(base_config(startMinutes=0))
        self.assertEqual(out["startMinutes"], 0)

    def test_ui_lang_must_be_ru_or_en(self):
        with self.assertRaises(ValidationError):
            validate_config(base_config(uiLang="de"))

    def test_title_too_long_rejected(self):
        with self.assertRaises(ValidationError):
            validate_config(base_config(title="x" * 200))

    def test_show_timestamps_must_be_bool(self):
        with self.assertRaises(ValidationError):
            validate_config(base_config(showTimestamps="yes"))


class TestValidateVariants(unittest.TestCase):
    def test_valid_variants(self):
        out = validate_variants([
            {"theme": "midnight", "layout": "story"},
            {"theme": "ivory", "layout": "square"},
        ])
        self.assertEqual(len(out), 2)

    def test_empty_rejected(self):
        with self.assertRaises(ValidationError):
            validate_variants([])

    def test_unknown_theme_rejected(self):
        with self.assertRaises(ValidationError):
            validate_variants([{"theme": "rainbow", "layout": "story"}])

    def test_unknown_layout_rejected(self):
        with self.assertRaises(ValidationError):
            validate_variants([{"theme": "midnight", "layout": "panorama"}])

    def test_duplicate_rejected(self):
        with self.assertRaises(ValidationError):
            validate_variants([
                {"theme": "midnight", "layout": "story"},
                {"theme": "midnight", "layout": "story"},
            ])

    def test_full_set_of_36_ok(self):
        themes = ["midnight", "ivory", "neon", "sunset", "ocean", "mono"]
        layouts = ["story", "mockup", "square", "post", "wide", "split"]
        variants = [{"theme": t, "layout": l} for t in themes for l in layouts]
        out = validate_variants(variants)
        self.assertEqual(len(out), 36)


if __name__ == "__main__":
    unittest.main(verbosity=2)