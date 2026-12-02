# Fire Fetch engine entry point. info, info2 and info3 are identical copies that Vercel runs on
# separate servers, so if YouTube blocks one server's address the page can ask another.
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _engine  # noqa: E402


class handler(_engine.handler):
    pass
