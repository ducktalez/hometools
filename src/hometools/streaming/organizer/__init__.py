"""Media organizer — YouTube-style overview of user video folders.

Own server (``serve-organizer``, :8013). Metadata in SQLite under
``<cache>/organizer/``; generated thumbnails/preview clips/remux mirrored under
``<cache>/organizer/media/<root-id>/``. Original files only touched for
best-effort rating tags (see :mod:`.file_rating`).
"""
