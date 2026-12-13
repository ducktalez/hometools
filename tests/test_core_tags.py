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


def test_resolve_merges_counts_votes_and_sorts():
    tags = T.TagResolver().resolve(
        _item(),
        manual=["Lieblinge", "lieblinge"],
        votes=[T.Vote("folder", "action", -1), T.Vote("mark", "SCHUSS", 1), T.Vote("mark", "schuss", 1, voter="other")],
    )
    got = [(t.kind, t.name, t.score, t.my_vote, t.count) for t in tags]
    assert got == [
        ("manual", "Lieblinge", 0, 0, 1),
        ("mark", "Explosion", 0, 0, 1),
        ("mark", "Schuss", 2, 1, 2),
        ("folder", "Action", -1, -1, 1),
        ("folder", "Filme", 0, 0, 1),
        ("type", "Video", 0, 0, 1),
    ]
    assert tags[0].source == "manual" and tags[1].source == "derived"
    assert tags[3].active is False
    assert tags[2].to_dict()["score"] == 2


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
    tags = T.TagResolver().resolve(_item(), votes=[T.Vote("folder", "Action", -1)])
    assert T.matches_all(tags, ["schuss", "type:video"])
    assert not T.matches_all(tags, ["folder:Explosion"])
    assert not T.matches_all(tags, ["Action"])  # voted down -> ignored
    assert T.matches_all(tags, [])
    assert T.matches_all(tags, [""])


def test_vocabulary_counts_items_with_active_tags():
    r = T.TagResolver()
    a = r.resolve(_item())
    b = r.resolve(_item("Filme/b.mp4", marks=(("Schuss",),)), votes=[T.Vote("folder", "Filme", -1)])
    vocab = {(v["kind"], v["name"].lower()): v["count"] for v in T.vocabulary([a, b])}
    assert vocab[("mark", "schuss")] == 2
    assert vocab[("folder", "filme")] == 1
    assert vocab[("type", "video")] == 2
    assert T.vocabulary([a, b])[0]["count"] == 2
