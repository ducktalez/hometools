"""Browser UI tests: Layout/Tools pills, their menus and movable columns.

Run with ``pytest -m ui``.
"""

from __future__ import annotations

import json

import pytest

pytestmark = pytest.mark.ui


def _open_folder(page, url: str) -> None:
    page.goto(url)
    page.locator(".folder-card:not(.file-card)").first.click(timeout=10_000)
    page.wait_for_selector(".track-item")


def _columns(page) -> list[str]:
    return page.eval_on_selector_all(".track-table-header .th", "els => els.map(e => e.dataset.colId)")


def _drag(page, source, target) -> None:
    """Drop ``source`` just behind the middle of ``target``."""
    a, b = source.bounding_box(), target.bounding_box()
    page.mouse.move(a["x"] + a["width"] / 2, a["y"] + a["height"] / 2)
    page.mouse.down()
    page.mouse.move(b["x"] + b["width"] * 0.8, b["y"] + b["height"] * 0.8, steps=6)
    page.mouse.up()


def test_pills_are_independent(page, audio_server_url):
    _open_folder(page, audio_server_url)
    row = page.locator(".track-item").first
    assert row.locator('[data-act="download"]').count() == 1
    assert row.locator('[data-act="edit"]').count() == 0

    page.click("#tools-pill-toggle")
    assert row.locator('[data-act="edit"]').count() == 1
    assert row.locator('[data-act="download"]').count() == 1

    page.click("#layout-pill-toggle")
    assert row.locator('[data-act="download"]').count() == 0
    assert row.locator('[data-act="edit"]').count() == 1
    assert page.locator("#layout-pill-toggle").get_attribute("aria-pressed") == "false"

    page.click("#tools-pill-toggle")
    assert row.locator("[data-act]").count() == 0
    row.locator(".track-kebab-btn").click()
    assert page.get_by_text("Download", exact=False).count() >= 1


def test_menus_have_own_content(page, audio_server_url):
    _open_folder(page, audio_server_url)
    page.click("#layout-pill")
    assert page.locator("#display-downloads").count() == 1
    assert page.locator("#layout-menu-body #edit-tools").count() == 0
    page.locator(".tools-item", has=page.locator("#display-active")).locator(".tools-toggle").click()
    assert page.locator("#display-downloads").is_disabled()
    page.click("#layout-panel-close")

    page.click("#tools-pill")
    assert page.locator("#library-tools #tool-duplicates").count() == 1
    assert page.locator("#library-tools #tools-refresh").count() == 1
    assert page.locator("#edit-tools #tool-duplicates").count() == 0
    page.click("#tools-activate-all")
    assert "deaktivieren" in page.locator("#tools-activate-all").inner_text()
    page.click("#tools-panel-close")
    assert "active" in page.locator("#tools-pill-toggle").get_attribute("class")


def test_columns_move_by_header_and_picker(page, audio_server_url):
    page.set_viewport_size({"width": 1600, "height": 900})
    _open_folder(page, audio_server_url)
    page.click("#view-toggle")
    before = _columns(page)
    assert before[:3] == ["title", "artist", "album"]

    header = page.locator(".track-table-header")
    _drag(page, header.locator('[data-col-id="artist"]'), header.locator('[data-col-id="album"]'))
    assert _columns(page)[:3] == ["title", "album", "artist"]
    # Drag must not sort, plain click must
    assert header.locator(".is-sorted").count() == 0
    header.locator('[data-col-id="album"]').click()
    assert header.locator(".is-sorted").get_attribute("data-col-id") == "album"

    page.click("#columns-btn")
    picker = page.locator("#ht-column-picker")
    _drag(page, picker.locator('[data-col-id="album"] .column-grip'), picker.locator('[data-col-id="artist"]'))
    assert _columns(page)[:3] == ["title", "artist", "album"]
    assert picker.count() == 1

    page.reload()
    assert json.loads(page.evaluate("localStorage.getItem('ht-columns')"))[:3] == ["title", "artist", "album"]


def test_folder_column_shows_in_detail_view(page, audio_server_url):
    _open_folder(page, audio_server_url)
    folder = page.locator(".track-item .search-result-folder")
    assert folder.count() == 0
    page.click("#columns-btn")
    page.locator('#ht-column-picker [data-col="folder"]').check()
    assert folder.first.inner_text().strip() == "Test Artist"


@pytest.mark.parametrize("view", ["folder", "all_titles", "duplicates", "search"])
def test_every_list_has_same_filter_bar(page, dupe_server_url, view):
    page.set_viewport_size({"width": 1600, "height": 900})
    page.goto(dupe_server_url)
    page.wait_for_selector(".folder-card")
    if view == "search":
        page.fill("#global-search-input", "same song")
    else:
        query = {"folder": "?view=playlist&path=Album A", "all_titles": "?view=userplaylist&id=__alltitles__"}.get(view, f"?view={view}")
        page.goto(f"{dupe_server_url}/{query}")
    page.wait_for_selector(".track-item[data-index]")
    assert page.locator(".track-item[data-index]").count() == (3 if view == "all_titles" else 2)
    for control in ("#search-input", "#sort-field", "#filter-combined", "#columns-btn"):
        page.locator(f".filter-bar:not(.fb-scroll-hidden) {control}").wait_for(state="visible")

    page.click("#view-toggle")
    assert "album" in _columns(page)
    page.click("#columns-btn")
    page.locator('#ht-column-picker [data-col="album"]').uncheck()
    assert "album" not in _columns(page)


def test_search_hits_filter_and_sort_like_any_list(page, dupe_server_url):
    page.set_viewport_size({"width": 1600, "height": 900})
    page.goto(dupe_server_url)
    page.wait_for_selector(".folder-card")
    page.fill("#global-search-input", "album")
    page.wait_for_selector(".track-item[data-index]")
    rows = page.locator(".track-item[data-index]")
    assert rows.count() == 3
    assert page.locator(".search-folder-item").count() == 2
    assert page.locator("#track-count").inner_text().startswith("2 Ordner")

    page.fill("#search-input", "album b")
    page.wait_for_function("document.querySelectorAll('.track-item[data-index]').length === 1")
    assert page.locator(".search-folder-item").count() == 1
    page.fill("#search-input", "")
    page.wait_for_function("document.querySelectorAll('.track-item[data-index]').length === 3")

    page.click("#view-toggle")
    page.click('.track-table-header [data-col-id="title"]')
    assert "Other Song" in rows.first.inner_text()
