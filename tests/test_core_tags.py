"""Tests for hometools.streaming.core.tags (generic tag logic)."""

from hometools.streaming.core import tags as T


def _item(rel="Filme/Action/clip.mp4", marks=(("Explosion", "Schuss"), ("schuss",))):
    return {"rel_path": rel, "moments": [{"marks": list(m)} for m in marks]}


def test_media_type_and_folders():
    assert T.media_type_of("a/b.MKV") == "video"
    assert T.media_type_of("x.flac") == "audio"
    assert T.media_type_of("x.jpeg") == "image"
    assert T.media_type_of("x.ogg") == "video"  # video wins on overlap
    assert T.media_type_of("noext") == ""
    assert T.folder_tags("a/ b /c.mp4") == ["a", "b"]
    assert T.folder_tags("c.mp4") == []
    assert T.folder_tags("a\\b\\c.mp4") == ["a", "b"]


def test_normalize():
    assert T.normalize_tag_names([" a  b ", "A B", "", "c"]) == ["a b", "c"]
    assert T.normalize_tag_names(["x", "y", "z"], limit=2) == ["x", "y"]
    assert len(T.normalize_tag_name("x" * 100)) == T.TAG_MAX_LEN


def test_resolve_merges_counts_ratings_and_sorts():
    tags = T.TagResolver().resolve(
        _item(),
        manual=["Lieblinge", "lieblinge"],
        ratings=[T.Rating("folder", "action", 0), T.Rating("mark", "SCHUSS", 80), T.Rating("mark", "schuss", 40, voter="other")],
    )
    got = [(t.kind, t.name, t.rating, t.effective, t.count) for t in tags]
    assert got == [
        ("manual", "Lieblinge", None, 60, 1),
        ("mark", "Explosion", None, 60, 1),
        ("mark", "Schuss", 80, 60, 2),  # mean of 80 + 40
        ("folder", "Action", 0, 0, 1),
        ("folder", "Filme", None, 60, 1),
        ("type", "Video", None, 60, 1),
    ]
    assert tags[0].source == "manual" and tags[1].source == "derived"
    assert tags[3].active is False
    d = tags[2].to_dict()
    assert d["rating"] == 80 and d["effective"] == 60 and d["stars"] == 3 and d["scene_rating"] is None


def test_scale_helpers():
    assert T.pct_to_stars(60) == 3 and T.pct_to_stars(100) == 5 and T.pct_to_stars(0) == 0
    assert T.pct_to_stars(50) == 3  # half up
    assert T.pct_to_stars(70, scale=10) == 7
    assert T.stars_to_pct(4) == 80 and T.stars_to_pct(0) == 0 and T.stars_to_pct(7, 10) == 70
    assert T.stars_to_pct(0.35, 1) == 35
    assert T.stars_to_pct(6) is None and T.stars_to_pct(-1) is None and T.stars_to_pct("x") is None
    assert T.clamp_pct(150) == 100 and T.clamp_pct(None) is None


def test_effective_veto_max_default_and_scene_ratings():
    item = {
        "rel_path": "Ski/a.mp4",
        "moments": [
            {"marks": ["Ski", "Sturz"], "mark_ratings": {"ski": 100, "Sturz": 0}},
            {"marks": ["Ski"], "mark_ratings": {"Ski": 40}},
            {"marks": ["Ski"]},
        ],
    }
    r = T.TagResolver()
    by = {t.name: t for t in r.resolve(item) if t.kind == "mark"}
    assert by["Ski"].count == 3 and by["Ski"].scene_rating == 100 and by["Ski"].effective == 100
    assert "Sturz" not in by  # only occurrence rated 0 -> dropped
    low = {t.name: t for t in r.resolve(item, ratings=[T.Rating("mark", "Ski", 20)]) if t.kind == "mark"}
    assert low["Ski"].effective == 100  # max of item 20 + scene 100
    veto = {t.name: t for t in r.resolve(item, ratings=[T.Rating("mark", "Ski", 0)]) if t.kind == "mark"}
    assert veto["Ski"].effective == 0 and not veto["Ski"].active  # item 0 = veto
    assert T.effective_rating(None, None) == T.RATING_DEFAULT
    assert T.effective_rating(30, None) == 30


def test_best_rating():
    item = {"rel_path": "Ski/a.mp4", "moments": [{"marks": ["Ski"], "mark_ratings": {"Ski": 90}}]}
    tags = T.TagResolver().resolve(item, ratings=[T.Rating("folder", "Ski", 0)])
    assert T.best_rating(tags, ["mark:Ski"]) == 90
    assert T.best_rating(tags, ["folder:Ski"]) == 0  # vetoed
    assert T.best_rating(tags) == 90
    assert T.best_rating(tags, ["nope"]) == 0
    assert T.best_rating([], []) == 0


def test_resolver_survives_broken_provider():
    def boom(_item):
        raise RuntimeError("x")

    r = T.TagResolver([boom, T.type_provider])
    assert [t.name for t in r.resolve({"rel_path": "a.mp3"})] == ["Audio"]
    r.register(lambda item: [T.Tag("custom", "C")])
    assert [t.name for t in r.resolve({"rel_path": "a.mp3"})] == ["Audio", "C"]


def test_refs_and_matching():
    assert T.parse_tag_ref("mark: Explosion ") == ("mark", "Explosion")
    assert T.parse_tag_ref("Teil 1: Anfang") == (None, "Teil 1: Anfang")
    assert T.format_tag_ref("folder", "a") == "folder:a"
    T.register_kind("genre")
    assert T.parse_tag_ref("genre:Rock") == ("genre", "Rock")
    tags = T.TagResolver().resolve(_item(), ratings=[T.Rating("folder", "Action", 0)])
    assert T.matches_all(tags, ["schuss", "type:video"])
    assert not T.matches_all(tags, ["folder:Explosion"])
    assert not T.matches_all(tags, ["Action"])  # rated 0 -> ignored
    assert T.matches_all(tags, [])
    assert T.matches_all(tags, [""])


def test_vocabulary_counts_items_with_active_tags():
    r = T.TagResolver()
    a = r.resolve(_item())
    b = r.resolve(_item("Filme/b.mp4", marks=(("Schuss",),)), ratings=[T.Rating("folder", "Filme", 0)])
    vocab = {(v["kind"], v["name"].lower()): v["count"] for v in T.vocabulary([a, b])}
    assert vocab[("mark", "schuss")] == 2
    assert vocab[("folder", "filme")] == 1
    assert vocab[("type", "video")] == 2
    assert T.vocabulary([a, b])[0]["count"] == 2
