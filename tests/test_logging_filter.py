"""Access-log filter for polled endpoints."""

import logging

import pytest

from hometools.logging_config import _PolledAccessFilter


def _record(path: str, status: int) -> logging.LogRecord:
    args = ("1.2.3.4:1", "GET", path, "1.1", status)
    return logging.LogRecord("uvicorn.access", logging.INFO, "", 0, '%s - "%s %s HTTP/%s" %d', args, None)


@pytest.mark.parametrize("path", ["/api/video/items", "/api/audio/tracks", "/api/video/items?q=x", "/health"])
def test_polled_ok_dropped(path):
    assert _PolledAccessFilter().filter(_record(path, 200)) is False


@pytest.mark.parametrize(("path", "status"), [("/api/video/items", 500), ("/video/stream?path=a", 206)])
def test_other_requests_kept(path, status):
    assert _PolledAccessFilter().filter(_record(path, status)) is True
