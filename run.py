#!/usr/bin/env python3
"""Entry point to launch the TaskBoard (Trello Clone) fullstack server."""

import os
from backend.server import run_server

if __name__ == "__main__":
    host = os.environ.get("HOST", "0.0.0.0")
    port = int(os.environ.get("PORT", "8000"))
    run_server(host=host, port=port)
