"""
Test isolation for the SQLite suite.

The reminder worker claims at most WORKER_BATCH_SIZE reminders per run. Several
tests assert on a specific reminder being delivered, so running them against the
developer's persistent `applyrecall.db` made them fail once earlier runs had left
enough due reminders to fill that batch. Each test session now gets a throwaway
database instead, which also keeps `applyrecall.db` free of test rows.
"""

import shutil
import tempfile
from pathlib import Path

import pytest

from app.config import settings


@pytest.fixture(scope="session", autouse=True)
def isolated_sqlite_database():
    previous = settings.SQLITE_PATH
    tmpdir = Path(tempfile.mkdtemp(prefix="applyrecall-tests-"))
    settings.SQLITE_PATH = tmpdir / "applyrecall-test.db"
    try:
        yield settings.SQLITE_PATH
    finally:
        settings.SQLITE_PATH = previous
        shutil.rmtree(tmpdir, ignore_errors=True)
