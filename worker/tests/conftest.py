import os
import sys
from pathlib import Path

import pytest
from pymongo import MongoClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

TEST_URI = os.environ.get("TEST_MONGO_URI", "mongodb://127.0.0.1:27017/kathavani_test_py")


@pytest.fixture()
def jobs():
    client = MongoClient(TEST_URI, tz_aware=True, serverSelectionTimeoutMS=3000)
    db = client.get_default_database()
    db["jobs"].delete_many({})
    yield db["jobs"]
    client.drop_database(db.name)
    client.close()
