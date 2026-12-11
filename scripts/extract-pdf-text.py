#!/usr/bin/env python3
"""Extract text from a PDF path (used by NOV LM2 ingest)."""
import sys
from pypdf import PdfReader

path = sys.argv[1]
reader = PdfReader(path)
parts = []
for page in reader.pages:
    parts.append(page.extract_text() or "")
sys.stdout.write("\n".join(parts))
